import { node, dialog, tail } from './host.js';

// A comparison is two ordinary threads. Worktree names are the only grouping
// stored on the server. No second transcript, provider key or auto-resubmit.
const names = ['a', 'b'];
function scope(c) {
  return c.s.projectsEnabled.peek() ? c.project()?.id : '';
}
async function list(c, id) {
  const api = c.s.endpoints;
  return (id ? await api.projectWorktrees(id) : await api.legacyWorktrees()).worktrees || [];
}
function uid() {
  return [...crypto.getRandomValues(new Uint8Array(16))]
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('');
}
function diffView(c, d, id, pair) {
  const grid = node('div', 'tc-compare-grid');
  d.classList.add('tc-wide');
  d.replaceChildren(
    node(
      'div',
      'tc-dialog-title',
      node('strong', '', 'Worktree comparison'),
      c.button('restore', 'Refresh both diffs', () => diffView(c, d, id, pair)),
      c.button('close', 'Close comparison', () => d.close()),
    ),
    grid,
  );
  for (const [index, item] of pair.entries()) {
    const name = `${index ? 'B' : 'A'} · ${item.label || item.name}`;
    const pre = node('pre', 'tc-patch', 'Loading changes…');
    const open = c.button(
      'arrow-up-right',
      'Open thread ' + name,
      () => {
        d.close();
        return c.select(item.session);
      },
      'Open',
    );
    const head = node('div', 'tc-filebar', node('strong', 'tc-label', name), item.session ? open : null);
    grid.append(node('section', 'tc-result', head, pre));
    c.s.endpoints.worktreeDiff(id, item.dir).then(
      ({ diff, truncated }) => {
        if (!pre.isConnected || !d.open) return;
        const lines = (diff || '').split('\n');
        const clip = truncated || lines.length > 3000;
        pre.replaceChildren();
        for (const line of lines.slice(0, 3000)) {
          const cls = line.startsWith('+')
            ? 'add'
            : line.startsWith('-')
              ? 'del'
              : line.startsWith('@@')
                ? 'hunk'
                : '';
          pre.append(node('span', cls, line + '\n'));
        }
        if (!diff) pre.textContent = 'No changes since the base commit.';
        if (clip) pre.append(node('span', 'hunk', '\nPartial diff · open the worktree for details.'));
      },
      (err) => {
        pre.textContent = err.message;
      },
    );
  }
}
export async function reviewPair(c) {
  const owner = c.owner(),
    id = scope(c),
    dir = c.s.currentWorktreeDir.peek();
  const name = tail(dir);
  if (!/^tc-[a-f0-9]{10}-[ab]$/.test(name)) return;
  const trees = await list(c, id);
  if (owner !== c.owner() || !c.allowed()) return;
  const pair = names.map((suffix) => trees.find((w) => w.name === name.slice(0, -1) + suffix));
  if (pair.some((w) => !w?.dir) || pair[0].base !== pair[1].base || !pair.some((w) => w.dir === dir))
    throw Error('The paired worktrees are no longer available.');
  const d = dialog(c, 'tc-compare', 'Compare changes');
  diffView(
    c,
    d,
    id,
    pair.map((w) => ({ ...w, session: w.in_use?.length === 1 ? w.in_use[0].id : null })),
  );
  d.showModal();
}

function picker(c, letter, changed) {
  const { s } = c;
  const providers = s.providers.peek();
  const provider = node('select', '');
  provider.setAttribute('aria-label', `Provider ${letter}`);
  const model = node('select', '');
  model.setAttribute('aria-label', `Model ${letter}`);
  const first = s.selectedProvider.peek() || providers.find((p) => p.is_default)?.id;
  for (const p of providers) {
    if (p.id) provider.add(new Option(p.name || p.id, p.id));
  }
  if (first) provider.value = first;
  let counter = 0;
  async function choose(initial = false) {
    const epoch = ++counter,
      id = provider.value;
    model.replaceChildren(new Option('Loading models…', ''));
    changed();
    try {
      if (!id) throw Error('Choose a provider');
      const entries =
        s.runtime.modelCatalogs.peek()[id] ||
        (initial && id === first && s.models.peek().length
          ? s.models.peek()
          : (await s.endpoints.models(id)).data);
      if (epoch !== counter) return;
      const options = (entries || []).filter((x) => x.id).map((x) => new Option(x.id, x.id));
      model.replaceChildren(
        new Option(options.length ? 'Select model' : 'No models available', ''),
        ...options,
      );
      if (initial && letter === 'A' && options.some((o) => o.value === s.selectedModel.peek()))
        model.value = s.selectedModel.peek();
    } catch {
      if (epoch === counter) model.replaceChildren(new Option('Models unavailable', ''));
    }
    changed();
  }
  provider.onchange = () => choose();
  model.onchange = changed;
  return {
    el: node('div', 'tc-pick', node('strong', '', letter), provider, model),
    init: () => choose(true),
    value: () => ({ provider: provider.value, model: model.value }),
  };
}

export async function compare(c) {
  const { s } = c,
    owner = c.owner(),
    id = scope(c),
    dir = s.currentWorktreeDir.peek();
  if (!c.worktrees() || !c.mutable() || id == null) return;
  const agent =
    c.current()?.agent || (!c.current() ? s.effectiveAgent.peek() : '') || s.config.agentName || '';
  const d = dialog(c, 'tc-compare', 'Compare models');
  const title = node(
    'div',
    'tc-dialog-title',
    node('strong', '', 'Compare models'),
    c.button('close', 'Cancel', () => d.close()),
  );
  const message = node('p', '', 'Reading the selected checkout…');
  d.append(title, message);
  d.showModal();
  const valid = () =>
    c.allowed() && c.owner() === owner && c.worktrees() && c.mutable() && scope(c) === id && d.open;
  let base;
  try {
    base = (await list(c, id)).find((t) => (dir ? t.dir === dir : t.root));
    if (!base?.head_sha) throw Error('No committed base available.');
  } catch (e) {
    message.textContent = e.message;
    return;
  }
  if (!valid()) {
    d.close();
    return;
  }
  const ref = base.head_sha;
  const prompt = node('textarea', '');
  prompt.setAttribute('aria-label', 'Prompt for both models');
  prompt.placeholder = 'Give both models the same task…';
  prompt.rows = 5;
  prompt.value = s.prompt.peek();
  const submit = c.button(
    null,
    'Create two worktrees and send both prompts',
    launch,
    'Create 2 worktrees & send',
    'tc-primary',
  );
  function check() {
    submit.disabled = !prompt.value.trim() || picks.some((p) => !p.value().model || !p.value().provider);
  }
  const picks = ['A', 'B'].map((k) => picker(c, k, check));
  prompt.oninput = check;
  message.textContent = `${c.project()?.name || tail(base.repo_root)} · ${base.branch || 'Detached'} at ${ref.slice(0, 9)} · ${agent || 'No agent'}`;
  const note = node(
    'p',
    '',
    'Two new threads and clean branches from this commit. Excludes uncommitted changes, chat history and attachments. Setup scripts may run. Both receive this text with server tools, default effort and new-thread permissions. Worktrees are not sandboxes. Both runs may incur usage.',
  );
  d.append(
    ...picks.map((p) => p.el),
    prompt,
    note,
    node(
      'div',
      'tc-actions',
      c.button(null, 'Cancel comparison', () => d.close(), 'Cancel'),
      submit,
    ),
  );
  for (const p of picks) void p.init();
  check();
  prompt.focus();
  async function launch() {
    if (d.dataset.busy || submit.disabled) return;
    if (!valid()) throw Error('The workspace changed; reopen Compare.');
    const input = prompt.value,
      token = 'tc-' + uid().slice(0, 10);
    const pairs = picks.map((p, i) => ({
      ...p.value(),
      name: `${token}-${names[i]}`,
      label: `${p.value().provider}:${p.value().model}`,
      note: node('p', 'tc-status', 'Waiting'),
    }));
    d.dataset.busy = '1';
    d.oncancel = (e) => e.preventDefault();
    const head = node('div', 'tc-dialog-title', 'Preparing worktrees');
    d.replaceChildren(head, ...pairs.map((p) => p.note));
    const binding = id ? { project_id: id } : { use_default_workspace: true };
    // Stop before dispatching either prompt if the second setup fails. Never
    // delete a created worktree or replay an uncertain POST from the browser.
    try {
      for (const p of pairs) {
        if (!valid()) throw Error('Workspace changed.');
        p.note.textContent = `Creating ${p.name}…`;
        const { worktree } = await s.endpoints.createProjectWorktree(id, {
          name: p.name,
          branch: p.name,
          base: ref,
          clean: true,
        });
        if (
          !worktree?.dir ||
          worktree.base !== ref ||
          worktree.head_sha !== ref ||
          worktree.name !== p.name ||
          !valid()
        )
          throw Error('Worktree identity changed.');
        p.dir = worktree.dir;
        p.body = { ...binding, agent, provider: p.provider, model: p.model, worktree_dir: p.dir };
        const { session } = await s.endpoints.createBlankSession(p.body);
        if (
          !session?.id ||
          session.worktree_dir !== p.dir ||
          (session.project_id || '') !== id ||
          (session.agent || '') !== agent ||
          session.provider !== p.provider ||
          session.model !== p.model
        )
          throw Error('Could not verify thread binding.');
        p.session = session.id;
        p.note.textContent = `${p.label} · ${p.name} ready`;
      }
      if (!valid()) throw Error('Workspace changed before dispatch.');
      const instance = s.runEngine.admissionInstance?.peek();
      head.textContent = 'Sending both prompts';
      await Promise.all(
        pairs.map(async (p) => {
          const mid = uid();
          p.note.textContent = `${p.label} · ${p.name} · Sending…`;
          try {
            const body = {
              ...p.body,
              stream: true,
              include_server_tools: true,
              client_message_id: mid,
              input: [{ type: 'message', role: 'user', client_message_id: mid, content: input }],
            };
            const res = await s.endpoints.createResponse(
              body,
              p.session,
              uid(),
              AbortSignal.timeout(60000),
              undefined,
              instance ? { serverInstance: instance } : undefined,
            );
            const receipt = res.headers.get('x-response-id'),
              bound = res.headers.get('x-session-id');
            if (!res.ok || !receipt || (bound && bound !== p.session)) {
              void res.body?.cancel().catch(() => {});
              throw Error('No matching response receipt.');
            }
            // Term owns the run after admission. Native session navigation can
            // attach to this response from any device. Don't buffer a duplicate.
            void res.body?.cancel().catch(() => {});
            p.note.textContent = `${p.label} · ${p.name} · Accepted`;
          } catch (e) {
            p.note.textContent = `${p.name} · Delivery unconfirmed. Check the thread before retrying. ${e.message}`;
          }
        }),
      );
      head.textContent = 'Comparison threads';
    } catch (e) {
      head.textContent = 'Setup incomplete';
      d.append(
        node('p', '', `${e.message} No prompts sent. Check Worktrees and Recent for partial results.`),
      );
    } finally {
      delete d.dataset.busy;
      d.oncancel = null;
    }
    if (!d.open) return;
    for (const p of pairs)
      if (p.session)
        p.note.append(
          c.button(
            'arrow-up-right',
            'Open ' + p.name,
            () => {
              d.close();
              return c.select(p.session);
            },
            'Open',
          ),
        );
    const actions = node(
      'div',
      'tc-actions',
      c.button(null, 'Done', () => d.close(), 'Done'),
    );
    if (pairs.every((p) => p.session))
      actions.append(
        c.button(
          'diff',
          'Compare changes',
          () => diffView(c, d, id, pairs),
          'Compare changes',
          'tc-primary',
        ),
      );
    d.append(actions);
    void s.refreshSidebar().catch(c.notify);
  }
}
