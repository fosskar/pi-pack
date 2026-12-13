---
name: readme
description: Write, rewrite, or audit a repository's README.md. Use when the user wants a concise, factual, non-slop README for a project, Nix flake, NixOS module, CLI tool, or NixOS config, or wants an existing README tightened and verified against the repo.
---

# README.md

Pick the mode by what exists and what the user asked:

- **Bootstrap / Rewrite** (no `README.md`, or the user asks for a rewrite): read the repo first and write a tight README from scratch.
- **Audit / Tighten** (existing `README.md` to update, verify, or de-slop): verify every claim against the repo and cut filler and AI tells while preserving the author's voice and intentional tradeoffs.

## 1. Read the repo first

Inspect the repository before writing any text:

- `flake.nix` (inputs, `packages`, `nixosModules`, `homeManagerModules`, `flakeModules`, `devShells`, `templates`, `nixosConfigurations`, `checks`) or the primary build/package manifest
- top-level directory layout and existing `docs/`
- CLI flags, entrypoints, module options, and license file

Every command, path, option name, and flake attribute in the README must exist in the repo. Never invent features, badges, URLs, or workflows.

## 2. Structure

Target 50 to 180 lines. Keep reference manuals in `docs/` and link to them instead of turning `README.md` into a manual. Pick the layout that fits the repo:

- **Library / flake module / small tool**: title + 1 to 3 sentence intro -> minimal working `flake.nix` snippet or CLI command -> compatibility/prerequisites (only if real) -> link to docs -> license.
- **CLI / deployment tool**: title + 1 to 3 sentence intro -> quick start with one real command or short real output block -> how it works or comparison to the obvious alternative -> prerequisites and limitations -> link to docs.
- **NixOS config / infra monorepo**: title + 1 to 3 sentence intro (state scope and non-goals if personal) -> short flat directory tree -> exported flake outputs (`nix flake show`) -> specific design choices or workflow.

Section rules:

- **Intro**: state what the project is and what problem it solves. Mention how it differs from the incumbent when relevant. Skip tagline pitches.
- **Why / tradeoffs / limitations**: include only non-obvious decisions, constraints, or comparisons. Skip if there is nothing non-obvious to say.
- **Docs / license**: link only to files or sites that actually exist.
- **Omit thin sections**: never add boilerplate `Roadmap`, `Contributing`, `Acknowledgements`, `Support`, or `Star this repo` sections unless the repo already has real content for them.

## 3. Anti-slop style rules

Write dry, plain, engineer-to-engineer English:

- **Zero emojis** in headings, bullets, or prose.
- **Skip centered HTML hero blocks** (`<div align="center">`) and shields.io badge walls. Keep at most 1 to 2 functional badges (CI, docs) if the repo already uses them; otherwise omit badges.
- **Skip `Key Features` marketing lists** with bold-colon lead-ins (`- **Blazing Fast**: ...`, `- **Modular Design**: ...`). Use plain sentences or concise bullets that name concrete mechanisms.
- **Avoid banned AI-slop phrasing**: never use `delve`, `leverage`, `robust`, `seamless`, `effortless`, `streamline`, `empower`, `elevate`, `cutting-edge`, `comprehensive`, `batteries-included`, `modern`, `powerful`, `battle-tested`, `unlock`, `harness`, `supercharge`, `blazing fast`, `in today's ...`, `whether you're X or Y`, `not just X — it's Y`, `welcome to`, `happy hacking`, or `feel free to`.
- **Skip decorative ASCII architecture diagrams** that just restate the directory tree.
- **Avoid uniform rhythm**: vary sentence and paragraph length naturally. Avoid overusing em-dashes and rule-of-three lists (`fast, reliable, and scalable`).
- **Specificity test**: if a sentence could be pasted into another repo by swapping the project name, delete it or rewrite it with concrete details from this repo.

## 4. Audit mode

When auditing an existing `README.md`:

1. Check every path, command, flake output, option name, and link against the repo. Fix stale claims; flag removed features instead of silently inventing replacements.
2. Preserve intentional voice, humor, scope disclaimers, and recorded tradeoffs.
3. Cut AI tells, empty sections, and generic filler.

## 5. Verify before finishing

1. Re-read every path, command, flake output, and option name against the repo.
2. Delete every sentence that does not add a new fact.
3. If `ai-tells` is in `PATH`, run `ai-tells README.md` and fix real findings without distorting facts.
