import { connect, node, tail, titleOf, stateOf, modelName, dialog, badge } from './host.js';
import { sidebar, palette } from './navigation.js';
import { explorer } from './files.js';

export function open(ui, exit) {
  const c = connect(ui);
  const { s, q, current, project, modal, control } = c;
  const shell = s.shellStore,
    children = s.childSessionStore;
  const frame = q('#appShell');
  const nativeRoot = document.documentElement;
  const compact = matchMedia('(max-width: 1099px)');
  const life = new AbortController();
  const cleanups = [];
  const button = c.button.bind(c);
  let disposed = false,
    request = 0,
    side,
    owner,
    lastStamp = '',
    metaKey = '',
    git,
    gitKey = '',
    gitRequest;
  let tab = 'details',
    expanded = !compact.matches,
    drawer,
    refreshGit = 0,
    gitTimer;
  const header = node('div', 'tc-toolbar');
  const runtime = node('div', 'tc-runtime');
  const dock = node('div', 'tc-dock');
  const panel = node('aside', 'tc-panel');
  panel.setAttribute('aria-label', 'Thread details');
  const content = node('div', 'tc-details');
  const files = node('div', 'tc-files');
  const tools = node('div', 'tc-tools');
  const empty = node('div', 'tc-welcome');
  const schedule = (c.schedule = () => {
    if (!disposed && !request)
      request = requestAnimationFrame(() => {
        request = 0;
        if (!disposed) paint();
      });
  });
  const on = (obj, event, fn, capture = false) =>
    obj.addEventListener(event, fn, { capture, signal: life.signal });
  const listen = (sig, fn = schedule) => {
    if (sig?.subscribe) cleanups.push(sig.subscribe(fn));
  };
  const fileBrowser = explorer(c, files, () => {
    if (drawer?.open) hide();
  });
  const plain = (icon, title, fn) => button(icon, title, fn);
  const row = (icon, name, fn, more = '', title = name) => {
    const b = button(
      icon,
      title,
      () => {
        if (drawer?.open) hide();
        return fn();
      },
      name,
      'tc-row',
    );
    if (more) b.append(typeof more === 'string' ? node('span', 'tc-tag', more) : more);
    return b;
  };
  const wide = () => !compact.matches && !(shell.visible.peek() && shell.layout.peek() === 'right');
  const hasPanel = () => s.diff.peek().open || s.planVisible.peek();
  const auth = () => !s.linkedDevicesMode.peek();
  const hasSession = () => !!current();
  function active(a, value) {
    a.setAttribute('aria-pressed', String(Boolean(value)));
  }
  function hide() {
    expanded = false;
    drawer?.close();
    drawer = null;
    dock.append(panel);
    fileBrowser.clear();
    tab = 'details';
    schedule();
  }
  function sheet() {
    if (drawer?.open) return;
    const d = (drawer = dialog(c, 'tc-sheet', 'Workspace'));
    d.append(panel);
    d.addEventListener('close', () => {
      if (d === drawer) hide();
    });
    d.showModal();
  }
  function reveal(view) {
    // ensureSession() may resolve before the scheduled paint sees the new ID.
    syncOwner();
    c.closeReview();
    expanded = true;
    tab = view;
    if (wide()) {
      if (panel.parentElement !== dock) dock.append(panel);
    } else sheet();
    if (tab === 'files' && !files.childNodes.length) void fileBrowser.load();
    if (tab !== 'files') fileBrowser.clear();
    schedule();
  }
  function toggle(view) {
    if (expanded && !hasPanel() && tab === view && (wide() || drawer?.open)) hide();
    else reveal(view);
  }
  function resetDock() {
    if (!wide()) hide();
    else if (drawer?.open) {
      const d = drawer;
      drawer = null;
      dock.append(panel);
      d.close();
    }
    schedule();
  }
  function workspace() {
    return s.currentWorktreeDir.peek() || current()?.workingDir || project()?.path || '';
  }
  const projectLabel = () => project()?.name || current()?.projectName || s.config.agentName || c.host;
  function branch() {
    return (
      git?.branch ||
      (git?.detached ? `Detached · ${git.head_oid?.slice(0, 7) || ''}` : null) ||
      tail(s.currentWorktreeDir.peek()) ||
      'Worktrees'
    );
  }
  function updateGit() {
    const v = current(),
      scope = c.owner();
    const enabled = Boolean(
      expanded &&
      tab === 'details' &&
      !hasPanel() &&
      c.allowed() &&
      v &&
      c.repo() &&
      auth() &&
      !c.isBusy() &&
      !v.activeChildren &&
      c.mutable(),
    );
    const key = enabled
      ? JSON.stringify([
          scope,
          v.lastMessageAt,
          s.fileChangeRevision.peek(),
          s.modal.peek() === 'commit',
          refreshGit,
        ])
      : '';
    if (key === gitKey) return;
    gitKey = key;
    gitRequest?.abort();
    clearTimeout(gitTimer);
    if (!enabled) {
      git = null;
      return;
    }
    const ac = (gitRequest = new AbortController());
    gitTimer = setTimeout(async () => {
      try {
        const result = await s.endpoints.commitStatus(v.id, ac.signal);
        if (!ac.signal.aborted && scope === c.owner()) {
          git = result;
          schedule();
        }
      } catch {
        if (!ac.signal.aborted) {
          git = null;
          schedule();
        }
      }
    }, 180);
  }
  function changes() {
    const summary = current()?.fileChangeSummary;
    const scope = summary?.fileCount ? 'last_turn' : c.repo() ? 'uncommitted' : 'last_turn';
    return c.review(scope);
  }
  function confirm(title, copy, label, fn) {
    const id = c.owner();
    const d = dialog(c, 'tc-confirm', title);
    const cancel = plain('close', 'Cancel', () => d.close());
    d.append(
      node('div', 'tc-dialog-title', node('strong', '', title), cancel),
      node('p', '', copy),
      node(
        'div',
        'tc-actions',
        button(null, 'Cancel', () => d.close(), 'Cancel'),
        button(
          null,
          label,
          () => {
            d.close();
            if (id !== c.owner()) throw Error('The thread changed. Try again.');
            return fn();
          },
          label,
          'tc-primary',
        ),
      ),
    );
    d.showModal();
    cancel.focus();
  }
  function commit() {
    if (!current() || !c.repo() || c.isBusy()) return;
    confirm(
      'Prepare a commit',
      `Open Term’s /commit workflow in ${branch()}. It may stage all changes and run a model to draft the message. Nothing is committed or published until you confirm.`,
      'Start /commit',
      () => s.commitStore.open(),
    );
  }
  function openFiles() {
    if (current()) return toggle('files');
    confirm(
      'Browse workspace files',
      'Create a blank thread for the current workspace and open its files. Your draft stays in the composer. No message is sent.',
      'Create and browse',
      async () => {
        const id = await s.ensureSession();
        if (!disposed && c.allowed() && id && current()?.id === id) reveal('files');
      },
    );
  }
  function terminal() {
    if (!current() && !shell.visible.peek())
      return confirm(
        'Open terminal',
        'Create a blank thread and open its workspace shell. Your draft stays in the composer. No message is sent.',
        'Create and open',
        async () => {
          const id = await s.ensureSession();
          if (!disposed && c.allowed() && id && current()?.id === id) c.terminal();
        },
      );
    return c.terminal();
  }
  function newThread() {
    s.sidebarOpen.value = false;
    control('#newChatBtn');
  }
  function nativeModule(name) {
    modal(name);
    if (name === 'skills') return s.loadSkills();
    if (name === 'mcp') return s.loadMCP();
  }
  async function parallel() {
    const scope = c.owner();
    const mod = await import('./parallel.js');
    if (!disposed && scope === c.owner() && c.allowed()) return mod.compare(c);
  }
  function actions() {
    const v = current(),
      session = Boolean(v),
      canEdit = auth() && c.mutable();
    return [
      ['edit', 'New thread', newThread, 'Alt N'],
      c.worktrees() && ['branch', 'Worktrees', c.trees, '', 'git branch switch new'],
      c.worktrees() && canEdit && ['fork', 'Compare models in worktrees', parallel, '', 'parallel'],
      auth() && ['folder', 'Browse workspace files', openFiles, '', 'file explorer'],
      shell.enabled.peek() &&
        auth() && [
          'terminal',
          shell.visible.peek() ? 'Hide terminal' : 'Open terminal',
          terminal,
          'Ctrl `',
          'shell',
        ],
      session && ['diff', 'Review changes', changes, '', 'diff files'],
      session &&
        c.repo() && [
          'diff',
          'Review uncommitted changes',
          () => c.review('uncommitted'),
          '',
          'git diff',
        ],
      session &&
        c.repo() &&
        canEdit &&
        !c.isBusy() && ['file-pen', 'Commit and publish…', commit, '', 'pr push git'],
      session && ['bot', 'Agent activity', () => control('.activity-trigger'), '', 'subagents jobs'],
      session && ['branch', 'Conversation tree', () => s.loadBranchTree(), '', 'lineage paths'],
      session &&
        canEdit && [
          'message-circle-question',
          'Ask a side question',
          () => s.openSideQuestion(),
          '',
          'side chat',
        ],
      [
        'sparkles',
        'Model and effort',
        () => control('.model-picker .chip-trigger'),
        '',
        'runtime provider',
      ],
      session && ['info', 'Thread statistics', () => modal('stats'), '', 'usage tokens cost'],
      session && ['code', 'Inspect thread', () => modal('inspect'), '', 'context'],
      session && canEdit && ['edit', 'Rename thread', () => s.openRename(v)],
      session && canEdit && ['target', 'Set goal', () => modal('goal')],
      canEdit && ['wrench', 'Skills', () => nativeModule('skills')],
      canEdit && ['plug', 'MCP servers', () => nativeModule('mcp')],
      session &&
        canEdit &&
        s.config.approvals !== false && ['check', 'Approval mode', () => modal('approvals')],
      s.projectsEnabled.peek() && auth() && ['folder', 'Add project', () => s.openAddProject()],
      q('#widgetsOpenBtn') && ['widgets', 'Widgets', () => control('#widgetsOpenBtn')],
      ['settings', 'Settings', () => modal('settings')],
      ['arrow-left', 'Return to regular Term', exit],
    ].filter(Boolean);
  }
  c.palette = () => {
    if (drawer?.open) hide();
    s.sidebarOpen.value = false;
    palette(c, actions());
  };
  const search = plain('search', 'Commands and threads (⌘/Ctrl K)', c.palette);
  const term = plain('dock-bottom', 'Toggle terminal (Ctrl `)', terminal);
  const browse = plain('folder', 'Workspace files', openFiles);
  const inspect = plain('dock-right', 'Thread details', () => toggle('details'));
  header.append(search, term, browse, inspect);
  const detailTab = button('panel', 'Thread overview', () => reveal('details'), 'Thread');
  const fileTab = button(
    'folder',
    'Browse files',
    () => {
      if (!current()) {
        if (drawer?.open) hide();
        return openFiles();
      }
      reveal('files');
    },
    'Files',
  );
  const diffTab = button(
    'diff',
    'Open changes',
    () => {
      if (drawer?.open) hide();
      return changes();
    },
    'Diff',
  );
  tools.append(detailTab, fileTab, diffTab, plain('close', 'Hide inspector', hide));
  panel.append(tools, content, files);
  dock.append(panel);
  const model = button(
    'sparkles',
    'Choose model and effort',
    () => control('.model-picker .chip-trigger'),
    'Auto',
    'tc-model',
  );
  const permissions = button('check', 'Thread approvals', () => modal('approvals'), '', 'tc-permission');
  const quick = plain('menu', 'Commands and threads', c.palette);
  runtime.append(quick, permissions, model);
  function paintComposer() {
    const trigger = q('.model-picker .chip-trigger');
    const v = current();
    const label = q('.model-picker .chip-label')?.textContent || 'Auto';
    const effort = trigger?.dataset.effortLevel;
    const speed = q('.model-picker .runtime-speed-badge')?.textContent;
    const txt = [label, effort && effort !== 'auto' ? effort : null, speed].filter(Boolean).join(' · ');
    if (model.lastChild.textContent !== txt) model.lastChild.textContent = txt;
    model.title = trigger?.title || 'Model and effort';
    model.disabled = !trigger;
    const policy =
      s.config.approvals === false
        ? 'Full access'
        : v?.approvalEffectiveMode || s.config.approvalMode || 'prompt';
    const prompt =
      policy === 'prompt'
        ? 'Ask first'
        : policy === 'auto'
          ? 'Auto'
          : policy === 'yolo'
            ? 'Full access'
            : policy;
    if (permissions.dataset.mode !== prompt) {
      permissions.dataset.mode = prompt;
      permissions.replaceChildren(c.icon('check'), node('span', 'tc-label', prompt));
    }
    permissions.disabled = s.config.approvals === false || !v || !c.mutable();
    permissions.title = permissions.disabled ? `Approval policy: ${prompt}` : 'Change thread approvals';
    if (!runtime.isConnected) q('.composer-box')?.append(runtime);
  }
  function welcome() {
    const area = q('.empty-chat');
    if (!area) return;
    if (!empty.isConnected) area.prepend(empty);
    const name = projectLabel(),
      stamp = [name, c.worktrees(), s.projectsEnabled.peek(), current()?.id].join('|');
    if (empty.dataset.key === stamp) return;
    empty.dataset.key = stamp;
    const shortcuts = node('div', 'tc-shortcuts');
    if (c.worktrees()) shortcuts.append(button('branch', 'Choose a worktree', c.trees, 'Worktree'));
    if (c.worktrees() && c.mutable())
      shortcuts.append(button('fork', 'Compare models', parallel, 'Compare models'));
    if (!c.worktrees() && s.projectsEnabled.peek() && auth())
      shortcuts.append(button('folder', 'Add project', () => s.openAddProject(), 'Add project'));
    if (shell.enabled.peek() && auth())
      shortcuts.append(button('terminal', 'Open terminal', terminal, 'Terminal'));
    shortcuts.append(button('search', 'Search threads', c.palette, 'Search'));
    empty.replaceChildren(
      node('div', 'tc-wordmark', c.icon('code'), 'Term ', node('span', '', 'Code')),
      node(
        'div',
        'tc-lead',
        s.projectsEnabled.peek() && !project()
          ? 'New thread'
          : name === 'This machine'
            ? 'New thread on this machine'
            : `New thread in ${name}`,
      ),
      shortcuts,
    );
  }
  function renderDetails() {
    const v = current(),
      summary = v?.fileChangeSummary,
      wt = c.worktrees();
    const data = children.activity.peek();
    const raw = data?.session_id === v?.id ? data : null;
    const agents = (raw?.agents || []).filter((x) => x.session_id && x.session_id !== v?.id);
    const jobs = raw?.jobs || [],
      plan = s.currentPlan.peek();
    const fields = [
      v?.id,
      v?.parentSessionId,
      v?.branchParentSessionId,
      summary,
      workspace(),
      projectLabel(),
      c.repo(),
      wt,
      c.mutable(),
      v?.approvalEffectiveMode,
      !!c.isBusy(),
      git?.head_oid,
      git?.branch,
      git?.summary,
      git?.total_untracked,
      shell.visible.peek(),
      shell.enabled.peek(),
      auth(),
      plan?.steps?.length,
      agents.map((a) => [a.session_id, a.title, a.state, a.attention]),
      children.activityStale.peek(),
      raw?.agents_partial,
      jobs.length,
      v?.messages.length,
      v?.title,
      s.branchPathCount.peek(),
      s.config.agentName,
      !!s.goal.peek(),
    ];
    const stamp = JSON.stringify(fields);
    if (stamp === lastStamp) return;
    lastStamp = stamp;
    const group = (...items) => node('div', 'tc-section', ...items.filter(Boolean));
    const tailIcon = () => c.icon('chevron-right');
    const title = node(
      'div',
      'tc-machine',
      badge(projectLabel()),
      node('strong', 'tc-label', projectLabel()),
    );
    title.title = workspace() || c.host;
    if (auth())
      title.append(
        plain('folder', 'Browse workspace', () => {
          if (drawer?.open && !v) hide();
          openFiles();
        }),
      );
    if (wt && v)
      title.append(
        plain('restore', 'Refresh Git status', () => {
          refreshGit++;
          schedule();
        }),
      );
    const heading = group(title);
    if (workspace()) heading.append(node('div', 'tc-pathname', node('bdi', '', workspace())));
    if (shell.enabled.peek() && auth())
      heading.append(
        row('terminal', shell.visible.peek() ? 'Hide terminal' : 'Terminal', terminal, 'Ctrl `'),
      );
    if (s.projectsEnabled.peek() && auth() && !project())
      heading.append(row('folder', 'Add project', () => s.openAddProject(), tailIcon()));
    const sections = [heading];
    const changesGroup = group();
    if (wt) changesGroup.append(row('branch', branch(), c.trees, tailIcon(), 'Manage worktrees'));
    if (c.repo() && v && c.mutable()) {
      const b = row('file-pen', 'Commit…', commit, tailIcon(), 'Prepare a commit');
      b.disabled = !!c.isBusy();
      changesGroup.append(b);
      if (git) {
        const n = new Set(
          ['staged', 'unstaged', 'untracked', 'conflicted'].flatMap((k) =>
            (git[k] || []).map((f) => f.path),
          ),
        ).size;
        changesGroup.append(
          row(
            'diff',
            'Uncommitted',
            () => c.review('uncommitted'),
            git.truncated ? 'Partial' : n ? `${n} ${n === 1 ? 'file' : 'files'}` : 'Clean',
          ),
        );
      }
    }
    if (v) {
      const stats = node(
        'span',
        'tc-totals',
        node('span', '', `+${summary?.additions || 0}`),
        node('span', '', `−${summary?.deletions || 0}`),
      );
      changesGroup.append(
        row(
          'file-code',
          c.repo() ? 'Last turn' : 'Changes',
          () => c.review('last_turn'),
          summary?.fileCount ? stats : tailIcon(),
          'Review last turn',
        ),
      );
    }
    if (wt && /^tc-[a-f0-9]{10}-[ab]$/.test(tail(s.currentWorktreeDir.peek())))
      changesGroup.append(
        row(
          'diff',
          'Compare changes',
          async () => {
            const owner = c.owner(),
              m = await import('./parallel.js');
            if (!disposed && c.owner() === owner) return m.reviewPair(c);
          },
          tailIcon(),
        ),
      );
    if (wt && c.mutable()) changesGroup.append(row('fork', 'Compare models', parallel, tailIcon()));
    if (changesGroup.childElementCount) sections.push(changesGroup);
    if (v) {
      const lineage = group(
        row(
          'bot',
          'Activity',
          () => control('.activity-trigger'),
          agents.length
            ? `${agents.length}${raw?.agents_partial ? '+' : ''} agents`
            : jobs.length
              ? `${jobs.length} jobs`
              : tailIcon(),
          'Activity and subagents',
        ),
      );
      if (v.parentSessionId || v.branchParentSessionId)
        lineage.append(
          row('arrow-left', 'Parent thread', () =>
            c.select(v.parentSessionId || v.branchParentSessionId),
          ),
        );
      for (const a of agents.slice(0, 14)) {
        const title = a.title || a.agent || 'Subagent';
        const b = row(
          'bot',
          title,
          () => c.select(a.session_id),
          children.activityStale.peek() ? 'Stale' : a.attention ? 'Input' : a.state,
        );
        b.title = title;
        lineage.append(b);
      }
      lineage.append(
        row(
          'branch',
          'Lineage',
          () => s.loadBranchTree(),
          s.branchPathCount.peek() > 1 ? String(s.branchPathCount.peek()) : tailIcon(),
        ),
      );
      if (c.mutable())
        lineage.append(
          row('message-circle-question', 'Side question', () => s.openSideQuestion(), tailIcon()),
        );
      if (plan?.steps?.length)
        lineage.append(row('check', 'Current plan', () => s.openPlan(), tailIcon()));
      if (s.goal.peek() && c.mutable())
        lineage.append(row('target', 'Goal', () => modal('goal'), tailIcon()));
      sections.push(lineage);
      const turns = [...ui.root.querySelectorAll('#messages article.message.user')].slice(-7);
      if (turns.length > 1) {
        const outline = group(node('div', 'tc-group-title', 'In this thread'));
        for (const t of turns) {
          const name = (
            t.querySelector('.message-text')?.textContent ||
            t.querySelector('.message-body')?.textContent ||
            ''
          )
            .trim()
            .slice(0, 90);
          if (!name) continue;
          const b = row(
            null,
            name,
            () => {
              if (t.isConnected) t.scrollIntoView({ block: 'start' });
              else {
                lastStamp = '';
                schedule();
              }
            },
            '',
          );
          b.prepend(node('i', 'tc-dot'));
          outline.append(b);
        }
        sections.push(outline);
      }
    } else {
      const recent = s.sidebarSessions
        .peek()
        .filter((r) => !r.archived && (!project() || r.projectId === project().id))
        .slice(0, 5);
      if (recent.length)
        sections.push(
          group(
            node('div', 'tc-group-title', 'Recent threads'),
            ...recent.map((r) => row('clock', titleOf(r), () => c.select(r.id), stateOf(r))),
          ),
        );
      else
        sections.push(
          group(
            row(
              'search',
              'Commands',
              c.palette,
              /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K',
            ),
            auth() && row('wrench', 'Skills', () => nativeModule('skills'), tailIcon()),
          ),
        );
    }
    const focus = content.contains(document.activeElement)
      ? document.activeElement.getAttribute('aria-label')
      : null;
    content.replaceChildren(...sections);
    if (focus)
      [...content.querySelectorAll('button')]
        .find((b) => b.ariaLabel === focus)
        ?.focus({ preventScroll: true });
  }
  function syncOwner() {
    const fresh = c.owner();
    if (owner !== fresh) {
      if (owner !== undefined) {
        fileBrowser.clear();
        tab = 'details';
        if (drawer?.open) hide();
      }
      owner = fresh;
      lastStamp = '';
      git = null;
      metaKey = '';
    }
  }
  function paint() {
    if (!c.allowed()) {
      hideOnLogout();
      return;
    }
    syncOwner();
    if (!header.isConnected) q('.header-title-row')?.append(header);
    const show = expanded && !hasPanel() && wide();
    nativeRoot.classList.toggle('tc-inspecting', show);
    nativeRoot.classList.toggle('tc-browsing', show && tab === 'files');
    dock.hidden = !show;
    active(inspect, show && tab === 'details');
    active(browse, show && tab === 'files');
    active(term, shell.visible.peek());
    term.hidden = !shell.enabled.peek() || !auth();
    browse.hidden = fileTab.hidden = !auth();
    diffTab.hidden = !hasSession();
    active(detailTab, tab === 'details');
    active(fileTab, tab === 'files');
    content.hidden = tab !== 'details';
    files.hidden = tab !== 'files';
    if (!dock.isConnected) frame.append(dock);
    welcome();
    paintComposer();
    side?.update();
    updateGit();
    if (expanded && tab === 'details' && !hasPanel()) renderDetails();
  }
  function hideOnLogout() {
    for (const d of ui.mount.querySelectorAll('dialog.tc-dialog')) d.close();
    fileBrowser.clear();
    content.replaceChildren();
    lastStamp = '';
    gitRequest?.abort();
    gitKey = '';
  }
  function key(e) {
    if (
      e.defaultPrevented ||
      e.isComposing ||
      e.repeat ||
      !c.allowed() ||
      s.modal.peek() ||
      document.querySelector('dialog[open],.modal-overlay,.lightbox') ||
      e.target.closest?.('.shell-overlay,.composer-add-menu,.chip-popover')
    )
      return;
    const mod = e.ctrlKey || e.metaKey;
    let fn;
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') fn = c.palette;
    else if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key === '`' && auth() && shell.enabled.peek())
      fn = terminal;
    else if (e.altKey && !mod && !e.shiftKey && e.key.toLowerCase() === 'n') fn = newThread;
    else if (e.altKey && !mod && !e.shiftKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
      const bs = [
        ...ui.root.querySelectorAll('#sessionGroups .session-row[data-session-id] .session-btn'),
      ];
      const target =
        bs[bs.findIndex((b) => b.classList.contains('active')) + (e.key === 'ArrowUp' ? -1 : 1)];
      if (target)
        fn = () => {
          target.click();
          target.scrollIntoView({ block: 'nearest' });
        };
    }
    if (fn) {
      e.preventDefault();
      e.stopImmediatePropagation();
      c.run(fn)();
    }
  }
  function stop() {
    disposed = true;
    life.abort();
    cancelAnimationFrame(request);
    clearTimeout(gitTimer);
    gitRequest?.abort();
    cleanups.forEach((fn) => fn());
    side?.dispose();
    fileBrowser.clear();
    for (const d of ui.mount.querySelectorAll('dialog.tc-dialog')) {
      d.close();
      d.remove();
    }
    for (const el of [header, runtime, dock, panel, empty]) el.remove();
    nativeRoot.classList.remove('tc-inspecting', 'tc-browsing');
    nativeRoot.classList.remove('term-code');
  }
  try {
    nativeRoot.classList.add('term-code');
    s.sidebarOpen.value = false;
    side = sidebar(c);
    const watch = [
      s.activeSessionId,
      s.activeProjectId,
      s.projectsEnabled,
      s.worktreesEnabled,
      s.currentWorktreeDir,
      s.draftActive,
      s.projects,
      s.selectedProvider,
      s.selectedModel,
      s.selectedEffort,
      s.diff,
      s.planVisible,
      s.currentPlan,
      s.branchPathCount,
      s.authRequired,
      s.modal,
      s.goal,
      s.fileChangeRevision,
      s.runActive,
      s.sendPending,
      shell.enabled,
      shell.visible,
      shell.layout,
      children.activity,
      children.activityStale,
      s.linkedDevicesMode,
    ];
    watch.forEach((sig) => listen(sig));
    listen(s.activeSession, (v) => {
      // A streaming token is not a reason to rebuild the workbench.
      const k = JSON.stringify([
        v?.id,
        v?.title,
        v?.activeModel,
        v?.worktreeDir,
        v?.activeRun,
        v?.messages.length,
        v?.approvalEffectiveMode,
        v?.fileChangeSummary,
      ]);
      if (k !== metaKey) {
        metaKey = k;
        side.invalidate();
        schedule();
      }
    });
    const observer = new MutationObserver(schedule);
    for (const selector of ['.main-header', '#messages', '#appMain'])
      observer.observe(q(selector), {
        childList: true,
        subtree: selector === '.main-header',
        characterData: selector === '.main-header',
      });
    cleanups.push(() => observer.disconnect());
    on(compact, 'change', resetDock);
    on(window, 'keydown', key, true);
    on(document, 'visibilitychange', () => {
      if (!document.hidden) {
        refreshGit++;
        schedule();
      }
    });
    paint();
    return stop;
  } catch (e) {
    stop();
    throw e;
  }
}
