// The one private bridge. Stock Term renders <App store={store}/> once into
// #root. Validate that exact boundary; never walk arbitrary components, harvest
// credentials, import a second frontend, or move a Preact node.
export function connect(ui) {
  const s = ui.root.__k?.__k?.[0]?.props?.store;
  if (
    !s?.sessions?.subscribe ||
    !s?.activeSession?.peek ||
    !s?.shellStore?.show ||
    !s?.endpoints?.sessionFile ||
    !s?.resolveAndSelectSession ||
    !ui.root.querySelector('.composer-box')
  )
    throw Error('this version of Term has a different layout');
  const q = (selector) => ui.root.querySelector(selector);
  const current = () => (s.draftActive.peek() ? null : s.activeSession.peek());
  const owner = () =>
    [
      s.activeSessionId.peek(),
      s.activeProjectId.peek(),
      s.currentWorktreeDir.peek(),
      s.draftActive.peek(),
    ].join('\n');
  const project = () =>
    s.projectsEnabled.peek()
      ? s.projects.peek().find((p) => p.id === (current()?.projectId || s.activeProjectId.peek()))
      : null;
  const host = s.config.hub?.nodeName || s.config.title || s.config.agentName || 'This machine';
  const shell = s.shellStore;
  const notify = (error) => s.toast(error instanceof Error ? error.message : String(error), 'error');
  const blocked = () => s.services.isDisposed || s.authRequired.peek() || !s.startupDone.peek();
  const mutable = () =>
    !s.linkedDevicesMode.peek() && !current()?.delegated && !current()?.parentSessionId;
  const worktrees = () => !s.linkedDevicesMode.peek() && s.worktreesAvailable();
  const repo = () => Boolean(worktrees() || current()?.fileChangeSummary?.git);
  const isBusy = () => s.runActive.peek() || s.sendPending.peek() || current()?.activeRun;
  function control(selector) {
    const b = q(selector);
    if (!b || b.disabled) throw Error('Not available in this thread.');
    b.click();
  }
  function modal(name) {
    s.sidebarOpen.value = false;
    s.modal.value = name;
  }
  async function select(id) {
    if (!id || blocked()) return;
    s.sidebarOpen.value = false;
    if (ui.sessions?.open) {
      if ((await ui.sessions.open(id)) === 'missing') throw Error('Thread no longer available.');
    } else await s.resolveAndSelectSession(id, false, { newChatOnMiss: false, propagateError: true });
  }
  function terminal() {
    if (!shell.enabled.peek() || s.linkedDevicesMode.peek()) return;
    if (shell.visible.peek()) return shell.back();
    // The /shell command clears command text. This action must not consume a draft.
    if (innerWidth >= 768 && shell.layout.peek() === 'fullscreen') shell.layout.value = 'bottom';
    shell.show(current()?.id || '');
  }
  function trees() {
    if (!worktrees()) return;
    modal('worktrees');
    return s.loadWorktrees();
  }
  function closeReview() {
    if (s.diff.peek().open) void s.toggleDiff();
    if (s.planVisible.peek()) s.closePlan();
  }
  function review(scope) {
    if (!current()) return;
    if (scope) {
      s.diff.value = { ...s.diff.peek(), scope, files: [], error: '' };
      if (s.diff.peek().open) return s.reviewStore.loadDiff(true);
    }
    return s.toggleDiff();
  }
  const allowed = () => !blocked() && ui.root.querySelector('#appShell')?.isConnected;
  return {
    s,
    ui,
    q,
    host,
    current,
    owner,
    project,
    select,
    modal,
    control,
    review,
    trees,
    terminal,
    closeReview,
    worktrees,
    repo,
    mutable,
    allowed,
    isBusy,
    notify,
    run(fn) {
      return (...args) => {
        if (!allowed()) return;
        try {
          Promise.resolve(fn(...args)).catch(notify);
        } catch (e) {
          notify(e);
        }
      };
    },
    icon(name) {
      const i = ui.icon(name);
      i.classList.add('tc-icon');
      return i;
    },
    button(name, title, fn, label = '', cls = '') {
      const el = node('button', `tc-button ${cls}`);
      el.type = 'button';
      el.title = title;
      el.setAttribute('aria-label', title);
      if (name) el.append(this.icon(name));
      if (label) el.append(node('span', 'tc-label', label));
      el.onclick = this.run(fn);
      return el;
    },
  };
}
export function node(tag, cls, ...content) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...content.filter((x) => x != null));
  return e;
}
export function tail(path) {
  return path?.split(/[\\/]/).filter(Boolean).at(-1) || '';
}
export function modelName(value = '') {
  return value
    .replace(/^.*?:/, '')
    .replace(/^claude-/, '')
    .replace(/^gpt-/, 'GPT-')
    .replace(/-(?:20\d{6})$/, '');
}
export function titleOf(row) {
  return row.title || row.name || 'New thread';
}
export function stateOf(row) {
  return row.interactionRequired
    ? 'Needs input'
    : row.activeRun || row.activeResponseId
      ? 'Working'
      : row.activeChildren
        ? 'Waiting'
        : row.attentionUnseen
          ? 'Unread'
          : '';
}
export function badge(value) {
  const name = String(value || 'Term');
  const el = node('span', 'tc-mark', name.slice(0, 2).toUpperCase());
  let h = 7;
  for (const l of name) h = (h * 31 + l.charCodeAt(0)) % 360;
  el.style.setProperty('--tc-hue', String(h));
  el.setAttribute('aria-hidden', 'true');
  return el;
}
export function dialog(c, cls, title) {
  const d = node('dialog', `tc-dialog ${cls}`);
  d.setAttribute('aria-label', title);
  d.addEventListener('click', (e) => {
    if (e.target === d && !d.dataset.busy) {
      const r = d.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        d.close();
    }
  });
  d.addEventListener('close', () => d.remove(), { once: true });
  c.ui.mount.append(d);
  return d;
}
