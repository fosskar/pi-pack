// fetch extension — local web/PDF extractor (curl_cffi + trafilatura + pymupdf) with raw HTTP fallback
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BODY_BYTES = 20 * 1024 * 1024;
const DEFAULT_MAX_TEXT_CHARS = 100_000;
const MIN_ARTICLE_CHARS = 200;

const BROWSER_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";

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

interface ExtractPayload {
  url: string;
  status?: number;
  contentType?: string;
  title?: string;
  content?: string;
  error?: string;
  kind?: string;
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
  if (readability) {
    const mainMatch =
      html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ??
      html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
    if (mainMatch && mainMatch[1]) {
      const candidate = stripHtml(mainMatch[1], true);
      if (candidate.length >= MIN_ARTICLE_CHARS) {
        return candidate;
      }
    }
  }
  return stripHtml(html, readability);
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

function truncateText(text: string): { text: string; truncated: boolean } {
  if (text.length <= DEFAULT_MAX_TEXT_CHARS) {
    return { text, truncated: false };
  }
  return {
    text:
      text.slice(0, DEFAULT_MAX_TEXT_CHARS) +
      `\n\n[... truncated at ${DEFAULT_MAX_TEXT_CHARS} chars of ${text.length}]`,
    truncated: true,
  };
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === lower);
}

function shouldUseExtractor(params: FetchParams): boolean {
  if ((params.method ?? "GET") !== "GET") return false;
  if (params.outputPath) return false;
  if (params.headers && Object.keys(params.headers).length > 0) return false;
  if (params.textOnly === false) return false;
  if (params.readability === false) return false;
  return true;
}

async function runExtractor(
  url: string,
  timeoutMs: number,
  maxBodyBytes: number,
  signal?: AbortSignal,
): Promise<ExtractPayload | null> {
  const args = [
    url,
    "--format",
    "markdown",
    "--timeout",
    String(Math.max(1, Math.ceil(timeoutMs / 1000))),
    "--max-bytes",
    String(maxBodyBytes),
  ];

  return new Promise((resolveRun, rejectRun) => {
    const child = execFile(
      "pi-fetch-extract",
      args,
      {
        timeout: timeoutMs + 5_000,
        maxBuffer: 25 * 1024 * 1024,
      },
      (err, stdout) => {
        if (err) {
          const code = (err as NodeJS.ErrnoException).code;
          if (code === "ENOENT") {
            resolveRun(null);
            return;
          }
          if (signal?.aborted) {
            rejectRun(new Error("fetch aborted"));
            return;
          }
          // Fall back if stdout isn't valid extractor JSON.
          const trimmed = stdout.trim();
          if (trimmed) {
            try {
              resolveRun(JSON.parse(trimmed) as ExtractPayload);
              return;
            } catch {
              // fall through
            }
          }
          rejectRun(new Error(`pi-fetch-extract failed: ${err.message}`));
          return;
        }

        try {
          resolveRun(JSON.parse(stdout.trim()) as ExtractPayload);
        } catch (parseErr) {
          rejectRun(
            new Error(
              `pi-fetch-extract returned invalid JSON: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`,
            ),
          );
        }
      },
    );

    const onAbort = () => child.kill("SIGTERM");
    signal?.addEventListener("abort", onAbort, { once: true });
    child.once("exit", () => signal?.removeEventListener("abort", onAbort));
  });
}

async function fetchNative(
  params: FetchParams,
  timeoutMs: number,
  maxBodyBytes: number,
  signal?: AbortSignal,
): Promise<{
  status: number;
  statusText: string;
  contentType: string;
  body: Buffer;
}> {
  const method = params.method ?? "GET";
  const headers: Record<string, string> = { ...(params.headers ?? {}) };
  if (!hasHeader(headers, "user-agent")) {
    headers["User-Agent"] = BROWSER_UA;
  }
  if (method === "GET" && !params.outputPath && !hasHeader(headers, "accept")) {
    headers["Accept"] = "text/markdown, text/html;q=0.9, */*;q=0.8";
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const response = await fetch(params.url, {
      method,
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
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "fetch",
    label: "Fetch",
    description:
      "Fetch web pages, PDFs, or APIs over HTTP. Readable GET requests use curl_cffi (Chrome TLS), " +
      "Accept: text/markdown, trafilatura (HTML->Markdown), and pymupdf (PDF->text). " +
      "Custom methods, headers, raw HTML (textOnly=false), and binary downloads (outputPath) use native HTTP.",
    promptSnippet:
      "Fetch web pages, PDFs, or APIs over HTTP (Chrome TLS, Markdown/PDF extraction, or raw/binary HTTP)",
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
          description: "Maximum response size in bytes (default 20MB)",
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
            "Extract main article/content region as Markdown (default: true for GET)",
        }),
      ),
    }),
    async execute(_toolCallId, rawParams, signal, _onUpdate, ctx) {
      const params = rawParams as FetchParams;
      const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const maxBodyBytes = params.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

      if (shouldUseExtractor(params)) {
        const extracted = await runExtractor(
          params.url,
          timeoutMs,
          maxBodyBytes,
          signal,
        );
        if (extracted !== null) {
          if (extracted.error) {
            throw new Error(
              `${extracted.error} (${extracted.url || params.url})`,
            );
          }

          const titlePrefix = extracted.title ? `# ${extracted.title}\n\n` : "";
          const { text, truncated } = truncateText(
            `${titlePrefix}${extracted.content ?? ""}`,
          );
          const headerLine = `HTTP ${extracted.status ?? 200} (${extracted.contentType || "unknown"}, via pi-fetch-extract)`;
          return {
            content: [{ type: "text", text: `${headerLine}\n\n${text}` }],
            details: {
              url: extracted.url || params.url,
              status: extracted.status ?? 200,
              contentType: extracted.contentType ?? "",
              title: extracted.title ?? "",
              via: "pi-fetch-extract",
              truncated,
            },
          };
        }
      }

      const result = await fetchNative(params, timeoutMs, maxBodyBytes, signal);

      if (params.outputPath) {
        const target = resolve(ctx.cwd, params.outputPath);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, result.body);
        return {
          content: [
            {
              type: "text",
              text: `HTTP ${result.status} ${result.statusText} (via fetch) — saved ${result.body.byteLength} bytes to ${target}`,
            },
          ],
          details: {
            url: params.url,
            status: result.status,
            bytes: result.body.byteLength,
            outputPath: target,
            via: "fetch",
          },
        };
      }

      let rawText = result.body.toString("utf8");
      const isHtml = result.contentType.toLowerCase().includes("text/html");
      const shouldStrip = params.textOnly ?? isHtml;

      if (shouldStrip) {
        rawText = htmlToText(rawText, params.readability ?? isHtml);
      }

      const { text, truncated } = truncateText(rawText);
      const headerLine = `HTTP ${result.status} ${result.statusText} (${result.contentType || "unknown"}, via fetch)`;
      return {
        content: [{ type: "text", text: `${headerLine}\n\n${text}` }],
        details: {
          url: params.url,
          status: result.status,
          contentType: result.contentType,
          via: "fetch",
          truncated,
        },
      };
    },
  });
}
