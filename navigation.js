import { node, tail, badge, titleOf, stateOf, modelName, dialog } from './host.js';

function age(t) {
  if (!t) return '';
  const mins = Math.max(0, Math.floor((Date.now() - (t < 1e12 ? t * 1000 : t)) / 60000));
  return mins < 1
    ? 'now'
    : mins < 60
      ? `${mins}m`
      : mins < 1440
        ? `${Math.floor(mins / 60)}h`
        : `${Math.floor(mins / 1440)}d`;
}
function place(c, s) {
  return s.projectName || s.agent || tail(s.workingDir) || c.host;
}
function sub(c, s) {
  return (
    tail(s.worktreeDir) ||
    modelName(s.activeModel) ||
    s.activeProvider ||
    (s.agent ? '@' + s.agent : 'Thread')
  );
}
function recent(c) {
  const rows = new Map();
  for (const s of [...c.s.recentSessions.peek(), ...c.s.sidebarSessions.peek()])
    if (s.id) rows.set(s.id, s);
  // Visible IDs and attention come from the filtered sidebar. Its deliberately
  // thin projection omits checkout/model fields retained in the session store.
  for (const v of c.s.sessions.peek())
    if (rows.has(v.id)) {
      const { worktreeDir, workingDir, activeModel, activeProvider } = v;
      rows.set(v.id, { ...rows.get(v.id), worktreeDir, workingDir, activeModel, activeProvider });
    }
  return [...rows.values()].sort(
    (a, b) => (b.lastMessageAt || b.created) - (a.lastMessageAt || a.created),
  );
}
export function sidebar(c) {
  const { q, s } = c;
  const panel = q('.sidebar-panel');
  const list = q('#sessionGroups');
  const working = node('div', 'tc-working');
  panel.insertBefore(working, q('.sidebar-view-footer') || null);
  const filters = c.button(
    'search',
    'Find a thread or command',
    () => c.palette(),
    '',
    'tc-search-icon',
  );
  q('.sidebar-search-wrap').append(filters);
  const quick = node('div', 'tc-quick');
  if (s.projectsEnabled.peek() && !s.linkedDevicesMode.peek())
    quick.append(
      c.button('folder', 'Add project', () => {
        s.sidebarOpen.value = false;
        s.openAddProject();
      }),
    );
  quick.append(c.button('edit', 'New thread', () => c.control('#newChatBtn')));
  q('.sidebar-search-wrap').append(quick);
  let key,
    expanded = true,
    dirty = true;
  const observer = new MutationObserver((entries) => {
    if (
      entries.some((e) =>
        [...e.addedNodes].some((n) => n.nodeType === 1 && !n.matches('.tc-meta,.tc-trail')),
      )
    ) {
      dirty = true;
      c.schedule();
    }
  });
  observer.observe(list, { childList: true, subtree: true });
  const update = () => {
    if (!dirty) return;
    const loaded = recent(c);
    const workingRows = loaded.filter(
      (r) => r.interactionRequired || r.activeRun || r.activeChildren || r.activeResponseId,
    );
    const next = JSON.stringify([expanded, workingRows.map((r) => [r.id, r.title, stateOf(r)])]);
    if (next !== key) {
      key = next;
      working.replaceChildren();
      working.hidden = !workingRows.length;
      if (workingRows.length) {
        const toggle = c.button(
          expanded ? 'chevron-down' : 'chevron-right',
          'Toggle working threads',
          () => {
            expanded = !expanded;
            dirty = true;
            update();
          },
          `Working  ·  ${workingRows.length}`,
          'tc-row',
        );
        toggle.setAttribute('aria-expanded', String(expanded));
        working.append(toggle);
        if (expanded)
          for (const r of workingRows) {
            const item = c.button(
              null,
              `${titleOf(r)} — ${stateOf(r)}`,
              () => c.select(r.id),
              titleOf(r),
              'tc-row',
            );
            item.prepend(node('i', 'tc-dot ' + (r.interactionRequired ? 'ask' : 'live')));
            if (r.interactionRequired) item.append(node('small', '', 'Input'));
            working.append(item);
          }
      }
    }
    dirty = false;
    const byId = new Map([...loaded, ...(s.searchResults.peek() || [])].map((r) => [r.id, r]));
    for (const row of list.querySelectorAll('.session-row[data-session-id]')) {
      const v = byId.get(row.dataset.sessionId);
      const b = row.querySelector('.session-btn');
      if (!v || !b) continue;
      const name = place(c, v),
        state = stateOf(v),
        elapsed = age(v.lastMessageAt || v.created);
      const trail = sub(c, v);
      const sig = [name, trail, state, elapsed, v.activeProvider].join('\n');
      if (b._tcSig === sig && b.querySelector('.tc-meta')) continue;
      b._tcSig = sig;
      const meta = node(
        'span',
        'tc-meta',
        badge(name),
        node('span', 'tc-label', name),
        node('span', 'tc-age', state || elapsed),
      );
      if (state) meta.dataset.status = state;
      const end = node(
        'span',
        'tc-trail',
        c.icon(v.worktreeDir ? 'branch' : 'sparkles'),
        node('span', 'tc-label', trail),
      );
      if (v.worktreeDir && v.activeModel) end.append(node('span', 'tc-tag', modelName(v.activeModel)));
      meta.setAttribute('aria-hidden', 'true');
      end.setAttribute('aria-hidden', 'true');
      b.querySelector('.tc-meta')?.remove();
      b.querySelector('.tc-trail')?.remove();
      b.append(meta, end);
    }
  };
  const subscriptions = [s.sidebarSessions, s.recentSessions, s.searchResults, s.sidebarView].map(
    (sig) =>
      sig.subscribe(() => {
        dirty = true;
        c.schedule();
      }),
  );
  const timer = setInterval(() => {
    if (!document.hidden) {
      dirty = true;
      c.schedule();
    }
  }, 60000);
  return {
    update,
    invalidate() {
      dirty = true;
    },
    dispose() {
      clearInterval(timer);
      subscriptions.forEach((off) => off());
      observer.disconnect();
      working.remove();
      filters.remove();
      quick.remove();
      for (const e of list.querySelectorAll('.tc-meta,.tc-trail')) {
        delete e.parentElement._tcSig;
        e.remove();
      }
    },
  };
}

export function palette(c, commands) {
  const { s } = c;
  const d = dialog(c, 'tc-palette', 'Commands and threads');
  const input = node('input', 'tc-query');
  input.type = 'search';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.placeholder = 'Find threads, projects or commands…';
  input.setAttribute('aria-label', input.placeholder);
  const list = node('div', 'tc-results');
  list.setAttribute('role', 'listbox');
  list.id = 'tc-options';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'true');
  const close = c.button('close', 'Close commands', () => d.close());
  d.append(
    node('div', 'tc-searchbar', c.icon('search'), input, close),
    list,
    node('div', 'tc-hint', '↑↓  Navigate      ↵  Open      Esc  Close'),
  );
  let active = 0,
    options = [],
    timer,
    controller;
  function focus(offset) {
    if (!options.length) {
      input.removeAttribute('aria-activedescendant');
      return;
    }
    options[active]?.setAttribute('aria-selected', 'false');
    active = (offset + options.length) % options.length;
    const b = options[active];
    b.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', b.id);
    b.scrollIntoView({ block: 'nearest' });
  }
  const add = (title, rows) => {
    if (!rows.length) return;
    list.append(node('div', 'tc-group-title', title));
    for (const [icon, text, fn, hint] of rows) {
      const b = c.button(
        icon,
        text,
        () => {
          d.close();
          return fn();
        },
        text,
        'tc-row',
      );
      if (hint) b.append(node('span', 'tc-tag', hint));
      b.id = `tc-option-${options.length}`;
      b.tabIndex = -1;
      b.setAttribute('role', 'option');
      options.push(b);
      list.append(b);
    }
  };
  function refresh() {
    clearTimeout(timer);
    controller?.abort();
    list.replaceChildren();
    active = 0;
    options = [];
    const term = input.value.trim().toLowerCase();
    const matches = (...bits) =>
      term.split(/\s+/).every((part) => bits.join(' ').toLowerCase().includes(part));
    const rows = recent(c)
      .filter((r) => matches(titleOf(r), place(c, r), sub(c, r)))
      .slice(0, term ? 10 : 5);
    const threads = rows.map((r) => [
      'message-circle-question',
      titleOf(r),
      () => c.select(r.id),
      place(c, r),
    ]);
    const actions = commands.filter(([, text, , , tags]) => matches(text, tags));
    const projects = s.projects
      .peek()
      .filter((p) => !p.archived && p.available !== false && matches(p.name, p.path))
      .map((p) => ['folder', p.name, () => s.startProjectChat(p.id), 'New thread']);
    if (term) add('Threads', threads);
    add('Actions', actions);
    add('Projects', projects);
    if (!term) add('Recent', threads);
    if (!options.length) list.append(node('div', 'tc-empty', 'No matches'));
    focus(0);
    list.scrollTop = 0;
    if (term.length < 2) return;
    controller = new AbortController();
    const { signal } = controller;
    timer = setTimeout(async () => {
      try {
        const result = await s.endpoints.searchSessions(
          term,
          s.showArchived.peek(),
          s.config.sidebarCategories,
          signal,
          'relevance',
          s.sessionStore.authors.createdBy,
          { prefix: true, includeSnippet: false },
        );
        if (signal.aborted || !d.open) return;
        const other = (result.results || result.data || result.sessions || []).filter(
          (r) => r.id && !rows.some((entry) => entry.id === r.id),
        );
        if (!other.length) return;
        list.querySelector('.tc-empty')?.remove();
        const wasEmpty = !options.length;
        add(
          'Search history',
          other.map((r) => [
            'text-search',
            r.name || r.short_title || r.title || 'Thread',
            () => c.select(r.id),
            r.project_name,
          ]),
        );
        if (wasEmpty) focus(0);
      } catch {
        if (!signal.aborted) list.append(node('div', 'tc-empty', 'History search unavailable'));
      }
    }, 240);
  }
  d.onclose = () => {
    clearTimeout(timer);
    controller?.abort();
  };
  input.oninput = refresh;
  input.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      // A search input otherwise consumes the first Escape to clear its text.
      e.preventDefault();
      e.stopPropagation();
      return d.close();
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      focus(active + (e.key === 'ArrowDown' ? 1 : -1));
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      options[active]?.click();
    }
  };
  d.showModal();
  refresh();
  input.focus();
}
