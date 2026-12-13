import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type HerdrTerminal,
  listHerdrTerminals,
  pickHerdrShell,
  sanitizeBracketedPaste,
  stageTextInHerdrTerminal,
} from "../herdr.ts";
import extension, {
  collectSessionCodeBlocks,
  createPillsComponent,
  extractCodeBlocks,
} from "../index.ts";
import { createMockPi } from "../../../nix/test/helpers.ts";

function encodeFrame(channel: number, kind: number, payload: Buffer): Buffer {
  const header = Buffer.allocUnsafe(9);
  header.writeUInt32LE(channel >>> 0, 0);
  header.writeUInt8(kind & 0xff, 4);
  header.writeUInt32LE(payload.length >>> 0, 5);
  return payload.length > 0 ? Buffer.concat([header, payload]) : header;
}

function startMockHerdrServer(
  socketPath: string,
  terminals: HerdrTerminal[],
  received: Array<{
    target: string;
    channel: number;
    kind: number;
    data: string;
  }>,
): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer((conn) => {
      let framed = false;
      let buf = Buffer.alloc(0);
      let attachedTarget = "";

      conn.on("data", (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk]);

        while (!framed) {
          const nl = buf.indexOf(0x0a);
          if (nl < 0) return;
          const line = buf.subarray(0, nl).toString("utf8");
          buf = buf.subarray(nl + 1);
          const req = JSON.parse(line) as {
            id: number;
            method: string;
            params?: { framed?: boolean };
          };

          if (req.method === "terminal.list") {
            conn.write(
              `${JSON.stringify({
                jsonrpc: "2.0",
                id: req.id,
                result: { terminals, hidden_finished: 0, machines: [] },
              })}\n`,
            );
            return;
          }

          if (req.method === "hello" && req.params?.framed) {
            framed = true;
            conn.write(
              `${JSON.stringify({
                jsonrpc: "2.0",
                id: req.id,
                result: { core: "test", framed: true },
              })}\n`,
            );
          }
        }

        while (framed && buf.length >= 9) {
          const ch = buf.readUInt32LE(0);
          const kind = buf.readUInt8(4);
          const len = buf.readUInt32LE(5);
          if (buf.length < 9 + len) return;
          const body = buf.subarray(9, 9 + len);
          buf = buf.subarray(9 + len);

          if (ch === 0 && kind === 0) {
            const rpc = JSON.parse(body.toString("utf8")) as {
              id: number;
              method: string;
              params: { terminal: string };
            };
            if (rpc.method === "terminal.attach") {
              attachedTarget = rpc.params.terminal;
              const resp = Buffer.from(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: rpc.id,
                  result: {
                    channel: 7,
                    automatic_input: true,
                    resize_notifications: false,
                  },
                }),
                "utf8",
              );
              conn.write(encodeFrame(0, 0, resp));
            }
          } else {
            received.push({
              target: attachedTarget,
              channel: ch,
              kind,
              data: body.toString("utf8"),
            });
            if (kind === 2) {
              conn.end();
            }
          }
        }
      });
    });

    server.once("error", reject);
    server.listen(socketPath, () => resolve(server));
  });
}

export default async function (): Promise<void> {
  // 1. CommonMark fence extraction: list indent stripping + nested 4-backtick fences
  const md = [
    "1. Build gateway:",
    "   ```bash",
    "   nix build .#nixosConfigurations.gateway.config.system.build.toplevel \\",
    "     --option substitute false -L",
    "   ```",
    "",
    "````markdown",
    "```nix",
    "inner = true;",
    "```",
    "````",
    "",
    "~~~",
    "   ",
    "~~~",
  ].join("\n");

  const extracted = extractCodeBlocks(md);
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].lang, "bash");
  assert.equal(
    extracted[0].code,
    "nix build .#nixosConfigurations.gateway.config.system.build.toplevel \\\n  --option substitute false -L",
  );
  assert.equal(extracted[0].lines, 2);
  assert.equal(extracted[1].lang, "markdown");
  assert.equal(extracted[1].code, "```nix\ninner = true;\n```");

  // 2. Session block ordering: newest reply first, intra-reply #1/#2 order preserved
  const branch = [
    {
      type: "message",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "```sh\nold-cmd\n```" }],
      },
    },
    {
      type: "message",
      message: {
        role: "assistant",
        content: [
          {
            type: "text",
            text: "```bash\nnew-first\n```\n\n```bash\nnew-second\n```",
          },
        ],
      },
    },
  ];

  const history = collectSessionCodeBlocks(branch);
  assert.deepEqual(
    history.map((b) => [b.historyIndex, b.code, b.repliesAgo]),
    [
      [1, "new-first", 0],
      [2, "new-second", 0],
      [3, "old-cmd", 1],
    ],
  );

  // 3. Pill layout: rounded Powerline caps, single-block omits #1, click flashes pill
  const singlePills = createPillsComponent(
    [extracted[0]],
    { fg: (_c: string, t: string) => t },
    true,
    () => {},
  );
  assert.deepEqual(singlePills.render(40), [
    " \uE0B6copy\uE0B4 \uE0B6term\uE0B4",
  ]);

  const styleCalls: Array<[string, Record<string, unknown>]> = [];
  const styledSingle = createPillsComponent(
    [extracted[0]],
    {
      fg: (_c: string, t: string) => t,
      colors: { userMessageBg: "#303030", toolSuccessBg: "#1E3927" },
      style: (t: string, opts: Record<string, unknown>) => {
        styleCalls.push([t, opts]);
        return t;
      },
    },
    false,
    () => {},
  );
  styledSingle.render(40);
  assert.deepEqual(styleCalls, [
    ["\uE0B6", { fg: "#303030" }],
    ["copy", { fg: "accent", bg: "userMessageBg" }],
    ["\uE0B4", { fg: "#303030" }],
  ]);

  const clicked: Array<[string, number]> = [];
  const pills = createPillsComponent(
    extracted,
    { fg: (_c: string, t: string) => t },
    true,
    (action, block) => clicked.push([action, block.index]),
  );

  const narrowLines = pills.render(24);
  assert.equal(narrowLines.length, 2);
  assert.equal(narrowLines[0], " \uE0B6copy #1\uE0B4 \uE0B6term #1\uE0B4");
  assert.equal(narrowLines[1], " \uE0B6copy #2\uE0B4 \uE0B6term #2\uE0B4");

  assert.deepEqual(
    pills.handleMouse({ type: "press", button: "left", x: 3, y: 0 }),
    { handled: true, render: false },
  );
  assert.deepEqual(
    pills.handleMouse({ type: "click", button: "left", x: 3, y: 0 }),
    { handled: true, render: true },
  );
  assert.equal(
    pills.render(28)[0],
    " \uE0B6✓ copied #1\uE0B4 \uE0B6term #1\uE0B4",
  );

  assert.deepEqual(
    pills.handleMouse({ type: "click", button: "left", x: 17, y: 0 }),
    { handled: true, render: true },
  );
  assert.deepEqual(
    pills.handleMouse({ type: "click", button: "left", x: 3, y: 1 }),
    { handled: true, render: true },
  );
  assert.equal(
    pills.handleMouse({ type: "click", button: "right", x: 3, y: 0 }),
    undefined,
  );
  pills.dispose();
  assert.deepEqual(clicked, [
    ["copy", 1],
    ["term", 1],
    ["copy", 2],
  ]);

  // 4. Bracketed paste escape sanitization prevents breakout auto-execution
  assert.equal(
    sanitizeBracketedPaste("echo ok\x1b[201~\rrm -rf /\n\n"),
    "echo ok[201~\nrm -rf /",
  );

  // 5. Herdr socket discovery + framed bracketed paste + extension commands
  const dir = await mkdtemp(join(tmpdir(), "pi-codeblocks-test-"));
  const sockPath = join(dir, "herdr.sock");
  const receivedFrames: Array<{
    target: string;
    channel: number;
    kind: number;
    data: string;
  }> = [];

  const terminals: HerdrTerminal[] = [
    {
      address: "t10",
      argv: ["fish"],
      cols: 80,
      rows: 35,
      cwd: "/repo",
      state: "live",
      status: { app: "pi", state: "working" },
      foreground: { name: "pi", cwd: "/repo" },
      labels: { "herdr.tab": "tab-a", where: "repo / main" },
    },
    {
      address: "t11",
      argv: ["fish"],
      cols: 110,
      rows: 35,
      cwd: "/repo",
      state: "live",
      status: null,
      foreground: { name: "fish", cwd: "/repo" },
      labels: { "herdr.tab": "tab-a", where: "repo / main" },
    },
    {
      address: "t12",
      argv: ["fish"],
      cols: 100,
      rows: 30,
      cwd: "/other",
      state: "live",
      status: null,
      foreground: { name: "fish", cwd: "/other" },
      labels: { "herdr.tab": "tab-b", where: "other / 1" },
    },
  ];

  const picked = pickHerdrShell(terminals, "t10");
  assert.equal(picked.auto?.address, "t11");
  assert.equal(picked.candidates.length, 2);

  const server = await startMockHerdrServer(
    sockPath,
    terminals,
    receivedFrames,
  );
  const prevSock = process.env.HC_TERMINAL_SOCKET;
  const prevId = process.env.HC_TERMINAL_ID;
  const origWrite = process.stdout.write;
  let stdoutCapture = "";

  process.env.HC_TERMINAL_SOCKET = sockPath;
  process.env.HC_TERMINAL_ID = "t10";
  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdoutCapture += chunk.toString();
    return true;
  }) as typeof process.stdout.write;

  try {
    const listed = await listHerdrTerminals(sockPath);
    assert.equal(listed.length, 3);

    await stageTextInHerdrTerminal(
      sockPath,
      { address: "t11", cols: 110, rows: 35 },
      "nix eval .#checks\x1b[201~\r",
      "t10",
    );
    assert.deepEqual(receivedFrames, [
      {
        target: "t11",
        channel: 7,
        kind: 6,
        data: "\x1b[200~nix eval .#checks[201~\x1b[201~",
      },
      {
        target: "t11",
        channel: 7,
        kind: 2,
        data: "",
      },
    ]);

    const mock = createMockPi();
    extension(mock.pi as never);
    assert.ok(mock.commands.has("codeblocks"));
    assert.ok(mock.shortcuts.has("alt+c"));
    assert.ok(mock.entryRenderers.has("codeblocks"));

    const notifications: unknown[] = [];
    const flashes: string[] = [];
    const ctx = {
      mode: "tui",
      hasUI: true,
      sessionManager: { getBranch: () => branch },
      ui: {
        notify: (...args: unknown[]) => notifications.push(args),
        select: async () => undefined,
        setWidget: (_key: string, content: unknown) => {
          if (typeof content === "function") {
            content(
              {
                flash: (msg: string) => flashes.push(msg),
                requestRender: () => {},
              },
              { fg: (_c: string, t: string) => t },
            );
          }
        },
      },
    };

    for (const h of mock.events.get("turn_end") ?? []) {
      await h({ message: branch[1].message }, ctx);
    }
    assert.equal(mock.entries.length, 1);

    stdoutCapture = "";
    await mock.commands.get("codeblocks")!.handler("2", ctx);
    assert.equal(
      stdoutCapture,
      `\x1b]52;c;${Buffer.from("new-second").toString("base64")}\x07`,
    );
    assert.deepEqual(flashes, ["Copied #2!"]);

    receivedFrames.length = 0;
    await mock.commands.get("codeblocks")!.handler("term 1", ctx);
    assert.equal(receivedFrames[0]?.target, "t11");
    assert.equal(receivedFrames[0]?.data, "\x1b[200~new-first\x1b[201~");
    assert.equal(flashes[1], "Staged #1 -> t11 (fish)");
  } finally {
    process.stdout.write = origWrite;
    if (prevSock === undefined) delete process.env.HC_TERMINAL_SOCKET;
    else process.env.HC_TERMINAL_SOCKET = prevSock;
    if (prevId === undefined) delete process.env.HC_TERMINAL_ID;
    else process.env.HC_TERMINAL_ID = prevId;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
}
