# Term Code

A [T3 Code](https://t3.codes/)-inspired coding workspace for the [term-llm](https://github.com/term-llm/term-llm) web UI. Switch layouts without leaving your conversation or losing your draft. The transcript, composer, model picker, terminal and diff viewer are all Term's own.

## Install

Run this on the machine that serves your Term web UI, as the same user:

```sh
term-llm extensions install sam-saffron-jarvis/term-code
```

Review the prompts. In **Settings → Extensions**, select **Rescan files** if needed, enable **Term Code**, then **Save and reload UI**. Choose **Code** in the sidebar or open the web UI with `?code=1`. Use **← Term** or `?code=0` to go back. The extension is enabled server-wide; the layout choice is per tab.

![Term Code showing a Git workspace, a Ruby conversation and the thread inspector](.github/workspace.png)

*Disposable Git project with a scripted conversation. Git controls appear only when the workspace supports them.*

## Using the workspace

- **Ctrl/⌘ K** searches commands, projects, loaded threads and server history. **Alt N** starts a thread; **Alt ↑ / ↓** moves between sidebar threads.
- **Ctrl + backtick** opens the native terminal from chat. Use **Hide terminal** to leave the shell running.
- **Thread** shows the workspace, review actions, activity and lineage. On phones, use the top-right inspector button.
- **Files** opens the thread's workspace. Click a line number, Shift-click another and choose **Reference selection** to append a path and range to the composer. This doesn't paste file contents or send a message. Files and Terminal ask before creating a blank thread for an unsent draft.
- **Commit** opens Term's native workflow after confirmation. It can stage changes and use a model to draft the commit message.

### Compare two models

In a Git workspace with worktrees enabled, choose **Compare models**, review the text, pick two targets and confirm. Each gets a new thread and a clean branch at the same commit. Neither receives the original chat history, attachments or uncommitted changes. Open the threads individually or review both patches side by side.

Worktrees isolate checkouts, not processes or permissions. Setup hooks may run. Both requests use server tools and new-thread permissions, and both can incur charges. If setup fails, neither prompt is sent and any partial work is left intact. After setup, delivery can fail independently. Check both threads before retrying. Manage the branches through Term's **Worktrees** panel.

## Maintenance

```sh
term-llm extensions update term-code
term-llm extensions rollback term-code
term-llm extensions remove term-code
```

These commands apply to CLI-managed installs. Updates are manual. To bypass extensions, open a fresh tab with `?safe-mode=1`.

This is a trusted JavaScript extension, not a sandbox. It uses the private Preact store via `host.js` as well as the extension API. The store and DOM selectors can change between Term versions. Tested on v0.9.144 (`360754eb`). No build step or server changes required.

## Tests

Run `python tests/test.py` from a checkout with Python Playwright, Chromium at `/usr/bin/chromium`, Git and `term-llm` on `PATH`. The tests use temporary homes, loopback servers, Git worktrees and the offline `debug:fast` provider. They cover desktop and mobile navigation, draft retention, file references, terminal, diffs, paired runs and partial setup failure. They don't call a paid model or publish commits. Screenshots and logs go to `out/`.
