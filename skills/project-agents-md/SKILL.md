---
name: project-agents-md
description: Create, rewrite, or audit a project's AGENTS.md. Use when the user wants a project AGENTS.md bootstrapped for a repo, or an existing one updated, refreshed, or checked for stale claims.
---

# AGENTS.md

Pick the branch by user intent and whether `AGENTS.md` exists at the repo root:

- **Explicit `bootstrap`** (such as `/skill:project-agents-md bootstrap` or a request to start fresh) or **no `AGENTS.md`** -> [Bootstrap](#bootstrap): generate project instructions from the codebase. When bootstrapping over an existing `AGENTS.md`, carry over recorded decisions, rejections, and non-obvious sharp edges unless the user asks to drop them.
- **Existing `AGENTS.md` without `bootstrap`** -> [Audit](#audit): verify and patch surgically. Regenerating an existing file during an audit is never an option because hand-maintained rules and recorded decisions cannot be rediscovered from code.

## Bootstrap

Scan the repository across its main areas (core source, tests, build/config files, scripts, and `docs/`) using parallel reads or subagents if available, then synthesize `AGENTS.md` at the repo root with `# <repo>` as the H1 heading.

Organize the file into short topical `##` sections named after the repo's real concerns (such as `rules`, `architecture` with source routing, 1 to 3 sections for the repo's key subsystems or workflows, `verification`, and `sharp edges`). Avoid both generic `# Repository Guidelines` boilerplate and one flat catch-all list.

Directives:

- Write a practical reference for a coding agent landing cold in this repo, covering how the pieces fit together, where changes belong, domain rules, exact build/test/lint/format commands, and non-obvious sharp edges.
- Keep one fact per bullet (short, scannable lines rather than multi-sentence paragraph bullets).
- Use concrete paths, commands, option names, and naming patterns.
- Skip what is already obvious from a glance at the code, `README.md` duplication, and prose for formatting rules a linter already enforces (give the formatter command instead).
- For large monorepos or distinct subsystems, put subsystem-only details in nested `<subdir>/AGENTS.md` files and link to `docs/` for deep rationale.
- Match the register of the repo's existing docs (terse prose, lowercase headings).

## Audit

The existing file is the **authority**. The repo is the evidence. The job is verification, not authorship.

1. **Inventory every claim.** Split the file into checkable claims (commands, paths, option names, counts, absence claims like `no X exists`) and **decisions** (rules, preferences, rejections, style mandates). Decisions represent the user's law and remain unchanged unless the user says otherwise.
2. **Verify each claim** against the repo by running commands and checking paths or options. Classify each item:
   - **true**: accurate and useful (keep).
   - **stale**: contradicts the repo (patch to match reality).
   - **dead**: refers to something removed (flag instead of deleting silently).
   - **redundant**: duplicates `README.md` or linter-enforced style (flag for trimming).
3. **Note gaps**: important facts an assistant needs that the file lacks (new subsystems or changed commands). Propose additions in the file's own register and structure instead of imposing a template or retitling sections.
4. **Patch surgically.** Edit only lines with a verified defect or an accepted gap. Title, structure, ordering, and register stay. Rejections and `do not re-suggest` records are sacred because code cannot express them. Removing one is never a fix.
5. **Report the diff** grouped as fixed / added / flagged-dead / flagged-redundant, each with its evidence. The user decides on flagged items.

Done when every claim in the file is classified with evidence, every stale claim is patched, and the diff contains no removed or reworded decision.
