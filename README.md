# pi-pack

Shareable extensions, prompts, skills, and themes for Pi.

## Install

### Home Manager

Use this method on Nix systems. The module deploys all resources and installs their required CLI packages.

Add the flake input:

```nix
{
  inputs.pi-pack.url = "github:fosskar/pi-pack";
}
```

Import and enable the Home Manager module:

```nix
{
  imports = [ inputs.pi-pack.homeModules.default ];
  programs.pi-pack.enable = true;
}
```

### Pi package manager

Install all resources directly through Pi:

```bash
pi install git:github.com/fosskar/pi-pack
```

Pi records the package in `~/.pi/agent/settings.json`. Use `pi config` to enable or disable individual resources.

Some resources need extra CLI tools (`git` for `llm-wiki`, `node` for `security-audit`, and the Nix-packaged CLIs for `ai-tells`, `osm`, and `paperless`). See their entries below.

### Use one skill from Nix

Home Manager can deploy one skill for another agent:

```nix
{
  home.file.".claude/skills/osm".source = "${inputs.pi-pack}/skills/osm";
}
```

## Contents

### Extensions

| extension                                      | description                                                                                                                                                                                                                       | commands                                                                      |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [clipboard](extensions/clipboard/)             | Copy generated text through OSC52. Requires a terminal that accepts OSC52 clipboard writes.                                                                                                                                       |                                                                               |
| [codeblocks](extensions/codeblocks/)           | Clickable `copy #N` / Herdr `term #N` pills under replies with code blocks and `Alt+C` searchable session code-block history.<br><img src="extensions/codeblocks/preview.svg" width="380" alt="codeblocks preview">               | `/codeblocks`                                                                 |
| [direnv](extensions/direnv/)                   | Load `direnv` environment variables on session start and watch tracked files for changes.                                                                                                                                         | `/direnv`                                                                     |
| [fetch](extensions/fetch/)                     | Fetch web pages, PDFs, and APIs over HTTP (`curl_cffi` + `trafilatura` + `pymupdf` + `Accept: text/markdown`, with raw HTTP fallback).                                                                                            |                                                                               |
| [llm-wiki](extensions/llm-wiki/)               | Safely operate an existing Git-backed wiki without GitHub APIs. Requires `git` in `PATH` and a Git repository named `llm-wiki`. pi-pack does not create it.                                                                       | `/wiki-capture`, `/wiki-query`, `/wiki-observe`, `/wiki-lint`, `/wiki-status` |
| [oracle](extensions/oracle/)                   | Ask a second model to review, critique, or challenge a conclusion. Requires a second configured model provider.                                                                                                                   | `/oracle`                                                                     |
| [permission-gate](extensions/permission-gate/) | Lightweight `rtk`-aware `bash` command blocklist and confirmation guard.                                                                                                                                                          | `/gate`                                                                       |
| [pi-to-PI](extensions/pi-to-PI/)               | Rewrite standalone `pi` to `PI` in the system prompt for Anthropic models.                                                                                                                                                        |                                                                               |
| [sketch](extensions/sketch/)                   | Open a browser sketch pad and send the result as image input. Requires a browser on the machine that runs Pi.                                                                                                                     | `/sketch`                                                                     |
| [statusline](extensions/statusline/)           | Compact single-line TUI footer with model, Nerd Font context ring, subscription rate limits (`anthropic`/`openai-codex`), and project name.<br><img src="extensions/statusline/preview.svg" width="380" alt="statusline preview"> | `/statusline`                                                                 |

### Prompts

| prompt                          | description                                                                                  | commands            |
| ------------------------------- | -------------------------------------------------------------------------------------------- | ------------------- |
| [commit](prompts/commit.md)     | Split the current work into atomic commits with jj without moving bookmarks or pushing.      | `/commit`           |
| [publish](prompts/publish.md)   | Rebase on `origin` and push `main` to a remote.                                              | `/publish [remote]` |
| [simplify](prompts/simplify.md) | Pass through the current diff for simplification opportunities that result in net less code. | `/simplify`         |

### Skills

| skill                                          | description                                                                                                                                                                                                                         |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [ai-tells](skills/ai-tells/)                   | Check prose for AI tells or clean them out. Runs vale with the [tbhb/vale-ai-tells](https://github.com/tbhb/vale-ai-tells) and proselint styles.                                                                                    |
| [handoff](skills/handoff/)                     | Compact the current conversation into a handoff document.                                                                                                                                                                           |
| [huh](skills/huh/)                             | Give a clearer and simpler explanation of the last answer.                                                                                                                                                                          |
| [ops-review](skills/ops-review/)               | Create a visual HTML report and examine a selected infrastructure risk.                                                                                                                                                             |
| [osm](skills/osm/)                             | Find places, nearby points of interest, and public transport stops.                                                                                                                                                                 |
| [paperless](skills/paperless/)                 | Search and read documents, receipts, invoices, and scans through a bounded read-only interface. Requires a paperless-ngx instance, `PAPERLESS_URL`, and `PAPERLESS_API_TOKEN`.                                                      |
| [project-agents-md](skills/project-agents-md/) | Create, rewrite, or audit a project's repository-level `AGENTS.md` (with explicit `bootstrap` mode).                                                                                                                                |
| [readme](skills/readme/)                       | Write, rewrite, or audit a repository's `README.md` with factual, non-slop prose.                                                                                                                                                   |
| [research](skills/research/)                   | Send a background agent to investigate a question against primary sources and report cited findings in the conversation.                                                                                                            |
| [review-pong](skills/review-pong/)             | Ask a second model to challenge review findings until the verdicts are stable.                                                                                                                                                      |
| [security-audit](skills/security-audit/)       | Audit a codebase for vulnerabilities and report confirmed findings with evidence and fixes. Original skill by [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill). Requires `node`.               |
| [show-me](skills/show-me/)                     | Explain the current topic visually with diagrams, code-shape sketches, and focused HTML artifacts. Original skill by [humanlayer/skills](https://github.com/humanlayer/skills/blob/main/plugins/show-me/skills/show-me/SKILL.md).   |
| [socratic-tutor](skills/socratic-tutor/)       | Structured Socratic tutoring with diagnostic placement, a 0-5 skill map, spaced review, and a final assessment. Original skill by [janestreet/agent_skills](https://github.com/janestreet/agent_skills/tree/master/socratic-tutor). |
| [teach](skills/teach/)                         | Teach the user a skill or concept in the current workspace.                                                                                                                                                                         |

### Themes

Set `"theme": "<name>"` in `settings.json`.

| [grey-amber](themes/grey-amber.json)                | [grey-teal](themes/grey-teal.json)                |
| :-------------------------------------------------- | :------------------------------------------------ |
| ![grey-amber preview](assets/themes/grey-amber.svg) | ![grey-teal preview](assets/themes/grey-teal.svg) |
| **[pi-jade](themes/pi-jade.json)**                  | **[pi-pi](themes/pi-pi.json)**                    |
| ![pi-jade preview](assets/themes/pi-jade.svg)       | ![pi-pi preview](assets/themes/pi-pi.svg)         |

## Develop

```bash
nix build .#     # packaged resources under share/pi-pack/
nix fmt          # nixfmt, Prettier, deadnix, statix
nix flake check  # builds, module evaluation, formatting, extension tests
```

Run `nix flake show` for the full output list.

## Security

extensions execute code in the agent process. review them before installing from git.

skills can instruct an agent to run commands. review them before enabling in unattended services.

## License

MIT
