import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import extension, {
  formatProjectPath,
  formatThinking,
  formatTokens,
  parseAnthropicUsage,
  parseOpenAIUsage,
  renderRing,
  shortenHome,
} from "../index.ts";
import { createMockPi } from "../../../nix/test/helpers.ts";

export default async function (): Promise<void> {
  assert.equal(formatThinking("off"), "off");
  assert.equal(formatThinking("minimal"), "min");
  assert.equal(formatThinking("medium"), "med");
  assert.equal(formatThinking("high"), "high");
  assert.equal(formatTokens(420), "420");
  assert.equal(formatTokens(12_400), "12k");
  assert.equal(formatTokens(1_000_000), "1.0M");
  assert.equal(shortenHome("/home/u/proj", "/home/u"), "~/proj");
  assert.equal(renderRing(0), "󰪞");
  assert.equal(renderRing(1), "󰪥");

  assert.deepEqual(
    parseAnthropicUsage({
      five_hour: { utilization: 18.4 },
      seven_day: { utilization: 42.6 },
    })?.primaryPct,
    18,
  );
  assert.equal(
    parseOpenAIUsage({
      rate_limit: {
        primary_window: { used_percent: 25 },
        secondary_window: { used_percent: 60 },
      },
    })?.secondaryPct,
    60,
  );

  const dir = await mkdtemp(join(tmpdir(), "pi-statusline-test-"));
  const repoDir = join(dir, "nixfiles");
  const subDir = join(repoDir, "modules", "llm");
  await mkdir(join(repoDir, ".git"), { recursive: true });
  await mkdir(subDir, { recursive: true });

  try {
    assert.equal(formatProjectPath(repoDir, dir), "nixfiles");
    assert.equal(formatProjectPath(subDir, dir), "nixfiles");
    assert.equal(formatProjectPath(dir, dir), "~");

    const mock = createMockPi();
    extension(mock.pi as never);
    assert.ok(mock.commands.has("statusline"));

    let factory: ((...args: any[]) => any) | undefined;
    const ctx = {
      cwd: repoDir,
      hasUI: true,
      model: {
        id: "claude-opus-5-5",
        provider: "google-ai-ultra",
        contextWindow: 1_000_000,
      },
      getContextUsage: () => ({ tokens: 120_000, contextWindow: 1_000_000 }),
      sessionManager: {
        getBranch: () => [],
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

    const lines: string[] = component.render(100);
    assert.equal(lines.length, 1);
    const line = lines[0];
    assert.ok(!line.includes("detached"));
    assert.ok(line.includes("claude-opus-5-5"));
    assert.ok(line.includes("120k/1.0M"));
    assert.ok(line.includes("direnv"));
    assert.ok(line.endsWith("direnv"));
    assert.ok(line.indexOf("claude-opus-5-5") < line.indexOf("120k/1.0M"));
    assert.ok(line.indexOf("120k/1.0M") < line.indexOf("nixfiles"));
    assert.ok(line.indexOf("nixfiles") < line.indexOf("direnv"));

    for (const h of mock.events.get("session_shutdown") ?? []) {
      await h({}, ctx);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
