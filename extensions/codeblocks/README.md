# codeblocks

Copy unwrapped fenced code blocks or stage them into a Herdr shell terminal without line-wrap corruption.

![codeblocks preview](preview.svg)

## Interface

- **Under-reply pills**: appends clickable `copy` pills (`copy #1`, `copy #2` when a reply has multiple blocks) below assistant replies that contain fenced code blocks. Inside Herdr (`HC_TERMINAL_SOCKET` or `HC_SOCKET` set), adds matching `term` pills. Clicking flips the pill to `✓ copied` or `✓ staged` and triggers Pi's top-right flash toast.
- **Shortcut**: `Alt+C` opens a searchable overlay of all fenced code blocks on the active session branch (newest reply first).
  - Type to filter by content or language (`Backspace` deletes, `Ctrl+U` clears).
  - Keys `1` through `9` (when filter is empty), `Enter`, or clicking a row copy the selected block.
  - `Tab` (inside Herdr) stages the selected block into a live shell terminal.
- **Commands**:
  - `/codeblocks`: open the history overlay for code blocks in the session.
  - `/codeblocks <N>`: copy block `N` from session history (`1` = newest).
  - `/codeblocks term [N]`: stage block `N` (default `1`) into a Herdr shell terminal.

## Clipboard and Herdr behavior

- **Clipboard**: extracts raw CommonMark fenced code blocks before TUI width wrapping or indentation. It writes an OSC52 sequence to standard output and calls Pi's `copyToClipboard` helper.
- **Herdr staging**: queries `terminal.list` over the `herdr-core` Unix socket. When one live shell matches the current Herdr tab (`herdr.tab` or `where`), it uses that shell; otherwise it prompts with `ctx.ui.select`. The selected block is sent inside bracketed paste (`\x1b[200~...\x1b[201~`) over a framed `terminal.attach` stream without pressing `Enter`.

## Safety

- Active only in interactive TUI mode (`ctx.mode === "tui"`).
- Control characters and escape bytes other than `\n` and `\t` are stripped before bracketed paste so a code block cannot escape paste mode and auto-execute in the target shell.
