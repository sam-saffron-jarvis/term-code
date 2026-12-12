"""Exercise the stock, installed build, not a mock extension host."""

import json, sqlite3, sys, subprocess
from pathlib import Path
from fixture import OUT, LOOK, page_for, fixture, start, expect


def call(p, js):
    return p.evaluate("async () => {const s=" + LOOK + ";" + js + "}")


def shot(p, name):
    p.wait_for_timeout(320)
    p.screenshot(path=OUT / (name + ".png"))


def seed(p, repo):
    # Never a live store: fixture() owns HOME and supplies this fresh tmpdir.
    seeded = call(
        p,
        """const out=[];const project_id=s.projects.peek()[0].id;
    for(const name of ['Bound the cache size','Consider a lock-free reader','Test corrupt entries','Add expiry to shared caches','Trace slow cache lookups','Cache negative lookups']){
      const body={provider:'debug',model:'fast',project_id,agent:'developer'};
      const {session:r}=await s.endpoints.createBlankSession(body);
      await s.endpoints.patchSession(r.id,{name});out.push(r.id);
    }
    return out;""",
    )
    live = seeded[-1]
    call(p, f"await s.refreshSidebar();await s.resolveAndSelectSession('{live}');")
    p.locator("#promptInput").fill(
        "Why does a cache miss keep hitting the database? Fix it and add a regression test."
    )
    p.keyboard.press("Enter")
    expect(p.locator(".message.assistant").last).to_contain_text("Debug Provider Output")
    p.wait_for_function("() => !" + LOOK + ".runActive.peek()")
    p.wait_for_timeout(250)
    home = repo.parent
    assert home.name.startswith("term-code-") and home.parent == Path("/tmp")
    db = home / ".local/share/term-llm/sessions.db"
    assert db.exists()
    # Only the sample copy for the screenshot is scripted. Keep the real messages,
    # protocol, filesystem, diff, terminal, settings and application rendering.
    with sqlite3.connect(db) as conn:
        text = """`Cache#fetch` used `||=`, so a stored `nil` or `false` was treated as a miss on every request. The database was answering the same question over and over.\n\nI changed `src/cache.rb` to check whether the key exists before calling the block.\n\n```ruby\ndef fetch(key)\n  return @data[key] if @data.key?(key)\n\n  @data[key] = yield\nend\n```\n\nThe regression test calls `fetch` twice for a missing key. The second block fails the test if it runs.\n\nThe change is ready for review in **Uncommitted**."""
        parts = json.loads(
            conn.execute(
                "select parts from messages where session_id=? and role='assistant'", (live,)
            ).fetchone()[0]
        )
        parts[0]["Text"] = text
        conn.execute(
            "update messages set parts=?,text_content=? where session_id=? and role='assistant'",
            (json.dumps(parts), text, live),
        )
    p.reload()
    p.wait_for_selector(".tc-toolbar")
    p.wait_for_selector(".message.assistant")
    p.wait_for_timeout(450)
    return seeded


def check_size(p):
    bounds = p.evaluate(
        """()=> {let r=selector=>document.querySelector(selector)?.getBoundingClientRect();let width=innerWidth, height=innerHeight;return ['#appMain','#promptInput','#sendBtn','.tc-toolbar','.tc-model','.tc-panel'].filter(x=>{let el=r(x);return el&&el.width>0&&(el.left< -1||el.right>width+1||el.bottom>height+1)})}"""
    )
    assert not bounds, bounds


def desktop(b, url, r, errors):
    p = page_for(b)
    p.on("pageerror", lambda e: errors.append(str(e)))
    start(p, url + "?code=1")
    p.locator(".tc-toolbar").wait_for()
    ids = seed(p, r)
    v = p.locator("#promptInput")
    try:
        check_size(p)
        shot(p, "desktop")
        print("seeded, desktop ok")
        p.keyboard.press("Control+k")
        p.locator(".tc-query").fill("database")
        expect(p.locator(".tc-results")).to_contain_text("Search history")
        p.keyboard.press("Escape")
        v.fill("Make this work for false as well.")
        v.press("End")
        p.locator(".tc-model").click()
        p.locator(".chip-popover-runtime[open]").wait_for()
        shot(p, "models")
        p.keyboard.press("Escape")
        expect(v).to_have_value("Make this work for false as well.")
        p.locator('.tc-details [aria-label="Prepare a commit"]').click()
        expect(p.locator(".tc-confirm")).to_contain_text("stage all")
        p.keyboard.press("Escape")
        assert not subprocess.check_output(["git", "diff", "--cached"], cwd=r)
        p.locator('.tc-details [aria-label="Manage worktrees"]').click()
        expect(p.locator(".modal-overlay")).to_contain_text("Worktree")
        p.keyboard.press("Escape")
        p.wait_for_timeout(290)
        p.locator('.tc-details [aria-label="Uncommitted"]').click()
        p.locator(".diff-file-row").first.wait_for()
        expect(p.locator(".diff-file-row")).to_have_count(2)
        p.locator(".diff-file-row").first.click()
        p.wait_for_selector(".diff-rows")
        shot(p, "review")
        check_size(p)
        p.locator(".diff-sidebar-close").click()
        p.wait_for_timeout(330)
        p.locator('.tc-toolbar [aria-label="Workspace files"]').click()
        p.locator('.tc-filebody [aria-label="src"]').click()
        p.locator('.tc-filebody [aria-label="cache.rb"]').click()
        p.locator(".tc-loc button").nth(5).click()
        p.locator(".tc-loc button").nth(8).click(modifiers=["Shift"])
        shot(p, "file")
        expect(p.locator(".tc-loc.picked")).to_have_count(4)
        p.locator(".tc-filefoot button").click()
        assert v.input_value().endswith("/src/cache.rb:6-9 ")
        p.locator('.tc-tools [aria-label="Thread overview"]').click()
        print("native model, guarded commit, worktrees, review and range references ok")
        p.keyboard.press("Control+k")
        p.locator(".tc-query").fill("Trace slow")
        p.keyboard.press("Enter")
        expect(p.locator("#activeSessionTitle")).to_contain_text("Trace slow")
        p.wait_for_timeout(300)
        p.keyboard.press("Alt+ArrowUp")
        expect(p.locator("#activeSessionTitle")).to_contain_text("Cache negative")
        assert v.input_value().endswith("/src/cache.rb:6-9 ")
        v.fill("Keep this unsent")
        p.locator('.tc-toolbar [aria-label^="Toggle terminal"]').click()
        p.wait_for_selector(".shell-overlay .shell-status-running")
        shot(p, "shell")
        p.locator("button.shell-back").click()
        expect(v).to_have_value("Keep this unsent")
        p.wait_for_timeout(330)
        print("navigation, draft and docked terminal ok")
        p.locator('.tc-details [aria-label="Side question"]').click()
        p.get_by_label("Close Side question", exact=True).click()
        p.wait_for_selector(".modal-overlay", state="detached")
        p.locator('.tc-details [aria-label="Activity and subagents"]').click()
        p.get_by_label("Close Activity", exact=True).click()
        p.wait_for_selector(".modal-overlay", state="detached")
        p.locator("#sidebarPanelToggleBtn").click()
        p.wait_for_timeout(350)
        check_size(p)
        p.locator("#sidebarToggleBtn").click()
        p.wait_for_timeout(330)
        p.locator('.tc-details [aria-label="Compare models"]').click()
        p.wait_for_selector(".tc-pick")
        expect(p.locator(".tc-compare textarea")).to_have_value("Keep this unsent")
        p.locator(".tc-compare textarea").fill("sleep 1 Describe this cache")
        for label in "AB":
            expect(p.get_by_label("Provider " + label, exact=True)).to_have_value("debug")
            p.get_by_label("Model " + label, exact=True).select_option("fast")
        shot(p, "chooser")
        p.locator(".tc-compare .tc-primary").click()
        expect(p.locator(".tc-status").filter(has_text="Accepted")).to_have_count(2)
        expect(v).to_have_value("Keep this unsent")
        p.wait_for_timeout(360)
        shot(p, "running")
        pair = call(
            p,
            "return (await s.endpoints.projectWorktrees(s.activeProjectId.peek())).worktrees.filter(w=>!w.root);",
        )
        assert len(pair) == 2 and pair[0]["base"] == pair[1]["base"]
        assert pair[0]["branch"] != pair[1]["branch"]
        for i, w in enumerate(pair):
            f = Path(w["dir"]) / "src/cache.rb"
            assert f.is_relative_to(r.parent)
            f.write_text(f.read_text() + f"# Test change {i}\n")
        p.get_by_label("Compare changes", exact=True).click()
        expect(p.locator(".tc-patch .add").filter(has_text="Test change")).to_have_count(2)
        shot(p, "pair")
        p.locator(".tc-result .tc-button").first.click()
        p.wait_for_selector(".message.assistant")
        expect(p.locator(".message.assistant").last).to_contain_text("Debug Provider Output")
        p.wait_for_timeout(450)
        p.locator('.tc-details [aria-label="Compare changes"]').click()
        expect(p.locator(".tc-patch .add").filter(has_text="Test change")).to_have_count(2)
        p.keyboard.press("Escape")
        p.wait_for_timeout(310)
        assert "||=" not in (r / "src/cache.rb").read_text()
        print("parallel isolated runs, same SHA, distinct branches, paired diff & recovery ok")
        p.reload()
        p.wait_for_selector(".tc-toolbar")
        p.locator(".sidebar-header .tc-switch").click()
        expect(p.locator(".tc-toolbar")).to_have_count(0)
        expect(p.locator(".tc-meta")).to_have_count(0)
        p.reload()
        p.wait_for_selector(".sidebar-header .tc-switch")
        expect(p.locator(".tc-toolbar")).to_have_count(0)
        p.locator(".sidebar-header .tc-switch").click()
        expect(p.locator(".tc-toolbar")).to_have_count(1)
        shot(p, "restored")
        print("layout restore ok")
        phone = page_for(b, 390, 844)
        phone.on("pageerror", lambda e: errors.append(str(e)))
        start(phone, p.url + "?code=1" if "?" not in p.url else p.url + "&code=1")
        call(phone, f"await s.resolveAndSelectSession('{ids[-1]}');")
        phone.wait_for_selector(".message.assistant")
        shot(phone, "phone")
        check_size(phone)
        phone.locator('.tc-toolbar [aria-label="Thread details"]').click()
        shot(phone, "phone-details")
        phone.locator('.tc-sheet [aria-label="Browse files"]').click()
        phone.locator('.tc-filebody [aria-label="src"]').click()
        phone.locator('.tc-filebody [aria-label="cache.rb"]').click()
        phone.wait_for_selector(".tc-loc")
        shot(phone, "phone-file")
        check_size(phone)
        phone.keyboard.press("Escape")
        phone.wait_for_timeout(320)
        phone.locator("#mobileMenuBtn").click()
        shot(phone, "phone-list")
        phone.locator(".sidebar-header .tc-switch").click()
        phone.locator("#sidebarCloseBtn").click()
        expect(phone.locator(".tc-toolbar")).to_have_count(0)
        print("phone navigation ok")
        phone.close()
    except Exception:
        print(p.locator("body").inner_text()[-720:])
        shot(p, "failure")
        raise


def single(b, url, r, errors):
    p = page_for(b, 1300, 836, False)
    p.on("pageerror", lambda e: errors.append(str(e)))
    start(p, url)
    expect(p.locator(".tc-toolbar")).to_have_count(0)
    p.locator("#promptInput").fill("Preserve this draft")
    p.locator(".sidebar-header .tc-switch").click()
    shot(p, "single")
    check_size(p)
    assert not call(p, "return s.projectsEnabled.peek()||s.worktreesAvailable();")
    expect(p.locator(".tc-details")).not_to_contain_text("Commit")
    expect(p.locator(".tc-details")).not_to_contain_text("Compare models")
    p.locator('.tc-toolbar [aria-label="Workspace files"]').click()
    p.locator(".tc-confirm .tc-primary").click()
    p.locator('.tc-filebody [aria-label="papertrail"]').click()
    shot(p, "single-files")
    expect(p.locator("#promptInput")).to_have_value("Preserve this draft")
    p.locator(".sidebar-header .tc-switch").click()
    expect(p.locator("#promptInput")).to_have_value("Preserve this draft")
    p.locator(".sidebar-header .tc-switch").click()
    expect(p.locator(".tc-toolbar")).to_have_count(1)
    p.keyboard.press("Control+k")
    shot(p, "palette")
    p.keyboard.press("Escape")
    p.goto(url + "?safe-mode=1")
    p.wait_for_selector("#promptInput")
    expect(p.locator(".tc-switch")).to_have_count(0)
    print("single-workspace, safe mode and no-send creation ok")


def partial(b, url, r, errors):
    # Legacy --no-projects, Git-enabled host. Fail the second setup before it
    # reaches the server: neither model should be called, nor the first tree deleted.
    p = page_for(b)
    p.on("pageerror", lambda e: errors.append(str(e)))
    start(p, url + "?code=1")
    counts = [0, 0]

    def guard(rt):
        if rt.request.method == "POST":
            if rt.request.url.endswith("/worktrees"):
                counts[0] += 1
                if counts[0] == 2:
                    return rt.fulfill(status=409, json={"error": "setup failed"})
            if rt.request.url.endswith("/responses"):
                counts[1] += 1
                return rt.abort()
        rt.continue_()

    p.route("**/*", guard)
    assert call(p, "return !s.projectsEnabled.peek()&&s.worktreesAvailable()")
    p.locator('.tc-details [aria-label="Compare models"]').click()
    p.locator(".tc-compare textarea").fill("test")
    for label in "AB":
        expect(p.get_by_label("Provider " + label, exact=True)).to_have_value("debug")
        p.get_by_label("Model " + label, exact=True).select_option("fast")
    p.locator(".tc-compare .tc-primary").click()
    expect(p.locator(".tc-compare")).to_contain_text("No prompts sent")
    assert counts == [2, 0], counts
    assert (
        call(p, "return (await s.endpoints.legacyWorktrees()).worktrees.filter(x=>!x.root).length")
        == 1
    )
    print("legacy Git node: expected 409 on second setup, no send or deletion ok")


if __name__ == "__main__":
    errors = []
    for test in [single, desktop, partial]:
        if len(sys.argv) > 1 and test.__name__ not in sys.argv[1:]:
            continue
        with fixture(project=test == desktop, single_git=test == partial) as args:
            test(*args, errors)
    assert not errors, errors
