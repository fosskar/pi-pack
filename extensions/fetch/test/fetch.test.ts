import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import extension, { htmlToText } from "../index.ts";
import { createMockPi } from "../../../nix/test/helpers.ts";

export default async function (): Promise<void> {
  const mock = createMockPi();
  extension(mock.pi as never);
  const tool = mock.tools.get("fetch");
  assert.ok(tool);

  const sampleHtml = `
    <html>
      <head><title>Sample Doc</title></head>
      <body>
        <nav>Skip navigation</nav>
        <article>
          <h1>Title</h1>
          <p>${"Main content paragraph. ".repeat(15)}</p>
        </article>
        <footer>Footer noise</footer>
      </body>
    </html>
  `;
  const extracted = htmlToText(sampleHtml, true);
  assert.ok(extracted.includes("# Title"));
  assert.ok(extracted.includes("Main content paragraph."));
  assert.ok(!extracted.includes("Skip navigation"));
  assert.ok(!extracted.includes("Footer noise"));

  let lastAccept = "";
  const server = createServer((req, res) => {
    lastAccept = String(req.headers["accept"] ?? "");
    if (req.url === "/md") {
      res.writeHead(200, { "content-type": "text/markdown; charset=utf-8" });
      res.end("# Hello\n\nMarkdown body");
      return;
    }
    if (req.url === "/bin") {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end(Buffer.from([1, 2, 3, 4]));
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(sampleHtml);
  });

  await new Promise<void>((resolveListen) =>
    server.listen(0, "127.0.0.1", () => resolveListen()),
  );
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const dir = await mkdtemp(join(tmpdir(), "pi-fetch-test-"));

  try {
    const mdRes = await tool.execute(
      "call-1",
      { url: `${baseUrl}/md` },
      undefined,
      undefined,
      { cwd: dir },
    );
    assert.ok(lastAccept.includes("text/markdown"));
    assert.ok(mdRes.content[0].text.includes("# Hello"));
    assert.equal(mdRes.details.via, "pi-fetch-extract");

    const htmlRes = await tool.execute(
      "call-2",
      { url: `${baseUrl}/html` },
      undefined,
      undefined,
      { cwd: dir },
    );
    assert.equal(htmlRes.details.via, "pi-fetch-extract");
    assert.ok(htmlRes.content[0].text.includes("Main content paragraph."));
    assert.ok(!htmlRes.content[0].text.includes("Skip navigation"));

    const rawRes = await tool.execute(
      "call-3",
      { url: `${baseUrl}/html`, textOnly: false },
      undefined,
      undefined,
      { cwd: dir },
    );
    assert.equal(rawRes.details.via, "fetch");
    assert.ok(rawRes.content[0].text.includes("<article>"));

    const outFile = join(dir, "out.bin");
    await tool.execute(
      "call-4",
      { url: `${baseUrl}/bin`, outputPath: outFile },
      undefined,
      undefined,
      { cwd: dir },
    );
    assert.deepEqual(await readFile(outFile), Buffer.from([1, 2, 3, 4]));
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
}
