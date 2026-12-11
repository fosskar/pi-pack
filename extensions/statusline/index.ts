// statusline extension — compact 2-line footer with context bar, absolute token count, and inline statuses
import { homedir } from "node:os";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

const BAR_WIDTH = 10;

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

export function shortenHome(dir: string, home = homedir()): string {
  if (!dir) return "";
  if (dir === home) return "~";
  if (dir.startsWith(`${home}/`)) return `~${dir.slice(home.length)}`;
  return dir;
}

export function renderBar(ratio: number, width = BAR_WIDTH): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const filled = Math.round(clamped * width);
  return "█".repeat(filled) + "░".repeat(width - filled);
}

function alignLine(left: string, right: string, width: number): string {
  const leftW = visibleWidth(left);
  const rightW = visibleWidth(right);
  if (leftW + rightW + 2 <= width) {
    return left + " ".repeat(width - leftW - rightW) + right;
  }
  const availableLeft = Math.max(0, width - rightW - 2);
  if (availableLeft >= 10) {
    const trimmedLeft = truncateToWidth(left, availableLeft);
    const pad = Math.max(1, width - visibleWidth(trimmedLeft) - rightW);
    return trimmedLeft + " ".repeat(pad) + right;
  }
  return truncateToWidth(`${left}  ${right}`, width);
}

function computeStats(ctx: ExtensionContext): {
  input: number;
  output: number;
  cost: number;
  contextTokens: number;
  contextWindow: number;
} {
  let input = 0;
  let output = 0;
  let cost = 0;
  let lastTurnTokens = 0;

  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type === "message" && entry.message.role === "assistant") {
      const m = entry.message as AssistantMessage;
      input += m.usage?.input ?? 0;
      output += m.usage?.output ?? 0;
      cost += m.usage?.cost?.total ?? 0;
      const total =
        (m.usage?.input ?? 0) +
        (m.usage?.output ?? 0) +
        (m.usage?.cacheRead ?? 0) +
        (m.usage?.cacheWrite ?? 0);
      if (total > 0) lastTurnTokens = total;
    }
  }

  const ctxUsage =
    typeof ctx.getContextUsage === "function"
      ? ctx.getContextUsage()
      : undefined;
  const contextTokens = ctxUsage?.tokens ?? lastTurnTokens;
  const contextWindow =
    ctxUsage?.contextWindow ?? ctx.model?.contextWindow ?? 0;

  return { input, output, cost, contextTokens, contextWindow };
}

export default function (pi: ExtensionAPI) {
  let enabled = true;

  function applyFooter(ctx: ExtensionContext): void {
    if (!ctx.hasUI) return;
    if (!enabled) {
      ctx.ui.setFooter(undefined);
      return;
    }

    ctx.ui.setFooter((tui, theme, footerData) => {
      const unsub = footerData.onBranchChange(() => tui.requestRender());

      return {
        dispose: unsub,
        invalidate() {},
        render(width: number): string[] {
          const stats = computeStats(ctx);
          const sep = theme.fg("dim", " · ");

          // Line 1: cwd + branch (hide detached HEAD from colocated jj) + extension statuses | model + thinking
          const left1Parts: string[] = [
            theme.fg("muted", shortenHome(ctx.cwd)),
          ];
          const branch = footerData.getGitBranch();
          if (branch && branch !== "detached") {
            left1Parts.push(theme.fg("accent", branch));
          }
          const statuses = footerData.getExtensionStatuses();
          for (const text of statuses.values()) {
            if (text) left1Parts.push(text);
          }

          const modelId = ctx.model?.id ?? "no-model";
          const thinking = pi.getThinkingLevel();
          const right1 =
            thinking && thinking !== "off"
              ? theme.fg("text", modelId) + sep + theme.fg("dim", thinking)
              : theme.fg("text", modelId);

          const line1 = alignLine(left1Parts.join(sep), right1, width);

          // Line 2: context progress bar + absolute tokens | session token totals + cost
          let left2: string;
          if (stats.contextWindow > 0) {
            const ratio = stats.contextTokens / stats.contextWindow;
            const barColor =
              ratio >= 0.85 ? "error" : ratio >= 0.6 ? "warning" : "success";
            const bar = theme.fg(barColor, renderBar(ratio));
            const tokens = theme.fg(
              "dim",
              `${formatTokens(stats.contextTokens)}/${formatTokens(stats.contextWindow)}`,
            );
            left2 = `${bar} ${tokens}`;
          } else {
            left2 = theme.fg("dim", `${formatTokens(stats.contextTokens)} tok`);
          }

          const right2Parts = [
            theme.fg(
              "dim",
              `↑${formatTokens(stats.input)} ↓${formatTokens(stats.output)}`,
            ),
          ];
          if (stats.cost > 0) {
            right2Parts.push(theme.fg("dim", `$${stats.cost.toFixed(2)}`));
          }

          const line2 = alignLine(left2, right2Parts.join(sep), width);
          return [line1, line2];
        },
      };
    });
  }

  pi.on("session_start", (_event, ctx) => {
    applyFooter(ctx);
  });

  pi.registerCommand("statusline", {
    description: "Toggle custom statusline footer",
    handler: async (_args, ctx) => {
      enabled = !enabled;
      applyFooter(ctx);
      if (ctx.hasUI) {
        ctx.ui.notify(
          enabled ? "statusline enabled" : "default footer restored",
          "info",
        );
      }
    },
  });
}
