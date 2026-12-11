# statusline

Compact two-line TUI footer replacing Pi's default footer.

## Layout

- **Line 1**: working directory (`~`-shortened), Git branch (omits `detached` for colocated `jj` repos), inline extension statuses (e.g. `direnv`), and right-aligned `model · thinkingLevel`.
- **Line 2**: 10-cell color-coded context bar + absolute token usage (`122k/1.0M`), and right-aligned session totals (`↑in ↓out · $cost`).

## Interface

- Command: `/statusline` — toggle between the custom statusline and Pi's default footer.
