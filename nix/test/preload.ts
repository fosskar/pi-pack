import { mock } from "bun:test";

const schema = new Proxy(() => ({}), {
  apply: () => ({}),
  get: () => schema,
});

class Component {
  constructor(..._args: unknown[]) {}
}

mock.module("typebox", () => ({ Type: schema }));
mock.module("@earendil-works/pi-ai", () => ({
  StringEnum: () => ({}),
  uuidv7: () => "00000000-0000-7000-8000-000000000000",
}));
mock.module("@earendil-works/pi-coding-agent", () => ({
  BorderedLoader: Component,
  convertToLlm: (messages: unknown) => messages,
  copyToClipboard: async () => {},
  DEFAULT_MAX_BYTES: 50 * 1024,
  DEFAULT_MAX_LINES: 2000,
  truncateHead: (
    content: string,
    options?: { maxLines?: number; maxBytes?: number },
  ) => {
    const maxLines = options?.maxLines ?? 2000;
    const maxBytes = options?.maxBytes ?? 50 * 1024;
    const lines = content.split("\n");
    const totalLines = lines.length;
    const totalBytes = Buffer.byteLength(content, "utf8");
    const kept: string[] = [];
    let outputBytes = 0;
    let truncated = false;

    for (const line of lines) {
      if (kept.length >= maxLines) {
        truncated = true;
        break;
      }
      const sep = kept.length > 0 ? 1 : 0;
      const nextBytes = outputBytes + sep + Buffer.byteLength(line, "utf8");
      if (nextBytes > maxBytes) {
        truncated = true;
        break;
      }
      kept.push(line);
      outputBytes = nextBytes;
    }

    return {
      content: kept.join("\n"),
      truncated,
      outputLines: kept.length,
      totalLines,
      outputBytes,
      totalBytes,
    };
  },
}));
mock.module("@earendil-works/pi-tui", () => ({
  Text: Component,
  matchesKey: (data: string, key: string) =>
    (key === "escape" && data === "\x1b") ||
    (key === "ctrl+c" && data === "\x03") ||
    ((key === "enter" || key === "return") &&
      (data === "\r" || data === "\n")) ||
    (key === "tab" && data === "\t"),
  truncateToWidth: (text: string, width: number) => {
    const plain = text.replace(/\x1b\[[0-9;]*m/g, "");
    return width <= 0
      ? ""
      : plain.length > width
        ? plain.slice(0, width)
        : text;
  },
  visibleWidth: (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "").length,
}));
