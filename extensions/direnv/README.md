# direnv

Loads `direnv` environment variables on session start and reloads when tracked files change.

## Interface

- Command: `/direnv` — force reload of the current directory's `direnv` environment.
- Status: displays `direnv`, `direnv:blocked`, or `direnv:err` in TUI mode.

## Lifecycle

- Runs `direnv export json` asynchronously on `session_start` (single-flight locked so slow `nix-direnv` evaluations do not stack).
- Decodes `DIRENV_WATCHES` via `direnv show_dump` (falling back to `.envrc`) and watches those paths with a 300ms debounce.
- Closes all file watchers and clears timers on `session_shutdown`.

## Requirements

- `direnv` in `PATH` (no-ops cleanly if absent).
- `.envrc` must be allowed via `direnv allow`.
