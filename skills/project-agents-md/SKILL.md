---
name: project-agents-md
description: Create, rewrite, or audit a project's repository-level AGENTS.md. Use when the user wants a project AGENTS.md bootstrapped for a repo, updated, tightened, or checked for stale claims and bloat.
---

# project AGENTS.md

This skill is for **project-level** `AGENTS.md` files (committed inside a repository), not user-global `~/AGENTS.md` preferences.

Pick the branch by user intent and whether `AGENTS.md` exists at the repo root:

- **Explicit `bootstrap`** (such as `/skill:project-agents-md bootstrap` or a request to start fresh) or **no `AGENTS.md`** -> [Bootstrap](#bootstrap): write a fresh project `AGENTS.md` grounded in the repo. When bootstrapping over an existing `AGENTS.md`, carry over recorded user decisions, rejections, and non-obvious code quirks unless the user asks to drop them.
- **Existing `AGENTS.md` without `bootstrap`** -> [Audit](#audit): verify claims and trim inferable bloat with surgical patches. Never silently regenerate an existing file on an audit.

## Inclusion filter

Before writing any line into a project `AGENTS.md`, ask two questions:

1. Could an agent find this by reading the code?
2. Would it actually go and look before making a mistake?

If both answers are yes, leave it out. What belongs in a project `AGENTS.md` is what the agent cannot infer from code alone, or what costs repeated digging or silent breakage every session.

## Bootstrap

Inspect the repo directly (build manifests, CI workflows, formatter and linter configs, tests, existing `README.md`, and `docs/`). Use parallel reads or subagents when available.

Include what fits the repo:

- **Verification commands** (near the top): exact build, single-test, full-test, lint, and format commands with required flags and platform traps (such as multi-arch `binfmt` or env vars needed by integration tests).
- **Quirks, gotchas & misleading code**: non-obvious invariants that break silently, old patterns not to copy, files that look unused but are required, and subtle runtime or build traps (such as Nix `lib.fileset` filters or token expiry).
- **Decisions, boundaries & workflows**: rejected approaches with their rationale and files or directories never to edit. Include dependency caps and external release or deploy flows when relevant.
- **Pointers (progressive disclosure)**: one-line links to `docs/decisions/` or subsystem docs (`read before changing X`) instead of copying their contents.

Sizing and scoping:

- Scale length to project complexity: ~20 to 50 lines for a small single-purpose repo, ~60 to 150 lines for a multi-subsystem repo, and under 200 lines at the repo root.
- For large monorepos or distinct subsystems, keep root `AGENTS.md` to cross-cutting rules and put subsystem-specific quirks in nested `<subdir>/AGENTS.md` files.
- Skip generic project overviews, obvious directory tours, and `README.md` duplication.
- Skip prose for rules already enforced by a formatter, linter, or typechecker. Give the command to run the tool instead.
- Prefer canonical file pointers over pasted code snippets that drift out of date.
- Skip personal global preferences (those belong in user-global `~/AGENTS.md`) and avoid `IMPORTANT` or ALL-CAPS emphasis.
- Match the register of the user's other `AGENTS.md` files (terse prose, lowercase headings).

## Audit

The existing file is the **authority**. The repo is the evidence. The job is verification and trimming, not authorship.

1. **Inventory every line.** Split the file into checkable claims (commands, paths, option names, counts, absence claims like `no X exists`) and **decisions** (rules, preferences, rejections, style mandates). Decisions represent the user's law and remain unchanged unless the user says otherwise.
2. **Verify each claim** against the repo by running commands and checking paths or options. Classify each item:
   - **true**: accurate and non-inferable (keep).
   - **stale**: contradicts the repo (patch to match reality).
   - **dead**: refers to something removed (flag instead of deleting silently).
   - **bloat / inferable**: duplicates `README.md` or restates obvious layout, linter-enforced style, or standard defaults (flag for trimming or moving to `docs/` or a nested `<subdir>/AGENTS.md`).
3. **Note gaps**: non-inferable facts or recurring gotchas the file lacks (changed verification commands, new hard boundaries, silent failure traps). Propose additions in the file's own register and structure instead of imposing a template or retitling sections.
4. **Patch surgically.** Edit only lines with a verified defect or an accepted gap. Title, structure, ordering, and register stay. Rejections and `do not re-suggest` records are sacred because code cannot express them. Removing one is never a fix.
5. **Report the diff** grouped as fixed / added / flagged-dead / flagged-bloat, each with its evidence. The user decides on flagged items.

Done when every checkable claim is classified with evidence, every stale claim is patched, bloat is flagged for review, and the diff contains no removed or reworded decision.
