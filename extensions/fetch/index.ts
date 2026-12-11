// fetch extension — HTTP client with markdown/readability extraction and curl-impersonate fallback
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BODY_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_TEXT_CHARS = 100_000;
const MIN_ARTICLE_CHARS = 200;

const BROWSER_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";

const IMPERSONATE_BINS = [
  "curl_chrome146",
  "curl_chrome142",
  "curl_chrome136",
  "curl_chrome131",
  "curl_chrome116",
  "curl-impersonate",
];

interface FetchParams {
  url: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBodyBytes?: number;
  outputPath?: string;
  textOnly?: boolean;
  readability?: boolean;
}

interface HttpResult {
  status: number;
  statusText: string;
  contentType: string;
  body: Buffer;
  via: "fetch" | "curl-impersonate";
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    );
}

export function htmlToText(html: string, readability: boolean): string {
  let source = html;

  if (readability) {
    const mainMatch =
      source.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ??
      source.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
    if (mainMatch && mainMatch[1]) {
      const candidate = stripHtml(mainMatch[1], true);
      if (candidate.length >= MIN_ARTICLE_CHARS) {
        return candidate;
      }
    }
  }

  return stripHtml(source, readability);
}

function stripHtml(html: string, dropChrome: boolean): string {
  let out = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<(script|style|noscript|svg|template|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi,
      "",
    );

  if (dropChrome) {
    out = out.replace(/<(nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  }

  out = out
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, "\n```\n$1\n```\n")
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level, inner) => {
      const hashes = "#".repeat(Number(level));
      return `\n\n${hashes} ${inner.replace(/<[^>]+>/g, "").trim()}\n\n`;
    })
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|tr|blockquote|ul|ol|dl|dt|dd)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "");

  return decodeEntities(out)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function shouldTryImpersonate(status: number, contentType: string): boolean {
  if (status === 403 || status === 503) return true;
  if (status === 429 && contentType.includes("text/html")) return true;
  return false;
}

function parseHeadersBlock(raw: string): {
  status: number;
  statusText: string;
  contentType: string;
} {
  // Redirects emit multiple HTTP header blocks; use the final block.
  const blocks = raw
    .trim()
    .split(/\r?\n\r?\n/)
    .filter((b) => /^HTTP\//i.test(b));
  const last = blocks[blocks.length - 1] ?? "";
  const lines = last.split(/\r?\n/);
  const statusLine = lines[0] ?? "";
  const m = statusLine.match(/^HTTP\/[\d.]+\s+(\d+)\s*(.*)$/i);
  const status = m ? Number.parseInt(m[1], 10) : 0;
  const statusText = m ? m[2].trim() : "";

  let contentType = "";
  for (const line of lines.slice(1)) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    if (key === "content-type") {
      contentType = line.slice(idx + 1).trim();
    }
  }
  return { status, statusText, contentType };
}

async function fetchViaImpersonate(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  maxBodyBytes: number,
  signal?: AbortSignal,
): Promise<HttpResult | null> {
  const dir = await mkdtemp(join(tmpdir(), "pi-fetch-"));
  const headerPath = join(dir, "headers.txt");
  const bodyPath = join(dir, "body.bin");

  const args = [
    "-sS",
    "-L",
    "--max-time",
    String(Math.max(1, Math.ceil(timeoutMs / 1000))),
    "--max-filesize",
    String(maxBodyBytes),
    "-D",
    headerPath,
    "-o",
    bodyPath,
  ];
  for (const [k, v] of Object.entries(headers)) {
    args.push("-H", `${k}: ${v}`);
  }
  args.push(url);

  try {
    for (const bin of IMPERSONATE_BINS) {
      const ok = await new Promise<"ok" | "enoent" | "fail">((resolveRun) => {
        const child = execFile(
          bin,
          args,
          { timeout: timeoutMs + 2000 },
          (err) => {
            if (!err) {
              resolveRun("ok");
              return;
            }
            const code = (err as NodeJS.ErrnoException).code;
            resolveRun(code === "ENOENT" ? "enoent" : "fail");
          },
        );
        const onAbort = () => child.kill("SIGTERM");
        signal?.addEventListener("abort", onAbort, { once: true });
        child.once("exit", () => signal?.removeEventListener("abort", onAbort));
      });

      if (ok === "enoent") continue;
      if (ok === "fail") return null;

      const [rawHeaders, body] = await Promise.all([
        readFile(headerPath, "utf8"),
        readFile(bodyPath),
      ]);
      const parsed = parseHeadersBlock(rawHeaders);
      return {
        status: parsed.status,
        statusText: parsed.statusText,
        contentType: parsed.contentType,
        body,
        via: "curl-impersonate",
      };
    }
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function fetchNative(
  params: FetchParams,
  headers: Record<string, string>,
  timeoutMs: number,
  maxBodyBytes: number,
  signal?: AbortSignal,
): Promise<HttpResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const response = await fetch(params.url, {
      method: params.method ?? "GET",
      headers,
      body: params.body,
      redirect: "follow",
      signal: controller.signal,
    });

    const contentType = response.headers.get("content-type") ?? "";
    const chunks: Uint8Array[] = [];
    let total = 0;

    if (response.body) {
      const reader = response.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          total += value.byteLength;
          if (total > maxBodyBytes) {
            chunks.push(
              value.subarray(0, value.byteLength - (total - maxBodyBytes)),
            );
            await reader.cancel();
            break;
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
    }

    return {
      status: response.status,
      statusText: response.statusText,
      contentType,
      body: Buffer.concat(chunks),
      via: "fetch",
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === lower);
}

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "fetch",
    label: "Fetch",
    description:
      "Make an HTTP request to a URL. Prefers Markdown when served, strips HTML boilerplate by default, " +
      "falls back to curl-impersonate on 403/503 bot blocks, and supports saving binary responses to disk.",
    promptSnippet:
      "Fetch web pages, docs, or APIs over HTTP (prefers Markdown, strips HTML, retries bot blocks)",
    parameters: Type.Object({
      url: Type.String({ description: "The URL to fetch" }),
      method: Type.Optional(
        Type.Union([
          Type.Literal("GET"),
          Type.Literal("POST"),
          Type.Literal("PUT"),
          Type.Literal("PATCH"),
          Type.Literal("DELETE"),
          Type.Literal("HEAD"),
        ]),
      ),
      headers: Type.Optional(
        Type.Record(Type.String(), Type.String(), {
          description: "Optional request headers",
        }),
      ),
      body: Type.Optional(
        Type.String({ description: "Request body for POST/PUT/PATCH" }),
      ),
      timeoutMs: Type.Optional(
        Type.Number({ description: "Timeout in milliseconds (default 30000)" }),
      ),
      maxBodyBytes: Type.Optional(
        Type.Number({
          description: "Maximum response size in bytes (default 5MB)",
        }),
      ),
      outputPath: Type.Optional(
        Type.String({
          description:
            "Save raw response body to this path instead of returning text",
        }),
      ),
      textOnly: Type.Optional(
        Type.Boolean({
          description:
            "Strip HTML tags to plain text (default: auto for text/html; false returns raw)",
        }),
      ),
      readability: Type.Optional(
        Type.Boolean({
          description:
            "Extract main article/content region and drop nav/header/footer (default: true for HTML)",
        }),
      ),
    }),
    async execute(_toolCallId, rawParams, signal, _onUpdate, ctx) {
      const params = rawParams as FetchParams;
      const method = params.method ?? "GET";
      const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const maxBodyBytes = params.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

      const headers: Record<string, string> = { ...(params.headers ?? {}) };
      if (!hasHeader(headers, "user-agent")) {
        headers["User-Agent"] = BROWSER_UA;
      }
      if (
        method === "GET" &&
        !params.outputPath &&
        !hasHeader(headers, "accept")
      ) {
        headers["Accept"] = "text/markdown, text/html;q=0.9, */*;q=0.8";
      }

      let result = await fetchNative(
        params,
        headers,
        timeoutMs,
        maxBodyBytes,
        signal,
      );

      if (
        method === "GET" &&
        !params.outputPath &&
        shouldTryImpersonate(result.status, result.contentType)
      ) {
        const retried = await fetchViaImpersonate(
          params.url,
          headers,
          timeoutMs,
          maxBodyBytes,
          signal,
        );
        if (retried && retried.status > 0 && retried.status < result.status) {
          result = retried;
        }
      }

      if (params.outputPath) {
        const target = resolve(ctx.cwd, params.outputPath);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, result.body);
        return {
          content: [
            {
              type: "text",
              text: `HTTP ${result.status} ${result.statusText} (${result.via}) — saved ${result.body.byteLength} bytes to ${target}`,
            },
          ],
          details: {
            url: params.url,
            status: result.status,
            bytes: result.body.byteLength,
            outputPath: target,
            via: result.via,
          },
        };
      }

      let text = result.body.toString("utf8");
      const isHtml = result.contentType.toLowerCase().includes("text/html");
      const shouldStrip = params.textOnly ?? isHtml;

      if (shouldStrip) {
        const useReadability = params.readability ?? isHtml;
        text = htmlToText(text, useReadability);
      }

      let truncated = false;
      if (text.length > DEFAULT_MAX_TEXT_CHARS) {
        text =
          text.slice(0, DEFAULT_MAX_TEXT_CHARS) +
          `\n\n[... truncated at ${DEFAULT_MAX_TEXT_CHARS} chars of ${text.length}]`;
        truncated = true;
      }

      const headerLine = `HTTP ${result.status} ${result.statusText} (${result.contentType || "unknown"}, via ${result.via})`;
      return {
        content: [
          {
            type: "text",
            text: `${headerLine}\n\n${text}`,
          },
        ],
        details: {
          url: params.url,
          status: result.status,
          contentType: result.contentType,
          via: result.via,
          truncated,
        },
      };
    },
  });
}
