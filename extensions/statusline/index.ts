// statusline extension — compact single-line footer with model, Nerd Font ctx ring, subscription rate limits, and project name
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

// Nerd Font md-circle_slice_1..8 (smooth 8-step radial progress ring)
const RING_STEPS = ["󰪞", "󰪟", "󰪠", "󰪡", "󰪢", "󰪣", "󰪤", "󰪥"];
const USAGE_TTL_MS = 5 * 60 * 1000;
const USAGE_TIMEOUT_MS = 5_000;

export interface RateLimitSummary {
  primaryPct?: number;
  secondaryPct?: number;
  fetchedAt: number;
}

interface AuthEntry {
  access?: string;
  accountId?: string;
}

export function formatThinking(level: string | undefined): string {
  if (!level || level === "off") return "";
  if (level === "minimal") return "min";
  if (level === "medium") return "med";
  return level;
}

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

export function formatProjectPath(cwd: string, home = homedir()): string {
  if (!cwd) return "";
  let cur = cwd;
  while (true) {
    if (existsSync(join(cur, ".git")) || existsSync(join(cur, ".jj"))) {
      return basename(cur);
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return shortenHome(cwd, home);
}

export function renderRing(ratio: number): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const idx = Math.min(
    RING_STEPS.length - 1,
    Math.floor(clamped * RING_STEPS.length),
  );
  return RING_STEPS[idx];
}

export function parseAnthropicUsage(data: unknown): RateLimitSummary | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as {
    five_hour?: { utilization?: unknown };
    seven_day?: { utilization?: unknown };
  };
  const primary =
    typeof obj.five_hour?.utilization === "number"
      ? Math.round(obj.five_hour.utilization)
      : undefined;
  const secondary =
    typeof obj.seven_day?.utilization === "number"
      ? Math.round(obj.seven_day.utilization)
      : undefined;
  if (primary === undefined && secondary === undefined) return null;
  return {
    primaryPct: primary,
    secondaryPct: secondary,
    fetchedAt: Date.now(),
  };
}

export function parseOpenAIUsage(data: unknown): RateLimitSummary | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as {
    rate_limit?: {
      primary_window?: { used_percent?: unknown };
      secondary_window?: { used_percent?: unknown };
    };
  };
  const primary =
    typeof obj.rate_limit?.primary_window?.used_percent === "number"
      ? Math.round(obj.rate_limit.primary_window.used_percent)
      : undefined;
  const secondary =
    typeof obj.rate_limit?.secondary_window?.used_percent === "number"
      ? Math.round(obj.rate_limit.secondary_window.used_percent)
      : undefined;
  if (primary === undefined && secondary === undefined) return null;
  return {
    primaryPct: primary,
    secondaryPct: secondary,
    fetchedAt: Date.now(),
  };
}

function readAuthEntry(provider: string): AuthEntry | null {
  const agentDir =
    process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
  const authPath = join(agentDir, "auth.json");
  if (!existsSync(authPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(authPath, "utf8")) as Record<
      string,
      AuthEntry
    >;
    return parsed[provider] ?? null;
  } catch {
    return null;
  }
}

async function fetchProviderUsage(
  provider: string,
  signal: AbortSignal,
): Promise<RateLimitSummary | null> {
  if (provider !== "anthropic" && provider !== "openai-codex") {
    return null;
  }

  const auth = readAuthEntry(provider);
  if (!auth?.access) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), USAGE_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    if (provider === "anthropic") {
      const res = await fetch("https://api.anthropic.com/api/oauth/usage", {
        headers: {
          Authorization: `Bearer ${auth.access}`,
          "anthropic-beta": "oauth-2025-04-20",
        },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      return parseAnthropicUsage(await res.json());
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${auth.access}`,
    };
    if (auth.accountId) {
      headers["ChatGPT-Account-Id"] = auth.accountId;
    }
    const res = await fetch("https://chatgpt.com/backend-api/wham/usage", {
      headers,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return parseOpenAIUsage(await res.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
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
  const usageCache = new Map<string, RateLimitSummary>();
  const inFlight = new Set<string>();
  let shutdownController = new AbortController();
  let triggerRender: (() => void) | null = null;

  function refreshUsage(provider: string | undefined, force = false): void {
    if (
      !provider ||
      (provider !== "anthropic" && provider !== "openai-codex")
    ) {
      return;
    }
    if (inFlight.has(provider)) return;
    const cached = usageCache.get(provider);
    if (!force && cached && Date.now() - cached.fetchedAt < USAGE_TTL_MS) {
      return;
    }

    inFlight.add(provider);
    void fetchProviderUsage(provider, shutdownController.signal)
      .then((summary) => {
        if (summary) {
          usageCache.set(provider, summary);
          triggerRender?.();
        }
      })
      .finally(() => {
        inFlight.delete(provider);
      });
  }

  function applyFooter(ctx: ExtensionContext): void {
    if (!ctx.hasUI) return;
    if (!enabled) {
      triggerRender = null;
      ctx.ui.setFooter(undefined);
      return;
    }

    ctx.ui.setFooter((tui, theme, footerData) => {
      triggerRender = () => tui.requestRender();
      const unsub = footerData.onBranchChange(() => tui.requestRender());

      return {
        dispose() {
          unsub();
          triggerRender = null;
        },
        invalidate() {},
        render(width: number): string[] {
          const { contextTokens, contextWindow } = computeContext(ctx);
          const sep = theme.fg("dim", " · ");

          // Left: model + thinking · ctx ring + tokens · subscription rate limits
          const leftParts: string[] = [];

          const modelId = ctx.model?.id ?? "no-model";
          const thinking = formatThinking(pi.getThinkingLevel());
          leftParts.push(
            thinking
              ? theme.fg("text", modelId) + sep + theme.fg("dim", thinking)
              : theme.fg("text", modelId),
          );

          if (contextWindow > 0) {
            const ratio = contextTokens / contextWindow;
            const ringColor =
              ratio >= 0.85 ? "error" : ratio >= 0.6 ? "warning" : "success";
            leftParts.push(
              `${theme.fg(ringColor, renderRing(ratio))} ${theme.fg("dim", `${formatTokens(contextTokens)}/${formatTokens(contextWindow)}`)}`,
            );
          } else if (contextTokens > 0) {
            leftParts.push(theme.fg("dim", formatTokens(contextTokens)));
          }

          const provider = ctx.model?.provider;
          const usage = provider ? usageCache.get(provider) : undefined;
          if (usage) {
            const parts: string[] = [];
            if (usage.primaryPct !== undefined) {
              parts.push(`5h ${usage.primaryPct}%`);
            }
            if (usage.secondaryPct !== undefined) {
              parts.push(`7d ${usage.secondaryPct}%`);
            }
            if (parts.length > 0) {
              const peak = Math.max(
                usage.primaryPct ?? 0,
                usage.secondaryPct ?? 0,
              );
              const usageColor =
                peak >= 85 ? "error" : peak >= 60 ? "warning" : "dim";
              leftParts.push(theme.fg(usageColor, parts.join(" ")));
            }
          }

          // Right: project name (or shortened cwd) + branch · inline extension statuses
          const rightParts: string[] = [];
          const project = formatProjectPath(ctx.cwd);
          const branch = footerData.getGitBranch();
          if (branch && branch !== "detached") {
            rightParts.push(
              `${theme.fg("muted", project)} ${theme.fg("accent", branch)}`,
            );
          } else {
            rightParts.push(theme.fg("muted", project));
          }

          for (const text of footerData.getExtensionStatuses().values()) {
            if (text) rightParts.push(text);
          }

          return [alignLine(leftParts.join(sep), rightParts.join(sep), width)];
        },
      };
    });
  }

  pi.on("session_start", (_event, ctx) => {
    shutdownController = new AbortController();
    applyFooter(ctx);
    if (ctx.hasUI) {
      refreshUsage(ctx.model?.provider);
    }
  });

  pi.on("model_select", (_event, ctx) => {
    if (ctx.hasUI) {
      refreshUsage(ctx.model?.provider);
    }
  });

  pi.on("turn_end", (_event, ctx) => {
    if (ctx.hasUI) {
      refreshUsage(ctx.model?.provider);
    }
  });

  pi.on("session_shutdown", () => {
    shutdownController.abort();
    triggerRender = null;
  });

  pi.registerCommand("statusline", {
    description: "Toggle custom statusline footer (/statusline [refresh])",
    handler: async (args, ctx) => {
      if (args.trim() === "refresh") {
        refreshUsage(ctx.model?.provider, true);
        if (ctx.hasUI) ctx.ui.notify("statusline usage refreshed", "info");
        return;
      }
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
