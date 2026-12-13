# statusline

Compact single-line TUI footer replacing Pi's default footer.

![statusline preview](preview.svg)

## Layout

- **Left**: model ID + thinking level, 8-step Nerd Font radial context ring (`󰪞`–`󰪥`) + absolute token usage (`120k/1.0M`), and subscription rate-limit usage (`5h 18% 7d 42%`) for `anthropic` and `openai-codex` (cached 5 minutes, polled asynchronously for the active provider).
- **Right**: project name (repo root basename for Git/`jj` repos, shortened `~` path otherwise) + branch (omits `detached`), followed by inline extension statuses (e.g. `direnv`).

## Interface

- Command: `/statusline` — toggle between the custom statusline and Pi's default footer.
- Command: `/statusline refresh` — force refresh of subscription rate-limit usage.
