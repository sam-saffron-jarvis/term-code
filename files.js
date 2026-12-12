import { node, tail } from './host.js';

// All reads go through the selected session's own file service. Don't maintain
// a browser-side index of a private checkout. A tab switch cancels the read.
export function explorer(c, box, done) {
  const { s, ui } = c;
  let request,
    here = null,
    history = [],
    revision;
  const clear = () => {
    request?.abort();
    history = [];
    here = null;
    box.replaceChildren();
  };
  const act = (icon, text, fn) => c.button(icon, text, fn);
  function up() {
    if (history.length) {
      void load(history.pop(), false);
    } else if (here?.parent_path) void load(here.parent_path, false);
    else void load('.', false);
  }
  async function load(path = '.', push = true) {
    if (!c.allowed() || !c.current()) return;
    const id = c.current().id;
    const before = here;
    revision = c.owner();
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    box.replaceChildren(node('div', 'tc-empty', 'Opening…'));
    try {
      const result = await s.endpoints.sessionFile(id, path, signal);
      if (signal.aborted || revision !== c.owner() || !c.allowed()) return;
      if (push && before && before.path !== result.path) history.push(before.path);
      if (history.length > 80) history.shift();
      here = result;
      display(result, id);
    } catch (e) {
      if (signal.aborted || revision !== c.owner()) return;
      box.replaceChildren(
        node('div', 'tc-empty', e.message || 'This path is unavailable.'),
        c.button('restore', 'Retry', () => load(path, push), 'Retry', 'tc-row'),
      );
      if (before)
        box.append(c.button('arrow-left', 'Go back', () => load(before.path, false), 'Back', 'tc-row'));
    }
  }
  function display(f, id) {
    const dir = f.kind === 'directory';
    const refresh = act('restore', 'Refresh', () => load(f.path, false));
    const crumb = node('span', 'tc-label', node('bdi', '', f.display_path || f.name || tail(f.path)));
    crumb.title = f.path;
    const jump = node('input', 'tc-path');
    jump.type = 'text';
    jump.value = f.path;
    jump.hidden = true;
    jump.setAttribute('aria-label', 'Open file or directory by path');
    const title = c.button(null, 'Open path…', () => {
      jump.hidden = false;
      jump.focus();
      jump.select();
    });
    title.append(crumb);
    jump.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter' && jump.value.trim()) {
        e.preventDefault();
        void load(jump.value.trim());
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        jump.hidden = true;
        title.focus();
      }
    };
    const bar = node(
      'div',
      'tc-filebar',
      act('house', 'Workspace root', () => {
        history = [];
        void load('.', false);
      }),
      title,
      refresh,
    );
    if (history.length || f.parent_path) bar.prepend(act('arrow-left', 'Back to directory', up));
    const status = node('div', 'tc-filefoot');
    const body = node('div', 'tc-filebody');
    box.replaceChildren(bar, jump, body, status);
    let first = 0,
      last = 0;
    const reference = c.button(
      'add',
      'Insert reference into composer',
      () => {
        if (c.owner() !== revision || c.current()?.id !== id)
          throw Error('The thread changed. Reopen Files.');
        const a = Math.min(first, last),
          b = Math.max(first, last);
        const line = a ? `:${a}${a !== b ? `-${b}` : ''}` : '';
        const path = /[\s"`]/.test(f.path) ? JSON.stringify(f.path) : f.path;
        ui.insertComposerText(
          `${s.prompt.peek() && !/\s$/.test(s.prompt.peek()) ? ' ' : ''}${path}${line} `,
        );
        done();
        c.q('#promptInput')?.focus();
      },
      dir ? 'Reference folder' : 'Reference file',
      'tc-small',
    );
    if (dir) {
      const filter = node('input', 'tc-path');
      filter.type = 'search';
      filter.placeholder = 'Filter this folder';
      filter.setAttribute('aria-label', filter.placeholder);
      const entries = f.entries || [];
      const buttons = entries.map((entry) => {
        const b = c.button(
          entry.is_dir
            ? 'folder'
            : /\.(rb|go|ts|py|tsx|js|css|rs|sql|html)$/i.test(entry.name)
              ? 'file-code'
              : 'file-text',
          entry.name,
          () => load(entry.path),
          entry.name,
          'tc-row',
        );
        if (entry.is_dir) b.append(c.icon('chevron-right'));
        return b;
      });
      const info = node('small', '');
      function apply() {
        const term = filter.value.trim().toLowerCase();
        let count = 0;
        buttons.forEach((b, i) => {
          b.hidden = !entries[i].name.toLowerCase().includes(term);
          if (!b.hidden) count++;
        });
        info.textContent = `${count} ${count === 1 ? 'entry' : 'entries'}${f.truncated ? ' · partial' : ''}`;
      }
      filter.oninput = apply;
      filter.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.isComposing) buttons.find((b) => !b.hidden)?.click();
      };
      body.before(filter);
      body.append(...buttons);
      if (!entries.length) body.append(node('div', 'tc-empty', 'Empty folder'));
      status.append(info, reference);
      apply();
      return;
    }
    const preview = act('expand', 'Open native preview', () => {
      done();
      s.openFilePreview({
        sessionId: id,
        path: f.path,
        label: f.name,
        line: first ? Math.min(first, last) : undefined,
        endLine: first ? Math.max(first, last) : undefined,
      });
    });
    bar.append(preview);
    const info = node(
      'small',
      '',
      f.kind === 'binary'
        ? 'Binary file'
        : `${f.line_count || 0} lines${f.truncated ? ' · partial' : ''}`,
    );
    status.append(info, reference);
    if (f.kind !== 'text') {
      body.append(node('div', 'tc-empty', 'Binary file · no text preview'));
      return;
    }
    // Bound DOM work even when the file has hundreds of thousands of lines.
    const lines = (f.content || '').split('\n');
    if (lines.at(-1) === '') lines.pop();
    body.classList.add('tc-code');
    body.tabIndex = 0;
    const more = c.button('chevron-down', 'Show more lines', () => render(), 'Show more', 'tc-row');
    let index = 0;
    function render() {
      more.remove();
      const chunk = document.createDocumentFragment();
      const limit = Math.min(index + 350, lines.length);
      while (index < limit) {
        const content = lines[index++],
          num = index;
        const line = node('div', 'tc-loc');
        line.dataset.line = num;
        const label = node('button', '', String(num));
        label.type = 'button';
        label.title = `Select line ${num} · Shift-click to extend`;
        label.onclick = (e) => {
          if (!e.shiftKey || !first) first = first === num && last === num ? 0 : num;
          last = first ? num : 0;
          const lo = Math.min(first, last),
            hi = Math.max(first, last);
          for (const el of body.querySelectorAll('.tc-loc'))
            el.classList.toggle('picked', +el.dataset.line >= lo && +el.dataset.line <= hi);
          info.textContent = !first
            ? `${lines.length} lines`
            : lo === hi
              ? `Line ${lo}`
              : `Lines ${lo}–${hi}`;
          reference.querySelector('.tc-label').textContent = first
            ? 'Reference selection'
            : 'Reference file';
        };
        line.append(label, node('code', '', content));
        chunk.append(line);
      }
      body.append(chunk);
      if (index < lines.length) body.append(more);
    }
    render();
    if (!lines.length) body.append(node('div', 'tc-empty', 'Empty file'));
  }
  return { clear, load };
}
