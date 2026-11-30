import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import extension, { OracleResultComponent } from "../index.ts";
import { createMockPi } from "../../../nix/test/helpers.ts";

export default async function (): Promise<void> {
  const mock = createMockPi();
  extension(mock.pi as never);
  const tool = mock.tools.get("second_opinion");
  const command = mock.commands.get("oracle");
  assert.ok(tool);
  assert.ok(command);

  // throws when no alternative model exists
  await assert.rejects(
    tool.execute("call-1", { prompt: "Review this" }, undefined, undefined, {
      model: { id: "current", provider: "anthropic" },
      modelRegistry: { getAvailable: () => [] },
    }),
    /no alternative models available/,
  );

  // throws when requested model is unavailable
  const altModel = {
    provider: "openai",
    id: "gpt-6.2-sol",
    name: "GPT-6.2 Sol",
  };
  await assert.rejects(
    tool.execute(
      "call-2",
      { prompt: "Review this", model: "missing-model" },
      undefined,
      undefined,
      {
        model: { id: "current", provider: "anthropic" },
        modelRegistry: { getAvailable: () => [altModel] },
      },
    ),
    /not available.*openai\/gpt-6\.2-sol/,
  );

  // throws when provider returns stopReason === "error"
  await assert.rejects(
    tool.execute(
      "call-3",
      { prompt: "Review this", model: "openai/gpt-6.2-sol" },
      undefined,
      undefined,
      {
        cwd: process.cwd(),
        model: { id: "current", provider: "anthropic" },
        modelRegistry: {
          getAvailable: () => [altModel],
          complete: async () => ({
            stopReason: "error",
            errorMessage: "rate limited",
            content: [],
          }),
        },
      },
    ),
    /rate limited/,
  );

  // succeeds with file inclusion (@-prefixed path), context, usage, and truncation
  const dir = await mkdtemp(join(tmpdir(), "pi-pack-oracle-test-"));
  try {
    await writeFile(join(dir, "sample.txt"), "hello from sample", "utf8");
    let capturedPrompt = "";
    let capturedOptions: Record<string, unknown> | undefined;

    const usage = {
      input: 100,
      output: 20,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 120,
      cost: {
        input: 0.001,
        output: 0.002,
        cacheRead: 0,
        cacheWrite: 0,
        total: 0.003,
      },
    };

    const result = await tool.execute(
      "call-4",
      {
        prompt: "Check sample",
        model: "openai/gpt-6.2-sol",
        files: ["@sample.txt"],
        include_context: true,
      },
      undefined,
      undefined,
      {
        cwd: dir,
        model: { id: "current", provider: "anthropic" },
        sessionManager: {
          buildContextEntries: () => [
            {
              type: "message",
              message: { role: "user", content: "earlier context" },
            },
          ],
          getBranch: () => [],
        },
        modelRegistry: {
          getAvailable: () => [altModel],
          complete: async (_model: unknown, req: any, opts: any) => {
            capturedPrompt = req.messages[0].content[0].text;
            capturedOptions = opts;
            return {
              stopReason: "stop",
              content: [{ type: "text", text: "looks solid" }],
              usage,
            };
          },
        },
      },
    );

    assert.match(capturedPrompt, /earlier context/);
    assert.match(
      capturedPrompt,
      /--- File: sample\.txt ---\nhello from sample/,
    );
    assert.equal(capturedOptions?.cacheRetention, "none");
    assert.ok(typeof capturedOptions?.sessionId === "string");
    assert.equal(result.content[0].text, "[GPT-6.2 Sol]\n\nlooks solid");
    assert.deepEqual(result.usage, usage);

    // output truncation at 50KB
    const huge = "x".repeat(60_000);
    const truncated = await tool.execute(
      "call-5",
      { prompt: "Big response" },
      undefined,
      undefined,
      {
        cwd: dir,
        model: { id: "current", provider: "anthropic" },
        modelRegistry: {
          getAvailable: () => [altModel],
          complete: async () => ({
            stopReason: "stop",
            content: [{ type: "text", text: `${huge}\nsecond line` }],
          }),
        },
      },
    );
    assert.equal(truncated.details.truncated, true);
    assert.match(truncated.content[0].text, /Output truncated/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  // /oracle rejects RPC mode even when hasUI is true
  const notifications: unknown[] = [];
  await command.handler("review this", {
    mode: "rpc",
    hasUI: true,
    waitForIdle: async () => {},
    ui: { notify: (...args: unknown[]) => notifications.push(args) },
  });
  assert.deepEqual(notifications, [
    ["oracle requires interactive mode", "error"],
  ]);

  // OracleResultComponent wraps unbroken words without losing characters and clamps scroll
  const theme = {
    fg: (_color: string, text: string) => text,
    bold: (text: string) => text,
  };
  let rendered = false;
  let decision: boolean | undefined;
  const longWord = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const component = new OracleResultComponent(
    longWord,
    "TestModel",
    "prompt",
    { requestRender: () => (rendered = true) },
    theme,
    (add) => (decision = add),
  );
  const lines = component.render(30);
  const joined = lines.join("\n");
  assert.ok(joined.includes("ABCDEFGHIJKLMNOPQRSTUV"));
  assert.ok(joined.includes("WXYZ0123456789"));
  component.handleInput("j");
  assert.equal(rendered, false);
  component.handleInput("y");
  assert.equal(decision, true);
}
