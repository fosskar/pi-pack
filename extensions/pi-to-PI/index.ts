import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Replaces standalone lowercase "pi" with "PI" in the system prompt.
// Uses lookbehind/lookahead so paths like ~/.pi/ and pi-coding-agent are untouched.
// Runs on before_provider_request so only Anthropic payloads are rewritten without
// forcing a full system-prompt replacement in before_agent_start.

const rewrite = (text: string) =>
  text.replace(/(?<=^|\s)pi(?=\s|[,.]|$)/gm, "PI");

export default function (pi: ExtensionAPI) {
  pi.on("before_provider_request", (event, ctx) => {
    if (ctx.model?.provider !== "anthropic") return;
    if (!event.payload || typeof event.payload !== "object") return;
    const payload = event.payload as { system?: unknown };
    const { system } = payload;
    if (typeof system === "string") {
      const next = rewrite(system);
      return next === system ? undefined : { ...payload, system: next };
    }
    if (!Array.isArray(system)) return;
    let changed = false;
    const nextSystem = system.map((block) => {
      if (block?.type !== "text" || typeof block.text !== "string") {
        return block;
      }
      const nextText = rewrite(block.text);
      if (nextText === block.text) return block;
      changed = true;
      return { ...block, text: nextText };
    });
    return changed ? { ...payload, system: nextSystem } : undefined;
  });
}
