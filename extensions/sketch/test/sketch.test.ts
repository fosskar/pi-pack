import assert from "node:assert/strict";
import extension, { launchSketchServer } from "../index.ts";
import { createMockPi } from "../../../nix/test/helpers.ts";

export default async function (): Promise<void> {
  const mock = createMockPi();
  const openedUrls: string[] = [];
  extension(mock.pi as never, {
    openBrowser: (url) => openedUrls.push(url),
  });
  const command = mock.commands.get("sketch");
  const inputHandler = mock.events.get("input")?.[0];
  const shutdownHandler = mock.events.get("session_shutdown")?.[0];
  assert.ok(command);
  assert.ok(inputHandler);
  assert.ok(shutdownHandler);

  // rejects non-TUI modes including RPC with hasUI: true
  const notifications: unknown[] = [];
  await command.handler("", {
    mode: "rpc",
    hasUI: true,
    ui: { notify: (...args: unknown[]) => notifications.push(args) },
  });
  assert.deepEqual(notifications, [
    ["sketch requires interactive mode", "error"],
  ]);

  // no-op when print mode without UI
  await command.handler("", {
    mode: "print",
    hasUI: false,
    ui: { notify: () => assert.fail("should not notify without UI") },
  });

  // HTTP server serves sketch HTML without wildcard CORS and accepts submit
  const server = launchSketchServer();
  try {
    await server.ready;
    assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/sketch$/);

    const page = await fetch(server.url);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("access-control-allow-origin"), null);
    assert.match(await page.text(), /<canvas id="canvas"/);

    const submitUrl = server.url.replace(/\/sketch$/, "/submit");
    const submitRes = await fetch(submitUrl, {
      method: "POST",
      body: "ZmFrZS1wbmc=",
    });
    assert.equal(submitRes.status, 200);
    assert.equal(await server.waitForResult(), "ZmFrZS1wbmc=");
  } finally {
    server.close();
  }

  // HTTP server resolves null on cancel
  const cancelled = launchSketchServer();
  try {
    await cancelled.ready;
    const cancelUrl = cancelled.url.replace(/\/sketch$/, "/cancel");
    const cancelRes = await fetch(cancelUrl, { method: "POST" });
    assert.equal(cancelRes.status, 200);
    assert.equal(await cancelled.waitForResult(), null);
  } finally {
    cancelled.close();
  }

  // input handler transforms user message with attached sketch and preserves existing images
  const editorTexts: string[] = [];
  const tuiNotifications: unknown[] = [];
  await command.handler("", {
    mode: "tui",
    hasUI: true,
    ui: {
      notify: (...args: unknown[]) => tuiNotifications.push(args),
      setEditorText: (text: string) => editorTexts.push(text),
      custom: async () => "YWJj",
    },
  });
  assert.deepEqual(editorTexts, ["describe what's in this sketch:"]);
  assert.equal(openedUrls.length, 1);
  assert.match(openedUrls[0], /^http:\/\/127\.0\.0\.1:\d+\/sketch$/);

  // extension-injected messages do not steal the pending sketch
  assert.deepEqual(
    await inputHandler({ text: "internal", source: "extension" }, {}),
    { action: "continue" },
  );

  // interactive user message receives the sketch and preserves existing images
  const existingImage = { type: "image", mimeType: "image/jpeg", data: "xyz" };
  const transformed = await inputHandler(
    { text: "explain this", source: "interactive", images: [existingImage] },
    {},
  );
  assert.deepEqual(transformed, {
    action: "transform",
    text: "explain this",
    images: [
      { type: "image", mimeType: "image/png", data: "YWJj" },
      existingImage,
    ],
  });

  // pending sketch is consumed once
  assert.deepEqual(
    await inputHandler({ text: "next message", source: "interactive" }, {}),
    { action: "continue" },
  );

  // session_shutdown clears pending sketch
  await command.handler("", {
    mode: "tui",
    hasUI: true,
    ui: {
      notify: () => {},
      setEditorText: () => {},
      custom: async () => "ZGVm",
    },
  });
  await shutdownHandler({}, {});
  assert.deepEqual(
    await inputHandler({ text: "after shutdown", source: "interactive" }, {}),
    { action: "continue" },
  );
}
