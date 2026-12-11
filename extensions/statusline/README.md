# statusline

Compact single-line TUI footer replacing Pi's default footer.

## Layout

- **Left**: working directory (`~`-shortened), Git branch (omits `detached` for colocated `jj` repos), and inline extension statuses (e.g. `direnv`).
- **Right**: 8-cell thin color-coded context bar (`━━━─────`) + absolute token usage (`122k/1.0M`), model ID, and thinking level.

## Interface

- Command: `/statusline` — toggle between the custom statusline and Pi's default footer.
