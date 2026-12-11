import assert from "node:assert/strict";
import extension, { applyDirenvEnv } from "../index.ts";
import { createMockPi } from "../../../nix/test/helpers.ts";

export default async function (): Promise<void> {
  const mock = createMockPi();
  extension(mock.pi as never);

  assert.ok(mock.commands.has("direnv"));
  assert.ok(mock.events.has("session_start"));
  assert.ok(mock.events.has("session_shutdown"));

  const target: NodeJS.ProcessEnv = { KEEP: "1", DROP: "old" };
  const changed = applyDirenvEnv(
    { ADDED: "yes", DROP: null, KEEP: "2" },
    target,
  );
  assert.equal(changed, 3);
  assert.equal(target.ADDED, "yes");
  assert.equal(target.KEEP, "2");
  assert.equal("DROP" in target, false);

  const shutdownHandlers = mock.events.get("session_shutdown") ?? [];
  for (const h of shutdownHandlers) {
    await h({}, {});
  }
}
