/**
 * sketch — quick sketch pad that opens in browser
 * /sketch → opens browser canvas → draw → send
 * image is injected into the next user message automatically
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import { exec } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";

const SKETCH_HTML = readFileSync(
  fileURLToPath(new URL("./sketch.html", import.meta.url)),
  "utf-8",
);
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const SERVER_TIMEOUT_MS = 10 * 60 * 1000;

function openBrowser(url: string): void {
  const platform = process.platform;
  let cmd: string;
  if (platform === "darwin") cmd = `open "${url}"`;
  else if (platform === "win32") cmd = `start "" "${url}"`;
  else
    cmd = `xdg-open "${url}" 2>/dev/null || sensible-browser "${url}" 2>/dev/null`;
  exec(cmd);
}

export interface SketchServer {
  readonly url: string;
  ready: Promise<void>;
  waitForResult: () => Promise<string | null>;
  close: () => void;
}

export function launchSketchServer(): SketchServer {
  let resolved = false;
  let resolveResult!: (value: string | null) => void;
  let resolveReady!: () => void;

  const resultPromise = new Promise<string | null>((r) => (resolveResult = r));
  const readyPromise = new Promise<void>((r) => (resolveReady = r));

  let url = "";
  let server: Server;

  const finish = (value: string | null) => {
    if (resolved) return;
    resolved = true;
    clearTimeout(timeout);
    server.close();
    resolveResult(value);
  };

  server = createServer((req, res) => {
    if (req.method === "GET" && (req.url === "/" || req.url === "/sketch")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(SKETCH_HTML);
      return;
    }

    if (req.method === "POST" && req.url === "/submit") {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let tooLarge = false;

      req.on("data", (chunk: Buffer | string) => {
        if (tooLarge) return;
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        totalBytes += buf.length;
        if (totalBytes > MAX_UPLOAD_BYTES) {
          tooLarge = true;
          res.writeHead(413);
          res.end("Payload too large");
          req.destroy();
          return;
        }
        chunks.push(buf);
      });

      req.on("end", () => {
        if (tooLarge) return;
        const body = Buffer.concat(chunks).toString("utf-8").trim();
        res.writeHead(200);
        res.end("OK");
        finish(body || null);
      });
      return;
    }

    if (req.method === "POST" && req.url === "/cancel") {
      res.writeHead(200);
      res.end("OK");
      finish(null);
      return;
    }

    res.writeHead(404);
    res.end();
  });

  server.on("error", () => {
    finish(null);
    resolveReady();
  });

  const timeout = setTimeout(() => {
    finish(null);
  }, SERVER_TIMEOUT_MS);
  timeout.unref?.();

  server.listen(0, "127.0.0.1", () => {
    const addr = server.address();
    if (addr && typeof addr === "object")
      url = `http://127.0.0.1:${addr.port}/sketch`;
    resolveReady();
  });

  return {
    get url() {
      return url;
    },
    ready: readyPromise,
    waitForResult: () => resultPromise,
    close: () => finish(null),
  };
}

export default function (
  pi: ExtensionAPI,
  options?: { openBrowser?: (url: string) => void },
) {
  const launchBrowser = options?.openBrowser ?? openBrowser;
  // pending sketch base64 to attach to the next user message
  let pendingSketch: string | null = null;
  let activeServer: SketchServer | null = null;

  // clear pending sketch and stop any active server on session shutdown/switch/reload
  pi.on("session_shutdown", async () => {
    pendingSketch = null;
    activeServer?.close();
    activeServer = null;
  });

  // attach the sketch image to the next non-extension user message
  pi.on("input", async (event, _ctx) => {
    if (!pendingSketch || event.source === "extension") {
      return { action: "continue" as const };
    }

    const imageData = pendingSketch;
    pendingSketch = null;

    return {
      action: "transform" as const,
      text: event.text || "Here's my sketch:",
      images: [
        {
          type: "image" as const,
          mimeType: "image/png",
          data: imageData,
        },
        ...(event.images ?? []),
      ],
    };
  });

  pi.registerCommand("sketch", {
    description: "open a sketch pad in browser to draw something for models",

    handler: async (_args, ctx) => {
      if (ctx.mode !== "tui") {
        if (ctx.hasUI) {
          ctx.ui.notify("sketch requires interactive mode", "error");
        }
        return;
      }

      activeServer?.close();
      const server = launchSketchServer();
      activeServer = server;

      let imageBase64: string | null | undefined;
      try {
        await server.ready;
        if (!server.url) {
          ctx.ui.notify("failed to start sketch server", "error");
          return;
        }
        launchBrowser(server.url);

        imageBase64 = await ctx.ui.custom<string | null>(
          (_tui, theme, keybindings, done) => {
            let finished = false;
            const finish = (result: string | null) => {
              if (finished) return;
              finished = true;
              done(result);
            };
            server.waitForResult().then(finish);
            return {
              render(_width: number): string[] {
                return [
                  theme.fg("success", "sketch opened in browser"),
                  theme.fg("muted", server.url),
                  "",
                  theme.fg("dim", "press Escape or Ctrl+C to cancel"),
                ];
              },
              invalidate() {},
              handleInput(data: string) {
                if (
                  keybindings?.matches(data, "tui.select.cancel") ||
                  matchesKey(data, "escape") ||
                  matchesKey(data, "ctrl+c")
                ) {
                  server.close();
                  finish(null);
                }
              },
            };
          },
        );
      } finally {
        server.close();
        if (activeServer === server) {
          activeServer = null;
        }
      }

      if (imageBase64) {
        pendingSketch = imageBase64;
        ctx.ui.notify(
          "sketch ready — type your prompt and it'll be attached",
          "info",
        );
        ctx.ui.setEditorText("describe what's in this sketch:");
      } else {
        ctx.ui.notify("sketch cancelled", "info");
      }
    },
  });
}
