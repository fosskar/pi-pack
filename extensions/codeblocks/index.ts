// codeblocks extension — clickable copy/herdr-term pills under replies and Alt+C session block history
import {
  copyToClipboard,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  matchesKey,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {
  formatHerdrTerminalChoice,
  getHerdrSocketPath,
  type HerdrTerminal,
  listHerdrTerminals,
  pickHerdrShell,
  stageTextInHerdrTerminal,
  terminalProgramName,
} from "./herdr.ts";

export interface CodeBlock {
  index: number;
  lang: string;
  code: string;
  lines: number;
  preview: string;
}

export interface SessionCodeBlock extends CodeBlock {
  historyIndex: number;
  repliesAgo: number;
}

export interface CodeBlocksEntryData {
  blocks: Array<{
    index: number;
    lang: string;
    code: string;
  }>;
}

interface HitRegion {
  row: number;
  startCol: number;
  endCol: number;
  action: "copy" | "term";
  block: CodeBlock;
}

interface ThemeLike {
  fg: (color: any, text: string) => string;
  bg?: (color: any, text: string) => string;
  bold?: (text: string) => string;
  style?: (text: string, opts: Record<string, any>) => string;
}

interface MouseEventLike {
  type: string;
  button?: string | number;
  x: number;
  y: number;
  wheelDelta?: number;
}

function summarizeCode(code: string): string {
  const first =
    code
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? "";
  return first.replace(/\s+/g, " ");
}

function toCodeBlock(index: number, lang: string, code: string): CodeBlock {
  return {
    index,
    lang,
    code,
    lines: code.split("\n").length,
    preview: summarizeCode(code),
  };
}

export function extractCodeBlocks(markdown: string): CodeBlock[] {
  if (!markdown) return [];
  const rawLines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: CodeBlock[] = [];

  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let fenceIndent = 0;
  let fenceLang = "";
  let body: string[] = [];

  const flush = () => {
    const code = body.join("\n");
    if (code.trim().length > 0) {
      blocks.push(toCodeBlock(blocks.length + 1, fenceLang, code));
    }
    inFence = false;
    fenceChar = "";
    fenceLen = 0;
    fenceIndent = 0;
    fenceLang = "";
    body = [];
  };

  for (const line of rawLines) {
    if (!inFence) {
      const open = /^( {0,3})(`{3,}|~{3,})([^\n]*)$/.exec(line);
      if (!open) continue;
      const marker = open[2];
      const info = open[3];
      // CommonMark: backtick fence info strings cannot contain backticks.
      if (marker[0] === "`" && info.includes("`")) continue;
      inFence = true;
      fenceIndent = open[1].length;
      fenceChar = marker[0];
      fenceLen = marker.length;
      fenceLang = info.trim().split(/\s+/)[0] ?? "";
      body = [];
      continue;
    }

    const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
    if (close && close[1][0] === fenceChar && close[1].length >= fenceLen) {
      flush();
      continue;
    }

    if (fenceIndent > 0) {
      let strip = 0;
      while (strip < fenceIndent && line[strip] === " ") strip++;
      body.push(line.slice(strip));
    } else {
      body.push(line);
    }
  }

  if (inFence) {
    flush();
  }

  return blocks;
}

export function extractAssistantText(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (
      item &&
      typeof item === "object" &&
      (item as { type?: unknown }).type === "text" &&
      typeof (item as { text?: unknown }).text === "string"
    ) {
      parts.push((item as { text: string }).text);
    }
  }
  return parts.join("\n\n");
}

export function collectSessionCodeBlocks(
  branchEntries: unknown[],
): SessionCodeBlock[] {
  const perReply: CodeBlock[][] = [];

  for (const entry of branchEntries) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as {
      type?: unknown;
      message?: { role?: unknown; content?: unknown };
    };
    if (e.type !== "message" || e.message?.role !== "assistant") continue;
    const blocks = extractCodeBlocks(extractAssistantText(e.message));
    if (blocks.length > 0) {
      perReply.push(blocks);
    }
  }

  const results: SessionCodeBlock[] = [];
  let historyIndex = 1;
  let repliesAgo = 0;

  for (let i = perReply.length - 1; i >= 0; i--) {
    for (const block of perReply[i]) {
      results.push({
        ...block,
        historyIndex: historyIndex++,
        repliesAgo,
      });
    }
    repliesAgo++;
  }

  return results;
}

function writeOsc52(text: string): void {
  const b64 = Buffer.from(text, "utf8").toString("base64");
  process.stdout.write(`\x1b]52;c;${b64}\x07`);
}

function stylePill(
  theme: ThemeLike,
  label: string,
  fg: "accent" | "warning",
): string {
  if (typeof theme.style === "function") {
    return theme.style(label, { fg, bg: "customMessageBg" });
  }
  const colored = theme.fg(fg, label);
  return typeof theme.bg === "function"
    ? theme.bg("customMessageBg", colored)
    : colored;
}

export function createPillsComponent(
  blocks: CodeBlock[],
  theme: ThemeLike,
  herdrEnabled: boolean,
  onAction: (action: "copy" | "term", block: CodeBlock) => void,
) {
  let cachedWidth: number | undefined;
  let cachedLines: string[] | undefined;
  let hitRegions: HitRegion[] = [];

  return {
    invalidate() {
      cachedWidth = undefined;
      cachedLines = undefined;
      hitRegions = [];
    },
    render(width: number): string[] {
      if (cachedLines && cachedWidth === width) return cachedLines;
      cachedWidth = width;
      hitRegions = [];

      const safeWidth = Math.max(12, width);
      const lines: string[] = [];
      let row = 0;
      let col = 1;
      let current = " ";

      const pushToken = (
        rawLabel: string,
        styled: string,
        action: "copy" | "term",
        block: CodeBlock,
        gapBefore: number,
      ) => {
        const tokenWidth = visibleWidth(rawLabel);
        const needed = (col > 1 ? gapBefore : 0) + tokenWidth;
        if (col > 1 && col + needed > safeWidth) {
          lines.push(current);
          row++;
          col = 1;
          current = " ";
        }
        const gap = col > 1 ? gapBefore : 0;
        if (gap > 0) {
          current += " ".repeat(gap);
          col += gap;
        }
        const startCol = col;
        current += styled;
        col += tokenWidth;
        hitRegions.push({
          row,
          startCol,
          endCol: col,
          action,
          block,
        });
      };

      for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i];
        const copyRaw = ` copy #${block.index} `;
        pushToken(
          copyRaw,
          stylePill(theme, copyRaw, "accent"),
          "copy",
          block,
          i === 0 ? 0 : 2,
        );

        if (herdrEnabled) {
          const termRaw = ` term #${block.index} `;
          pushToken(
            termRaw,
            stylePill(theme, termRaw, "warning"),
            "term",
            block,
            1,
          );
        }
      }

      if (col > 1) {
        lines.push(current);
      }

      cachedLines = lines;
      return lines;
    },
    handleMouse(event: MouseEventLike) {
      if (event.type !== "click") return undefined;
      if (
        event.button !== undefined &&
        event.button !== "left" &&
        event.button !== 0
      ) {
        return undefined;
      }
      const hit = hitRegions.find(
        (r) => r.row === event.y && event.x >= r.startCol && event.x < r.endCol,
      );
      if (!hit) return undefined;
      onAction(hit.action, hit.block);
      return { handled: true };
    },
  };
}

export default function (pi: ExtensionAPI) {
  let activeCtx: ExtensionContext | null = null;

  async function copyCodeBlock(
    code: string,
    label: string,
    ctx: ExtensionContext | null,
  ): Promise<void> {
    writeOsc52(code);
    try {
      await copyToClipboard(code);
    } catch {
      // OSC52 was already written to the active terminal stream.
    }
    const lineCount = code.split("\n").length;
    if (ctx?.hasUI) {
      ctx.ui.notify(
        `copied ${label} (${lineCount} ${lineCount === 1 ? "line" : "lines"})`,
        "info",
      );
    }
  }

  async function stageCodeBlockInHerdr(
    code: string,
    label: string,
    ctx: ExtensionContext | null,
  ): Promise<void> {
    const socketPath = getHerdrSocketPath();
    if (!socketPath) {
      if (ctx?.hasUI) {
        ctx.ui.notify("herdr socket not available", "warning");
      }
      return;
    }

    let terminals: HerdrTerminal[];
    try {
      terminals = await listHerdrTerminals(socketPath);
    } catch (err) {
      if (ctx?.hasUI) {
        const msg = err instanceof Error ? err.message : String(err);
        ctx.ui.notify(`herdr list failed: ${msg}`, "error");
      }
      return;
    }

    const { auto, candidates } = pickHerdrShell(
      terminals,
      process.env.HC_TERMINAL_ID,
    );

    if (candidates.length === 0) {
      if (ctx?.hasUI) {
        ctx.ui.notify("no live shell terminal found in herdr", "warning");
      }
      return;
    }

    let target = auto;
    if (!target) {
      if (candidates.length === 1 && !ctx?.hasUI) {
        target = candidates[0];
      } else if (ctx?.hasUI) {
        const choices = candidates.map((t) => formatHerdrTerminalChoice(t));
        const selected = await ctx.ui.select(
          `Stage ${label} in Herdr terminal:`,
          choices,
        );
        if (!selected) return;
        const idx = choices.indexOf(selected);
        target = idx >= 0 ? candidates[idx] : undefined;
      }
    }

    if (!target) return;

    try {
      await stageTextInHerdrTerminal(
        socketPath,
        target,
        code,
        process.env.HC_TERMINAL_ID,
      );
      if (ctx?.hasUI) {
        ctx.ui.notify(
          `staged ${label} -> ${target.address} (${terminalProgramName(target)})`,
          "info",
        );
      }
    } catch (err) {
      if (ctx?.hasUI) {
        const msg = err instanceof Error ? err.message : String(err);
        ctx.ui.notify(`herdr stage failed: ${msg}`, "error");
      }
    }
  }

  async function openHistoryPicker(ctx: ExtensionContext): Promise<void> {
    if (ctx.mode !== "tui") {
      if (ctx.hasUI) {
        ctx.ui.notify(
          "codeblocks picker requires interactive TUI mode",
          "error",
        );
      }
      return;
    }

    const allBlocks = collectSessionCodeBlocks(ctx.sessionManager.getBranch());
    if (allBlocks.length === 0) {
      ctx.ui.notify("no code blocks in this session", "info");
      return;
    }

    const herdrEnabled = Boolean(getHerdrSocketPath());

    const outcome = await ctx.ui.custom<
      { action: "copy" | "term"; block: SessionCodeBlock } | undefined
    >(
      (tui, theme, keybindings, done) => {
        let query = "";
        let selectedIndex = 0;
        let cachedWidth: number | undefined;
        let cachedLines: string[] | undefined;
        let rowTargets = new Map<number, number>();

        const getFiltered = (): SessionCodeBlock[] => {
          const q = query.trim().toLowerCase();
          if (!q) return allBlocks;
          return allBlocks.filter(
            (b) =>
              b.code.toLowerCase().includes(q) ||
              b.lang.toLowerCase().includes(q),
          );
        };

        const invalidate = () => {
          cachedWidth = undefined;
          cachedLines = undefined;
        };

        const padBoxLine = (inner: string, innerWidth: number): string => {
          const truncated = truncateToWidth(inner, innerWidth);
          const pad = Math.max(0, innerWidth - visibleWidth(truncated));
          return (
            theme.fg("borderAccent", "│") +
            " " +
            truncated +
            " ".repeat(pad) +
            " " +
            theme.fg("borderAccent", "│")
          );
        };

        return {
          invalidate,
          render(width: number): string[] {
            if (cachedLines && cachedWidth === width) return cachedLines;
            cachedWidth = width;
            rowTargets = new Map<number, number>();

            const boxWidth = Math.max(24, width);
            const innerWidth = Math.max(18, boxWidth - 4);
            const filtered = getFiltered();
            if (selectedIndex >= filtered.length) {
              selectedIndex = Math.max(0, filtered.length - 1);
            }

            const lines: string[] = [];

            // Top border with title
            const titleText = ` Code Blocks (${filtered.length}/${allBlocks.length}) `;
            const topRuleLen = Math.max(
              0,
              boxWidth - 2 - visibleWidth(titleText) - 1,
            );
            lines.push(
              theme.fg("borderAccent", "╭─") +
                theme.fg("accent", titleText) +
                theme.fg("borderAccent", `${"─".repeat(topRuleLen)}╮`),
            );

            // Search bar
            const searchLine = query
              ? `${theme.fg("accent", "/")} ${theme.fg("text", query)}`
              : theme.fg(
                  "dim",
                  herdrEnabled
                    ? "type to filter · 1-9/enter copy · tab term · esc close"
                    : "type to filter · 1-9/enter copy · esc close",
                );
            lines.push(padBoxLine(searchLine, innerWidth));
            lines.push(
              theme.fg("borderAccent", "├") +
                theme.fg("borderMuted", "─".repeat(boxWidth - 2)) +
                theme.fg("borderAccent", "┤"),
            );

            // Scrollable list (up to 8 visible items)
            const maxVisible = 8;
            if (filtered.length === 0) {
              lines.push(
                padBoxLine(
                  theme.fg("muted", "no matching code blocks"),
                  innerWidth,
                ),
              );
            } else {
              const half = Math.floor(maxVisible / 2);
              const start = Math.max(
                0,
                Math.min(
                  selectedIndex - half,
                  Math.max(0, filtered.length - maxVisible),
                ),
              );
              const end = Math.min(filtered.length, start + maxVisible);

              for (let idx = start; idx < end; idx++) {
                const item = filtered[idx];
                const isSelected = idx === selectedIndex;
                const numTag = `[${idx + 1}]`;
                const langTag = item.lang || "text";
                const ageTag =
                  item.repliesAgo === 0 ? "latest" : `${item.repliesAgo}m ago`;
                const meta = `${langTag} · ${item.lines}L · ${ageTag}`;
                const prefix = `${isSelected ? "▸ " : "  "}${numTag} `;
                const rightWidth = visibleWidth(meta);
                const previewMax = Math.max(
                  8,
                  innerWidth - visibleWidth(prefix) - rightWidth - 2,
                );
                const preview = truncateToWidth(item.preview, previewMax);
                const gap = Math.max(
                  1,
                  innerWidth -
                    visibleWidth(prefix) -
                    visibleWidth(preview) -
                    rightWidth,
                );

                const rowStr = isSelected
                  ? theme.fg("accent", prefix) +
                    theme.fg("text", preview) +
                    " ".repeat(gap) +
                    theme.fg("muted", meta)
                  : theme.fg("muted", prefix) +
                    theme.fg("dim", preview) +
                    " ".repeat(gap) +
                    theme.fg("dim", meta);

                rowTargets.set(lines.length, idx);
                lines.push(padBoxLine(rowStr, innerWidth));
              }
            }

            // Selected block preview (up to 4 lines)
            const active = filtered[selectedIndex];
            if (active) {
              lines.push(
                theme.fg("borderAccent", "├") +
                  theme.fg("borderMuted", "─".repeat(boxWidth - 2)) +
                  theme.fg("borderAccent", "┤"),
              );
              const rawPreviewLines = active.code.split("\n");
              const previewSlice = rawPreviewLines.slice(0, 4);
              for (const pLine of previewSlice) {
                lines.push(
                  padBoxLine(
                    theme.fg("mdCodeBlock", pLine.replace(/\t/g, "  ")),
                    innerWidth,
                  ),
                );
              }
              if (rawPreviewLines.length > 4) {
                lines.push(
                  padBoxLine(
                    theme.fg(
                      "dim",
                      `… +${rawPreviewLines.length - 4} more lines`,
                    ),
                    innerWidth,
                  ),
                );
              }
            }

            lines.push(
              theme.fg("borderAccent", `╰${"─".repeat(boxWidth - 2)}╯`),
            );

            cachedLines = lines;
            return lines;
          },
          handleInput(data: string): void {
            const filtered = getFiltered();

            if (
              keybindings.matches(data, "tui.select.cancel") ||
              matchesKey(data, "escape") ||
              matchesKey(data, "ctrl+c")
            ) {
              done(undefined);
              return;
            }

            if (
              keybindings.matches(data, "tui.select.confirm") ||
              matchesKey(data, "enter")
            ) {
              const picked = filtered[selectedIndex];
              done(picked ? { action: "copy", block: picked } : undefined);
              return;
            }

            if (herdrEnabled && matchesKey(data, "tab")) {
              const picked = filtered[selectedIndex];
              done(picked ? { action: "term", block: picked } : undefined);
              return;
            }

            if (
              keybindings.matches(data, "tui.select.up") ||
              matchesKey(data, "up") ||
              matchesKey(data, "ctrl+p")
            ) {
              if (filtered.length > 0) {
                selectedIndex =
                  (selectedIndex - 1 + filtered.length) % filtered.length;
                invalidate();
                tui.requestRender();
              }
              return;
            }

            if (
              keybindings.matches(data, "tui.select.down") ||
              matchesKey(data, "down") ||
              matchesKey(data, "ctrl+n")
            ) {
              if (filtered.length > 0) {
                selectedIndex = (selectedIndex + 1) % filtered.length;
                invalidate();
                tui.requestRender();
              }
              return;
            }

            if (
              keybindings.matches(data, "tui.select.pageUp") ||
              matchesKey(data, "pageUp")
            ) {
              if (filtered.length > 0) {
                selectedIndex = Math.max(0, selectedIndex - 8);
                invalidate();
                tui.requestRender();
              }
              return;
            }

            if (
              keybindings.matches(data, "tui.select.pageDown") ||
              matchesKey(data, "pageDown")
            ) {
              if (filtered.length > 0) {
                selectedIndex = Math.min(
                  filtered.length - 1,
                  selectedIndex + 8,
                );
                invalidate();
                tui.requestRender();
              }
              return;
            }

            if (
              matchesKey(data, "backspace") ||
              data === "\x7f" ||
              data === "\b"
            ) {
              if (query.length > 0) {
                query = query.slice(0, -1);
                selectedIndex = 0;
                invalidate();
                tui.requestRender();
              }
              return;
            }

            if (matchesKey(data, "ctrl+u") || data === "\x15") {
              if (query.length > 0) {
                query = "";
                selectedIndex = 0;
                invalidate();
                tui.requestRender();
              }
              return;
            }

            if (query.length === 0 && /^[1-9]$/.test(data)) {
              const idx = Number(data) - 1;
              const picked = filtered[idx];
              if (picked) {
                done({ action: "copy", block: picked });
              }
              return;
            }

            if (
              data.length === 1 &&
              data >= " " &&
              data <= "~" &&
              !data.startsWith("\x1b")
            ) {
              query += data;
              selectedIndex = 0;
              invalidate();
              tui.requestRender();
            }
          },
          handleMouse(event: MouseEventLike) {
            const filtered = getFiltered();
            if (
              event.type === "wheel" &&
              event.wheelDelta &&
              filtered.length > 0
            ) {
              const step = event.wheelDelta < 0 ? -1 : 1;
              selectedIndex = Math.max(
                0,
                Math.min(filtered.length - 1, selectedIndex + step),
              );
              invalidate();
              return { handled: true, render: true };
            }
            if (
              event.type === "click" &&
              (event.button === undefined ||
                event.button === "left" ||
                event.button === 0)
            ) {
              const idx = rowTargets.get(event.y);
              if (idx !== undefined && filtered[idx]) {
                done({ action: "copy", block: filtered[idx] });
                return { handled: true };
              }
            }
            return undefined;
          },
        };
      },
      {
        overlay: true,
        overlayOptions: { width: "80%", margin: 1 },
        blocked: { kind: "question", message: "Select code block" },
      },
    );

    if (!outcome) return;
    const label = `#${outcome.block.historyIndex}`;
    if (outcome.action === "term") {
      await stageCodeBlockInHerdr(outcome.block.code, label, ctx);
    } else {
      await copyCodeBlock(outcome.block.code, label, ctx);
    }
  }

  if (typeof pi.registerEntryRenderer === "function") {
    pi.registerEntryRenderer<CodeBlocksEntryData>(
      "codeblocks",
      (entry, _options, theme) => {
        const rawBlocks = entry.data?.blocks ?? [];
        const blocks = rawBlocks
          .filter(
            (b) => b && typeof b.code === "string" && b.code.trim().length > 0,
          )
          .map((b, idx) =>
            toCodeBlock(b.index ?? idx + 1, b.lang ?? "", b.code),
          );
        if (blocks.length === 0) {
          return {
            render: () => [],
            invalidate: () => {},
          };
        }
        const herdrEnabled = Boolean(getHerdrSocketPath());
        return createPillsComponent(
          blocks,
          theme,
          herdrEnabled,
          (action, block) => {
            const label = `#${block.index}`;
            if (action === "term") {
              void stageCodeBlockInHerdr(block.code, label, activeCtx);
            } else {
              void copyCodeBlock(block.code, label, activeCtx);
            }
          },
        );
      },
    );
  }

  pi.on("session_start", (_event, ctx) => {
    activeCtx = ctx;
  });

  pi.on("session_tree", (_event, ctx) => {
    activeCtx = ctx;
  });

  pi.on("turn_start", (_event, ctx) => {
    activeCtx = ctx;
  });

  pi.on("turn_end", (event, ctx) => {
    activeCtx = ctx;
    if (ctx.mode !== "tui") return;
    if (event.message?.role !== "assistant") return;
    const blocks = extractCodeBlocks(extractAssistantText(event.message));
    if (blocks.length === 0) return;

    pi.appendEntry<CodeBlocksEntryData>("codeblocks", {
      blocks: blocks.map((b) => ({
        index: b.index,
        lang: b.lang,
        code: b.code,
      })),
    });
  });

  pi.on("session_shutdown", () => {
    activeCtx = null;
  });

  pi.registerShortcut("alt+c", {
    description: "Open session code block history",
    handler: async (ctx) => {
      activeCtx = ctx;
      await openHistoryPicker(ctx);
    },
  });

  pi.registerCommand("codeblocks", {
    description:
      "Browse session code blocks, copy block N (/codeblocks [N]), or stage in Herdr (/codeblocks term [N])",
    handler: async (args, ctx) => {
      activeCtx = ctx;
      const tokens = args.trim().split(/\s+/).filter(Boolean);
      if (tokens.length === 0) {
        await openHistoryPicker(ctx);
        return;
      }

      const allBlocks = collectSessionCodeBlocks(
        ctx.sessionManager.getBranch(),
      );
      if (allBlocks.length === 0) {
        if (ctx.hasUI) ctx.ui.notify("no code blocks in this session", "info");
        return;
      }

      const isTerm = tokens[0] === "term";
      const numArg = isTerm ? (tokens[1] ?? "1") : tokens[0];
      const n = Number.parseInt(numArg, 10);
      if (!Number.isFinite(n) || n < 1 || n > allBlocks.length) {
        if (ctx.hasUI) {
          ctx.ui.notify(
            `usage: /codeblocks [1..${allBlocks.length}] or /codeblocks term [1..${allBlocks.length}]`,
            "warning",
          );
        }
        return;
      }

      const target = allBlocks[n - 1];
      if (isTerm) {
        await stageCodeBlockInHerdr(target.code, `#${n}`, ctx);
      } else {
        await copyCodeBlock(target.code, `#${n}`, ctx);
      }
    },
  });
}
