"""Disposable local Term with a real repository, offline debug provider and clean browser."""

from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen
import os, shutil, subprocess, time, socket, sys
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "out"
OUT.mkdir(exist_ok=True)
LOOK = "document.querySelector('#root').__k.__k[0].props.store"


def page_for(browser, width=1440, height=920, dark=True):
    page = browser.new_page(
        viewport={"width": width, "height": height},
        color_scheme="dark" if dark else "light",
        service_workers="block",
    )
    page.set_default_timeout(4800)
    page.on("pageerror", lambda e: print("PAGE ERROR", e))
    page.on(
        "console", lambda msg: print("console", msg.text[:170]) if msg.type == "error" else None
    )
    return page


@contextmanager
def fixture(project=True, enabled=True, single_git=False):
    with TemporaryDirectory(prefix="term-code-") as td, sync_playwright() as pw:
        home = Path(td)
        config = home / ".config/term-llm"
        ext = config / "extensions"
        ext.mkdir(parents=True)
        if enabled:
            bundle = ext / "term-code"
            bundle.mkdir()
            for asset in (ROOT / "extension.yaml", ROOT / "style.css", *ROOT.glob("*.js")):
                shutil.copyfile(asset, bundle / asset.name)
        (ext / "extensions.yaml").write_text(
            "enabled: " + ("[term-code]" if enabled else "[]") + "\n"
        )
        (config / "config.yaml").write_text("""default_provider: debug
providers:
  debug:
    model: fast
    fast_model: fast
serve:
  auto_title: false
""")
        repo = home / "papertrail"
        (repo / "src").mkdir(parents=True)
        (repo / "tests").mkdir()
        (repo / "README.md").write_text(
            "# Papertrail\n\nConcurrent, bounded cache for small services.\n"
        )
        (repo / "src/cache.rb").write_text(
            "class Cache\n  def initialize\n    @data = {}\n  end\n\n  def fetch(key)\n    @data[key] ||= yield\n  end\nend\n"
        )
        (repo / "tests/cache_test.rb").write_text('require_relative "../src/cache"\n')
        env = {
            "HOME": td,
            "USER": "tester",
            "LANG": "C.UTF-8",
            "PATH": os.environ["PATH"],
            "TERM_LLM_SKIP_UPDATE_CHECK": "1",
            "GIT_CONFIG_NOSYSTEM": "1",
        }

        def git(*args):
            subprocess.run(["git", *args], cwd=repo, env=env, check=True, capture_output=True)

        git("init", "-b", "main")
        git("config", "user.name", "Tester")
        git("config", "user.email", "tester@example.invalid")
        git("add", "-A")
        git("commit", "-m", "Initial import")
        git("switch", "-c", "cache/falsey-values")
        (repo / "src/cache.rb").write_text(
            "class Cache\n  def initialize\n    @data = {}\n  end\n\n  def fetch(key)\n    return @data[key] if @data.key?(key)\n\n    @data[key] = yield\n  end\nend\n"
        )
        (repo / "tests/cache_test.rb").write_text(
            'require_relative "../src/cache"\n\ndef test_nil_is_cached\n  cache = Cache.new\n  cache.fetch(:missing) { nil }\n  assert_nil cache.fetch(:missing) { flunk }\nend\n'
        )
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        base = f"http://127.0.0.1:{port}/studio/"
        proc = subprocess.Popen(
            [
                "term-llm",
                "serve",
                "web",
                "--no-auth",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
                "--base-path",
                "/studio",
                "--projects" if project else "--no-projects",
                "-p",
                "debug:fast",
            ],
            env=env,
            cwd=repo if (project or single_git) else home,
            stdout=open(OUT / "server.log", "w"),
            stderr=subprocess.STDOUT,
        )
        try:
            for _ in range(90):
                if proc.poll() is not None:
                    raise Exception((OUT / "server.log").read_text()[:500])
                try:
                    urlopen(base + "healthz", timeout=0.25).close()
                    break
                except OSError:
                    time.sleep(0.08)
            b = pw.chromium.launch(
                executable_path="/usr/bin/chromium",
                args=["--no-sandbox", "--disable-dev-shm-usage"],
            )
            try:
                yield b, base, repo
            finally:
                b.close()
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=4)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


def start(page, url):
    page.goto(url)
    page.wait_for_selector("#promptInput")
    page.wait_for_timeout(245)


def probe(page):
    print(
        page.evaluate(
            """() => {let root=document.querySelector('#root');let v=root.__k?.__k?.[0];let s=v?.props?.store;return [Object.keys(root),Object.keys(v??{}),Object.keys(v?.props??{}),s?.projects.peek(),s?.shellStore?.enabled.peek(),s?.selectedModel.peek(),s?.draftActive.peek(),s?.config.title,document.documentElement.dataset]}"""
        )
    )
    print(page.locator("#appShell").aria_snapshot()[:1650])


if __name__ == "__main__":
    with fixture(enabled=False) as (b, url, r):
        p = page_for(b)
        start(p, url + "?code=1")
        probe(p)
        print(p.url)
        p.screenshot(path=OUT / "stock.png")
