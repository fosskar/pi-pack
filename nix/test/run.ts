import clipboardTest from "../../extensions/clipboard/test/clipboard.test.ts";
import direnvTest from "../../extensions/direnv/test/direnv.test.ts";
import fetchTest from "../../extensions/fetch/test/fetch.test.ts";
import llmWikiTest from "../../extensions/llm-wiki/test/llm-wiki.test.ts";
import oracleTest from "../../extensions/oracle/test/oracle.test.ts";
import permissionGateTest from "../../extensions/permission-gate/test/permission-gate.test.ts";
import piToPiTest from "../../extensions/pi-to-PI/test/pi-to-PI.test.ts";
import sketchTest from "../../extensions/sketch/test/sketch.test.ts";
import statuslineTest from "../../extensions/statusline/test/statusline.test.ts";

await clipboardTest();
await direnvTest();
await fetchTest();
await llmWikiTest();
await oracleTest();
await permissionGateTest();
await piToPiTest();
await sketchTest();
await statuslineTest();
