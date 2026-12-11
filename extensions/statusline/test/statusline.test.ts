import assert from "node:assert/strict";
import extension, { formatTokens, renderBar, shortenHome } from "../index.ts";
import { createMockPi } from "../../../nix/test/helpers.ts";

export default async function (): Promise<void> {
  assert.equal(formatTokens(420), "420");
  assert.equal(formatTokens(12_400), "12k");
  assert.equal(formatTokens(1_000_000), "1.0M");
  assert.equal(shortenHome("/home/u/proj", "/home/u"), "~/proj");
  assert.equal(renderBar(0.5, 10), "█████░░░░░");

  const mock = createMockPi();
  extension(mock.pi as never);
  assert.ok(mock.commands.has("statusline"));

  let factory: ((...args: any[]) => any) | undefined;
  const ctx = {
    cwd: "/home/u/Projects/nixfiles",
    hasUI: true,
    model: { id: "claude-opus-5-5", contextWindow: 1_000_000 },
    getContextUsage: () => ({ tokens: 120_000, contextWindow: 1_000_000 }),
    sessionManager: {
      getBranch: () => [
        {
          type: "message",
          message: {
            role: "assistant",
            usage: { input: 50_000, output: 10_000, cost: { total: 0.25 } },
          },
        },
      ],
    },
    ui: {
      setFooter: (fn: ((...args: any[]) => any) | undefined) => {
        factory = fn;
      },
      notify: () => {},
    },
  };

  for (const h of mock.events.get("session_start") ?? []) {
    await h({}, ctx);
  }
  assert.ok(factory);

  const component = factory(
    { requestRender: () => {} },
    { fg: (_c: string, text: string) => text },
    {
      onBranchChange: () => () => {},
      getGitBranch: () => "detached",
      getExtensionStatuses: () => new Map([["direnv", "direnv"]]),
    },
  );

  const lines: string[] = component.render(80);
  assert.equal(lines.length, 2);
  assert.ok(!lines[0].includes("detached"));
  assert.ok(lines[0].includes("direnv"));
  assert.ok(lines[0].includes("claude-opus-5-5"));
  assert.ok(lines[1].includes("120k/1.0M"));
  assert.ok(lines[1].includes("$0.25"));
}
