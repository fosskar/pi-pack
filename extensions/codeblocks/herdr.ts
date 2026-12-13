import { connect } from "node:net";
import { basename } from "node:path";

export interface HerdrTerminal {
  address: string;
  argv: string[];
  cols: number;
  rows: number;
  cwd: string;
  state: string;
  name?: string | null;
  status?: { app?: string; state?: string } | null;
  foreground?: { name?: string; cwd?: string; argv?: string[] } | null;
  labels?: Record<string, string>;
}

const KNOWN_SHELLS = new Set([
  "bash",
  "dash",
  "fish",
  "ksh",
  "nu",
  "pwsh",
  "sh",
  "zsh",
]);

export function getHerdrSocketPath(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  return env.HC_TERMINAL_SOCKET || env.HC_SOCKET || undefined;
}

export function sanitizeBracketedPaste(text: string): string {
  // Strip ESC/CSI and control bytes that could break out of \x1b[200~...\x1b[201~ and submit a command.
  const normalized = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  let clean = "";
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    if (
      code === 0x09 ||
      code === 0x0a ||
      (code >= 0x20 && code !== 0x7f && (code < 0x80 || code > 0x9f))
    ) {
      clean += normalized[i];
    }
  }
  return clean;
}

export function terminalProgramName(term: HerdrTerminal): string {
  if (term.foreground?.name) return term.foreground.name;
  const arg0 = term.foreground?.argv?.[0] ?? term.argv?.[0] ?? "";
  return arg0 ? basename(arg0).replace(/^-/, "") : "shell";
}

export function formatHerdrTerminalChoice(term: HerdrTerminal): string {
  const prog = terminalProgramName(term);
  const where = term.labels?.where || term.foreground?.cwd || term.cwd;
  const label = term.name ? `${term.address} (${term.name})` : term.address;
  return where ? `${label} · ${prog} · ${where}` : `${label} · ${prog}`;
}

export function pickHerdrShell(
  terminals: HerdrTerminal[],
  selfId: string | undefined,
): { auto?: HerdrTerminal; candidates: HerdrTerminal[] } {
  const self = selfId ? terminals.find((t) => t.address === selfId) : undefined;
  const liveInteractive = terminals.filter(
    (t) => t.state === "live" && t.address !== selfId && t.status == null,
  );
  const shells = liveInteractive.filter((t) =>
    KNOWN_SHELLS.has(terminalProgramName(t)),
  );
  const pool = shells.length > 0 ? shells : liveInteractive;

  const selfTab = self?.labels?.["herdr.tab"];
  const selfWhere = self?.labels?.where;
  const selfSpace = self?.labels?.["herdr.space"];
  const selfCwd = self?.foreground?.cwd ?? self?.cwd;

  const isSameTab = (t: HerdrTerminal): boolean => {
    if (selfTab && t.labels?.["herdr.tab"]) {
      return t.labels["herdr.tab"] === selfTab;
    }
    if (selfWhere && t.labels?.where) {
      return t.labels.where === selfWhere;
    }
    return false;
  };

  const rank = (t: HerdrTerminal): number => {
    if (isSameTab(t)) return 0;
    if (selfSpace && t.labels?.["herdr.space"] === selfSpace) return 1;
    if (selfCwd && (t.foreground?.cwd ?? t.cwd) === selfCwd) return 2;
    return 3;
  };

  const candidates = [...pool].sort((a, b) => rank(a) - rank(b));
  const sameTab = candidates.filter(isSameTab);

  return {
    auto: sameTab.length === 1 ? sameTab[0] : undefined,
    candidates,
  };
}

function encodeFrame(channel: number, kind: number, payload: Buffer): Buffer {
  const header = Buffer.allocUnsafe(9);
  header.writeUInt32LE(channel >>> 0, 0);
  header.writeUInt8(kind & 0xff, 4);
  header.writeUInt32LE(payload.length >>> 0, 5);
  return payload.length > 0 ? Buffer.concat([header, payload]) : header;
}

export function listHerdrTerminals(
  socketPath: string,
  timeoutMs = 2_000,
): Promise<HerdrTerminal[]> {
  return new Promise((resolve, reject) => {
    const socket = connect(socketPath);
    let settled = false;
    let buf = Buffer.alloc(0);

    const finish = (err?: Error, result?: HerdrTerminal[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve(result ?? []);
    };

    const timer = setTimeout(
      () => finish(new Error("herdr-core terminal.list timed out")),
      timeoutMs,
    );

    socket.on("error", (err) => finish(err));
    socket.on("connect", () => {
      const req = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "terminal.list",
        params: { all: false, labels: {} },
      });
      socket.write(`${req}\n`);
    });

    socket.on("data", (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const nl = buf.indexOf(0x0a);
      if (nl < 0) return;
      try {
        const parsed = JSON.parse(buf.subarray(0, nl).toString("utf8")) as {
          result?: { terminals?: HerdrTerminal[] };
          error?: { message?: string };
        };
        if (parsed.error) {
          finish(new Error(parsed.error.message || "herdr-core error"));
          return;
        }
        finish(undefined, parsed.result?.terminals ?? []);
      } catch (err) {
        finish(err instanceof Error ? err : new Error(String(err)));
      }
    });

    socket.on("end", () => {
      if (!settled) finish(new Error("herdr-core closed connection early"));
    });
  });
}

export function stageTextInHerdrTerminal(
  socketPath: string,
  target: Pick<HerdrTerminal, "address" | "cols" | "rows">,
  text: string,
  caller?: string,
  timeoutMs = 3_000,
): Promise<void> {
  const clean = sanitizeBracketedPaste(text);
  if (!clean) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const socket = connect(socketPath);
    let settled = false;
    let framed = false;
    let sentPayload = false;
    let buf = Buffer.alloc(0);

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) socket.destroy();
      if (err) reject(err);
      else resolve();
    };

    const timer = setTimeout(
      () => finish(new Error("herdr-core terminal.attach timed out")),
      timeoutMs,
    );

    socket.on("error", (err) => finish(err));
    socket.on("connect", () => {
      const hello = JSON.stringify({
        jsonrpc: "2.0",
        id: 0,
        method: "hello",
        params: { framed: true },
      });
      socket.write(`${hello}\n`);
    });

    socket.on("data", (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);

      if (!framed) {
        const nl = buf.indexOf(0x0a);
        if (nl < 0) return;
        const helloLine = buf.subarray(0, nl).toString("utf8");
        buf = buf.subarray(nl + 1);
        try {
          const helloResp = JSON.parse(helloLine) as {
            error?: { message?: string };
          };
          if (helloResp.error) {
            finish(
              new Error(helloResp.error.message || "herdr-core hello failed"),
            );
            return;
          }
        } catch (err) {
          finish(err instanceof Error ? err : new Error(String(err)));
          return;
        }

        framed = true;
        const attachBody = Buffer.from(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "terminal.attach",
            params: {
              ...(caller && caller !== target.address ? { caller } : {}),
              terminal: target.address,
              cols: Math.max(1, target.cols || 80),
              rows: Math.max(1, target.rows || 24),
              history: 0,
              observe: false,
              resumed: true,
            },
          }),
          "utf8",
        );
        socket.write(encodeFrame(0, 0, attachBody));
      }

      while (framed && buf.length >= 9) {
        const channel = buf.readUInt32LE(0);
        const kind = buf.readUInt8(4);
        const len = buf.readUInt32LE(5);
        if (buf.length < 9 + len) return;
        const body = buf.subarray(9, 9 + len);
        buf = buf.subarray(9 + len);

        if (channel === 0 && kind === 0) {
          let resp: {
            id?: number;
            result?: { channel: number; automatic_input?: boolean };
            error?: { message?: string };
          };
          try {
            resp = JSON.parse(body.toString("utf8"));
          } catch (err) {
            finish(err instanceof Error ? err : new Error(String(err)));
            return;
          }
          if (resp.id !== 1) continue;
          if (resp.error || !resp.result) {
            finish(
              new Error(
                resp.error?.message || "herdr-core terminal.attach failed",
              ),
            );
            return;
          }

          const streamChannel = resp.result.channel;
          const dataKind = resp.result.automatic_input ? 6 : 0;
          const pastePayload = Buffer.from(
            `\x1b[200~${clean}\x1b[201~`,
            "utf8",
          );
          const out = Buffer.concat([
            encodeFrame(streamChannel, dataKind, pastePayload),
            encodeFrame(streamChannel, 2, Buffer.alloc(0)),
          ]);
          sentPayload = true;
          socket.end(out);
          return;
        }
      }
    });

    socket.on("close", () => {
      if (sentPayload) finish();
      else if (!settled) {
        finish(new Error("herdr-core closed stream before attach"));
      }
    });
  });
}
