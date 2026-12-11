import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import extension, { loadRules, matchRule } from "../index.ts";
import { createMockPi } from "../../../nix/test/helpers.ts";

export default async function (): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "pi-gate-test-"));
  const configPath = join(dir, "rules.json");
  await writeFile(
    configPath,
    JSON.stringify({
      extraRules: [
        {
          pattern: "clan machines update",
          label: "clan",
          action: "block",
          reason: "no remote updates",
        },
        {
          pattern: "clan vars generate",
          label: "clan vars",
          action: "prompt",
        },
      ],
    }),
  );

  const prevEnv = process.env.PI_PERMISSION_GATE_CONFIG;
  process.env.PI_PERMISSION_GATE_CONFIG = configPath;

  try {
    const loaded = loadRules();
    assert.equal(loaded.rules.length, 2);

    // Matches direct, rtk-prefixed, and chained commands.
    assert.equal(
      matchRule("clan machines update host", loaded.rules)?.action,
      "block",
    );
    assert.equal(
      matchRule("rtk clan machines update host", loaded.rules)?.action,
      "block",
    );
    assert.equal(
      matchRule("cd /tmp && rtk proxy clan vars generate", loaded.rules)
        ?.action,
      "prompt",
    );
    assert.equal(matchRule("rtk git status", loaded.rules), null);

    const mock = createMockPi();
    extension(mock.pi as never);
    assert.ok(mock.commands.has("gate"));
    const toolCall = mock.events.get("tool_call")?.[0];
    assert.ok(toolCall);

    const blocked = await toolCall(
      { toolName: "bash", input: { command: "rtk clan machines update gw" } },
      { hasUI: false },
    );
    assert.deepEqual(blocked, { block: true, reason: "no remote updates" });

    const allowedPrompt = await toolCall(
      { toolName: "bash", input: { command: "clan vars generate gw" } },
      { hasUI: true, ui: { confirm: async () => true } },
    );
    assert.equal(allowedPrompt, undefined);

    const deniedPrompt = await toolCall(
      { toolName: "bash", input: { command: "clan vars generate gw" } },
      { hasUI: true, ui: { confirm: async () => false } },
    );
    assert.equal(deniedPrompt?.block, true);

    const gateCmd = mock.commands.get("gate");
    assert.ok(gateCmd);
    const uiCtx = {
      hasUI: true,
      ui: {
        theme: { fg: (_c: string, t: string) => t },
        setStatus: () => {},
        notify: () => {},
        confirm: async () => false,
      },
    };

    // Toggle to block-only: prompts pass through, blocks still block.
    await gateCmd.handler("", uiCtx);
    assert.equal(
      await toolCall(
        { toolName: "bash", input: { command: "clan vars generate gw" } },
        uiCtx,
      ),
      undefined,
    );
    assert.equal(
      (
        await toolCall(
          { toolName: "bash", input: { command: "clan machines update gw" } },
          uiCtx,
        )
      )?.block,
      true,
    );

    // Off mode: both pass through.
    await gateCmd.handler("off", uiCtx);
    assert.equal(
      await toolCall(
        { toolName: "bash", input: { command: "clan machines update gw" } },
        uiCtx,
      ),
      undefined,
    );
  } finally {
    if (prevEnv === undefined) {
      delete process.env.PI_PERMISSION_GATE_CONFIG;
    } else {
      process.env.PI_PERMISSION_GATE_CONFIG = prevEnv;
    }
    await rm(dir, { recursive: true, force: true });
  }
}
