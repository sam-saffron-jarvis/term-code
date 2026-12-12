// No network, token access or second copy of the chat client. Load the workbench
// only in a tab that requested it. Normal Term only gets the sidebar switch.
export function activate(ui) {
  // Embedded frontends (e.g. a widget running a copy of Term) own their shell.
  if (location.pathname.includes('/widgets/')) return;
  const root = ui.root;
  if (!root.querySelector('#appShell') || root.querySelector('.tc-switch')) return;
  const key = `term-code:layout:${ui.getContext().prefix}`;
  const params = new URL(location.href).searchParams;
  let start = params.get('code');
  try {
    start ??= sessionStorage.getItem(key);
  } catch {}
  const switches = [];
  let mode = false,
    pending = false,
    stop;
  function sync(active) {
    mode = active;
    for (const b of switches) {
      b.title = b.ariaLabel = active ? 'Return to regular Term' : 'Open Code workspace';
      b.setAttribute('aria-pressed', String(active));
      b.replaceChildren(ui.icon(active ? 'arrow-left' : 'code'));
      if (!b.closest('.sidebar-rail')) {
        const label = document.createElement('span');
        label.textContent = active ? 'Term' : 'Code';
        b.append(label);
      }
    }
    try {
      if (active) sessionStorage.setItem(key, '1');
      else sessionStorage.removeItem(key);
    } catch {}
    // Don't leave a stale launch parameter that would override a later exit.
    const url = new URL(location.href);
    if (url.searchParams.has('code')) {
      url.searchParams.delete('code');
      history.replaceState(history.state, '', url);
    }
  }
  async function toggle(request = !mode) {
    if (pending || request === mode) return;
    pending = true;
    try {
      if (request) {
        const { open } = await import('./workspace.js');
        stop = open(ui, () => toggle(false));
      } else {
        stop?.();
        stop = null;
      }
      sync(request);
    } catch (error) {
      stop?.();
      sync(false);
      const notice = document.createElement('button');
      notice.type = 'button';
      notice.className = 'tc-failure';
      notice.textContent = `Code workspace unavailable: ${error.message}. Dismiss`;
      notice.onclick = () => notice.remove();
      ui.mount.append(notice);
    } finally {
      pending = false;
    }
  }
  for (const slot of ['.sidebar-header-actions', '.sidebar-rail']) {
    const host = root.querySelector(slot);
    if (!host) continue;
    const b = document.createElement('button');
    b.className = 'tc-switch';
    b.type = 'button';
    b.onclick = () => toggle();
    switches.push(b);
    if (slot === '.sidebar-rail') host.append(b);
    else host.prepend(b);
  }
  sync(false);
  if (start === '1') void toggle(true);
}
