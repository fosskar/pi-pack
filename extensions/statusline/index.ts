// statusline extension — compact single-line footer with small context bar, absolute token count, and inline statuses
import { homedir } from "node:os";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

const BAR_WIDTH = 8;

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
  return "━".repeat(filled) + "─".repeat(width - filled);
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

function computeContext(ctx: ExtensionContext): {
  contextTokens: number;
  contextWindow: number;
} {
  let lastTurnTokens = 0;

  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type === "message" && entry.message.role === "assistant") {
      const m = entry.message as AssistantMessage;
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
  return {
    contextTokens: ctxUsage?.tokens ?? lastTurnTokens,
    contextWindow: ctxUsage?.contextWindow ?? ctx.model?.contextWindow ?? 0,
  };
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
          const { contextTokens, contextWindow } = computeContext(ctx);
          const sep = theme.fg("dim", " · ");

          // Left: cwd + branch (hide detached HEAD from colocated jj) + inline extension statuses
          const leftParts: string[] = [theme.fg("muted", shortenHome(ctx.cwd))];
          const branch = footerData.getGitBranch();
          if (branch && branch !== "detached") {
            leftParts.push(theme.fg("accent", branch));
          }
          for (const text of footerData.getExtensionStatuses().values()) {
            if (text) leftParts.push(text);
          }

          // Right: small context bar + absolute tokens + model + thinking level
          const rightParts: string[] = [];
          if (contextWindow > 0) {
            const ratio = contextTokens / contextWindow;
            const barColor =
              ratio >= 0.85 ? "error" : ratio >= 0.6 ? "warning" : "success";
            const clamped = Math.max(0, Math.min(1, ratio));
            const filled = Math.round(clamped * BAR_WIDTH);
            const bar =
              theme.fg(barColor, "━".repeat(filled)) +
              theme.fg("dim", "─".repeat(BAR_WIDTH - filled));
            rightParts.push(
              `${bar} ${theme.fg("dim", `${formatTokens(contextTokens)}/${formatTokens(contextWindow)}`)}`,
            );
          } else if (contextTokens > 0) {
            rightParts.push(theme.fg("dim", `${formatTokens(contextTokens)}`));
          }

          const modelId = ctx.model?.id ?? "no-model";
          const thinking = pi.getThinkingLevel();
          rightParts.push(
            thinking && thinking !== "off"
              ? theme.fg("text", modelId) + sep + theme.fg("dim", thinking)
              : theme.fg("text", modelId),
          );

          return [alignLine(leftParts.join(sep), rightParts.join(sep), width)];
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
