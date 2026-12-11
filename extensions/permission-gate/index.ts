// permission-gate extension — rtk-aware bash command blocklist and confirmation guard
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
  ToolCallEvent,
} from "@earendil-works/pi-coding-agent";

export interface GateRule {
  pattern: string;
  label?: string;
  action: "block" | "prompt";
  reason?: string;
}

interface CompiledRule extends GateRule {
  regex: RegExp;
}

interface LoadedConfig {
  path: string | null;
  rules: CompiledRule[];
  error?: string;
}

function candidateConfigPaths(): string[] {
  const paths: string[] = [];
  if (process.env.PI_PERMISSION_GATE_CONFIG) {
    paths.push(process.env.PI_PERMISSION_GATE_CONFIG);
  }
  const xdg = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  paths.push(join(xdg, "pi", "permission-gate.json"));
  paths.push(join(xdg, "pi-agent-extensions", "permission-gate", "rules.json"));
  return paths;
}

export function loadRules(explicitPath?: string): LoadedConfig {
  const candidates = explicitPath ? [explicitPath] : candidateConfigPaths();
  const found = candidates.find((p) => existsSync(p));
  if (!found) {
    return { path: null, rules: [] };
  }

  try {
    const raw = JSON.parse(readFileSync(found, "utf8")) as {
      rules?: GateRule[];
      extraRules?: GateRule[];
    };
    const combined = [...(raw.rules ?? []), ...(raw.extraRules ?? [])];
    const compiled: CompiledRule[] = [];
    for (const rule of combined) {
      if (
        !rule ||
        typeof rule.pattern !== "string" ||
        (rule.action !== "block" && rule.action !== "prompt")
      ) {
        continue;
      }
      compiled.push({
        ...rule,
        regex: new RegExp(rule.pattern, "i"),
      });
    }
    return { path: found, rules: compiled };
  } catch (err) {
    return {
      path: found,
      rules: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Normalize a shell command so rtk rewrites (`rtk ...`, `rtk proxy ...`) and
 * leading env assignments do not hide guarded commands.
 */
export function normalizeCommandVariants(command: string): string[] {
  const trimmed = command.trim();
  if (!trimmed) return [];

  const variants = new Set<string>([trimmed]);
  const segments = trimmed
    .split(/\s*(?:&&|\|\||;|\|)\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const seg of [trimmed, ...segments]) {
    let stripped = seg;
    // Strip leading VAR=value assignments.
    while (/^[A-Za-z_][A-Za-z0-9_]*=\S+\s+/.test(stripped)) {
      stripped = stripped.replace(/^[A-Za-z_][A-Za-z0-9_]*=\S+\s+/, "");
    }
    variants.add(stripped);

    // Strip rtk / rtk proxy wrapper prefixes (including optional flags like -q).
    const rtkMatch = stripped.match(
      /^rtk\s+(?:proxy\s+)?(?:-[a-zA-Z]+\s+)*(.+)$/,
    );
    if (rtkMatch && rtkMatch[1]) {
      variants.add(rtkMatch[1].trim());
    }
  }

  return [...variants];
}

export function matchRule(
  command: string,
  rules: CompiledRule[],
): CompiledRule | null {
  const variants = normalizeCommandVariants(command);
  for (const rule of rules) {
    if (variants.some((v) => rule.regex.test(v))) {
      return rule;
    }
  }
  return null;
}

type GateMode = "normal" | "block-only" | "off";

export default function (pi: ExtensionAPI) {
  let loaded: LoadedConfig = loadRules();
  let mode: GateMode = "normal";

  function updateStatus(ctx: ExtensionContext): void {
    if (!ctx.hasUI) return;
    if (loaded.error) {
      ctx.ui.setStatus("permission-gate", ctx.ui.theme.fg("error", "󰒄"));
    } else if (mode === "off") {
      ctx.ui.setStatus("permission-gate", ctx.ui.theme.fg("dim", "󰒄"));
    } else if (loaded.rules.length > 0) {
      const color = mode === "block-only" ? "warning" : "success";
      ctx.ui.setStatus("permission-gate", ctx.ui.theme.fg(color, "󰒃"));
    } else {
      ctx.ui.setStatus("permission-gate", undefined);
    }
  }

  pi.on("session_start", (_event, ctx) => {
    loaded = loadRules();
    updateStatus(ctx);
    if (loaded.error && ctx.hasUI) {
      ctx.ui.notify(
        `permission-gate: failed to load ${loaded.path}: ${loaded.error}`,
        "warning",
      );
    }
  });

  pi.on("tool_call", async (event: ToolCallEvent, ctx: ExtensionContext) => {
    if (mode === "off") return undefined;
    if (event.toolName !== "bash") return undefined;
    const command = (event.input as { command?: unknown } | undefined)?.command;
    if (typeof command !== "string" || loaded.rules.length === 0) {
      return undefined;
    }

    const matched = matchRule(command, loaded.rules);
    if (!matched) return undefined;

    const label = matched.label ?? matched.pattern;

    if (matched.action === "block") {
      return {
        block: true,
        reason:
          matched.reason ??
          `Blocked by permission-gate rule "${label}": ${command}`,
      };
    }

    if (mode === "block-only") {
      return undefined;
    }

    if (!ctx.hasUI) {
      return {
        block: true,
        reason: `permission-gate requires confirmation for "${label}" (non-interactive session)`,
      };
    }

    const ok = await ctx.ui.confirm(
      `permission-gate: ${label}`,
      `Allow bash command?\n\n${command}`,
    );
    if (!ok) {
      return {
        block: true,
        reason: matched.reason ?? `Denied by user (rule "${label}")`,
      };
    }
    return undefined;
  });

  pi.registerCommand("gate", {
    description:
      "Toggle permission-gate mode (/gate [normal|block-only|off|reload|status])",
    handler: async (args, ctx) => {
      const sub = args.trim().toLowerCase();
      if (sub === "" || sub === "toggle") {
        mode = mode === "normal" ? "block-only" : "normal";
      } else if (sub === "normal" || sub === "block-only" || sub === "off") {
        mode = sub;
      } else if (sub === "reload") {
        loaded = loadRules();
      } else if (sub !== "status") {
        if (ctx.hasUI) {
          ctx.ui.notify(
            "usage: /gate [normal|block-only|off|reload|status]",
            "warning",
          );
        }
        return;
      }

      updateStatus(ctx);
      if (!ctx.hasUI) return;
      if (loaded.error) {
        ctx.ui.notify(
          `permission-gate (${mode}) error (${loaded.path}): ${loaded.error}`,
          "error",
        );
      } else if (!loaded.path) {
        ctx.ui.notify(
          `permission-gate (${mode}): no config file found`,
          "info",
        );
      } else {
        ctx.ui.notify(
          `permission-gate (${mode}): ${loaded.rules.length} rule(s) from ${loaded.path}`,
          "info",
        );
      }
    },
  });
}
