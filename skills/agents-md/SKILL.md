---
name: agents-md
description: Create or update a repo's AGENTS.md. Use when the user wants an AGENTS.md bootstrapped for a bare repo, or an existing one updated, tightened, or checked for stale claims.
---

# AGENTS.md

Pick the branch by user intent and whether `AGENTS.md` exists at the repo root:

- **Explicit `bootstrap`** (such as `/skill:agents-md bootstrap` or a request to start fresh) or **no `AGENTS.md`** -> [Bootstrap](#bootstrap): write a fresh lean file from non-inferable repo facts. When bootstrapping over an existing `AGENTS.md`, carry over explicit user decisions and rejections unless the user asks to drop them.
- **Existing `AGENTS.md` without `bootstrap`** -> [Audit](#audit): verify, trim bloat, and patch surgically. Never silently regenerate an existing file on an audit. Hand-maintained rules and recorded decisions cannot be rediscovered from code.

## Bootstrap

Inspect the repo directly (build manifests, CI workflows, formatter and linter configs, existing `README.md`, and `docs/`). Use parallel reads or subagents if available.

Every line in root `AGENTS.md` enters every session and dilutes instruction adherence as the file grows. Apply this filter to every candidate line: **would an agent get this wrong without being told, and does it apply to most tasks in this repo?**

Include only non-inferable, high-signal facts:

- **Verification commands**: exact build, test, lint, and format commands with required flags.
- **Non-standard conventions & constraints**: tooling choices, architecture boundaries, gotchas, or overrides that contradict standard defaults.
- **Hard boundaries**: files, directories, or commands the agent must never touch or run.
- **Pointers (progressive disclosure)**: one-line links to existing `docs/<file>` (`read before changing X`) instead of copying their contents.

Directives:

- Target under 60 to 100 lines at the repo root.
- Skip repo overviews, directory tours, and important-files lists unless a path is surprising or non-discoverable.
- Never duplicate `README.md` or write prose for rules a linter or formatter already enforces. Give the command to run the tool instead.
- Prefer canonical file pointers over pasted code snippets that drift out of date.
- For large monorepos or distinct subsystems, keep root `AGENTS.md` as a lean index and place subsystem-specific rules in nested `<subdir>/AGENTS.md` files.
- Match the register of the user's other `AGENTS.md` files (terse prose, lowercase headings).

## Audit

The existing file is the **authority**. The repo is the evidence. The job is verification and trimming, not authorship.

1. **Inventory every line.** Split the file into checkable claims (commands, paths, option names, counts, absence claims like `no X exists`) and **decisions** (rules, preferences, rejections, style mandates). Decisions represent the user's law and remain unchanged unless the user says otherwise.
2. **Verify each claim** against the repo by running commands and checking paths or options (in parallel or via subagents if available). Classify each item:
   - **true**: accurate and non-inferable (keep).
   - **stale**: contradicts the repo (patch to match reality).
   - **dead**: refers to something removed (flag instead of deleting silently).
   - **bloat / inferable**: duplicates `README.md` or restates obvious directory layout, linter-enforced style, or standard defaults (flag for trimming or moving to `docs/` or a nested `AGENTS.md`).
3. **Note gaps**: non-inferable facts an assistant needs that the file lacks (changed verification commands, new hard boundaries, critical gotchas). Propose additions in the file's own register and structure instead of imposing a template or retitling sections.
4. **Patch surgically.** Edit only lines with a verified defect or an accepted gap. Title, structure, ordering, and register stay. Rejections and `do not re-suggest` records are sacred because code cannot express them. Removing one is never a fix.
5. **Report the diff** grouped as fixed / added / flagged-dead / flagged-bloat, each with its evidence. The user decides on flagged items.

Done when every checkable claim is classified with evidence, every stale claim is patched, bloat is flagged for review, and the diff contains no removed or reworded decision.
