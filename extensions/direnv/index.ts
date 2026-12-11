// direnv extension — loads direnv environment on session start and watches tracked files
import { execFile } from "node:child_process";
import { type FSWatcher, watch } from "node:fs";
import { join } from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

const RELOAD_DEBOUNCE_MS = 300;
const EXPORT_TIMEOUT_MS = 120_000;

type DirenvStatus = "on" | "blocked" | "error" | "off";

function runDirenv(
  args: string[],
  cwd: string,
): Promise<{ stdout: string; stderr: string; code: number | string | null }> {
  return new Promise((resolve) => {
    execFile(
      "direnv",
      args,
      { cwd, env: process.env, timeout: EXPORT_TIMEOUT_MS },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ stdout, stderr, code: 0 });
          return;
        }
        const e = err as NodeJS.ErrnoException & { code?: number | string };
        resolve({ stdout, stderr, code: e.code ?? 1 });
      },
    );
  });
}

export function applyDirenvEnv(
  env: Record<string, string | null>,
  target: NodeJS.ProcessEnv = process.env,
): number {
  let count = 0;
  for (const [key, value] of Object.entries(env)) {
    if (value === null) {
      delete target[key];
    } else {
      target[key] = value;
    }
    count++;
  }
  return count;
}

export default function (pi: ExtensionAPI) {
  let watchers: FSWatcher[] = [];
  let reloadTimer: ReturnType<typeof setTimeout> | null = null;
  let latestCtx: ExtensionContext | null = null;
  // Single-flight lock: a cold nix-direnv eval can take minutes, so coalesce concurrent triggers.
  let exportRunning = false;
  let exportPending = false;

  function setStatus(ctx: ExtensionContext, status: DirenvStatus): void {
    if (!ctx.hasUI) return;
    if (status === "off") {
      ctx.ui.setStatus("direnv", undefined);
      return;
    }
    const theme = ctx.ui.theme;
    const text =
      status === "on"
        ? theme.fg("success", "direnv")
        : status === "blocked"
          ? theme.fg("warning", "direnv:blocked")
          : theme.fg("error", "direnv:err");
    ctx.ui.setStatus("direnv", text);
  }

  function stopWatchers(): void {
    for (const watcher of watchers) {
      try {
        watcher.close();
      } catch {
        // watcher already closed
      }
    }
    watchers = [];
  }

  function scheduleReload(): void {
    if (reloadTimer) clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      reloadTimer = null;
      if (latestCtx) {
        void loadDirenv(latestCtx.cwd, latestCtx);
      }
    }, RELOAD_DEBOUNCE_MS);
  }

  function armWatcher(filePath: string): void {
    try {
      const watcher = watch(filePath, () => scheduleReload());
      watcher.on("error", () => {
        try {
          watcher.close();
        } catch {
          // ignore close errors
        }
        scheduleReload();
      });
      watchers.push(watcher);
    } catch {
      // watched path may not exist yet
    }
  }

  async function refreshWatchers(cwd: string): Promise<void> {
    const dump = process.env.DIRENV_WATCHES;
    let paths = [join(cwd, ".envrc")];

    if (dump) {
      const res = await runDirenv(["show_dump", dump], cwd);
      if (res.code === 0) {
        try {
          const entries = JSON.parse(res.stdout) as { path?: string }[];
          const parsed = entries
            .map((e) => e.path)
            .filter((p): p is string => typeof p === "string" && p.length > 0);
          if (parsed.length > 0) paths = parsed;
        } catch {
          // fall back to .envrc
        }
      }
    }

    stopWatchers();
    for (const p of paths) {
      armWatcher(p);
    }
  }

  async function loadDirenv(cwd: string, ctx: ExtensionContext): Promise<void> {
    if (exportRunning) {
      exportPending = true;
      return;
    }
    exportRunning = true;

    try {
      const res = await runDirenv(["export", "json"], cwd);
      if (res.code === "ENOENT") {
        setStatus(ctx, "off");
        return;
      }

      if (res.stderr.includes("is blocked")) {
        setStatus(ctx, "blocked");
        await refreshWatchers(cwd);
        return;
      }

      if (res.code !== 0) {
        setStatus(ctx, "error");
        return;
      }

      const trimmed = res.stdout.trim();
      if (trimmed) {
        const parsed = JSON.parse(trimmed) as Record<string, string | null>;
        applyDirenvEnv(parsed);
      }

      setStatus(ctx, process.env.DIRENV_DIR ? "on" : "off");
      await refreshWatchers(cwd);
    } catch {
      setStatus(ctx, "error");
    } finally {
      exportRunning = false;
      if (exportPending && latestCtx) {
        exportPending = false;
        void loadDirenv(latestCtx.cwd, latestCtx);
      }
    }
  }

  pi.on("session_start", (_event, ctx) => {
    latestCtx = ctx;
    void loadDirenv(ctx.cwd, ctx);
  });

  pi.on("session_shutdown", () => {
    stopWatchers();
    if (reloadTimer) {
      clearTimeout(reloadTimer);
      reloadTimer = null;
    }
    exportPending = false;
    latestCtx = null;
  });

  pi.registerCommand("direnv", {
    description: "Reload direnv environment variables",
    handler: async (_args, ctx) => {
      latestCtx = ctx;
      await loadDirenv(ctx.cwd, ctx);
      if (ctx.hasUI) {
        ctx.ui.notify("direnv reloaded", "info");
      }
    },
  });
}
