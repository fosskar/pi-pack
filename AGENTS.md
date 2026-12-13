# pi-pack

Distributes Pi extensions, skills, prompt templates, and themes via Nix/Home Manager and as a Pi git package.

## rules

- do not add JS dependencies to run extensions (Pi provides core extension packages at runtime)
- keep tool names, command names, custom message types, and persisted entry types stable
- keep each extension `README.md` and the security notes in root `README.md` accurate
- checks must pass on `x86_64-linux`, `aarch64-linux`, and `aarch64-darwin`

## architecture

Source routing:

- extensions: `extensions/<name>/index.ts`, `README.md`, `test/<name>.test.ts`
- skills: `skills/<name>/SKILL.md` (keep support files and skill-owned CLIs in the same directory)
- prompt templates: `prompts/*.md` (filename becomes slash command)
- themes: `themes/*.json`
- Nix discovery & checks: `flake.nix`, `nix/home-manager.nix`, `nix/test/{preload.ts,helpers.ts,run.ts}`

`flake.nix` auto-discovers non-hidden entries in all four resource dirs and passes those enum lists into `nix/home-manager.nix`.

## extensions & tests

- export a default factory taking `ExtensionAPI` and define tool parameters with `typebox`
- guard TUI-only behavior by Pi run mode
- start long-lived resources lazily on session use and close them in `session_shutdown` (see `extensions/sketch`; minimal example in `extensions/clipboard`)
- throw from tool `execute` on failure, bound tool output, propagate cancellation signals, and reconstruct state from session entries on reload
- register every new `extensions/<name>/test/<name>.test.ts` explicitly in `nix/test/run.ts`
- use `createMockPi()` from `nix/test/helpers.ts` and add shared runtime stubs to `nix/test/preload.ts`

## skills, prompts & themes

- skills use kebab-case dirs with `name` and `description` frontmatter (`disable-model-invocation: true` only for explicit-only skills) and relative support links
- prompts use `description` frontmatter (and `argument-hint` when accepting arguments)
- themes keep `$schema`, unique `name`, reusable `vars`, and the complete Pi `colors` map

## verification

```bash
nix fmt
nix build .#
nix flake check
bun --preload ./nix/test/preload.ts ./nix/test/run.ts
```

- use `nix flake check` as the normal test entry point (no devshell or `package.json`)
- `pi-compatibility` loads every `extensions/*/index.ts` and `themes/*.json` in an offline Pi RPC process (no network or credentials at load time)

## sharp edges

- keep `resourcePackages` in `nix/home-manager.nix` synced with resource CLI needs and covered by `home-manager-no-*` checks:
  - `extensions.llm-wiki` -> `pkgs.git`
  - `skills.ai-tells` -> `cfg.package.ai-tells`
  - `skills.osm` -> `cfg.package.osm-cli`
  - `skills.paperless` -> `cfg.package.paperless-cli`
  - `skills.security-audit` -> `pkgs.nodejs`
