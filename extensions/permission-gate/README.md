# permission-gate

Lightweight `rtk`-aware `bash` command blocklist and confirmation guard.

## Configuration

Loaded on `session_start` (or via `/gate reload`) from the first existing file:

1. `$PI_PERMISSION_GATE_CONFIG`
2. `~/.config/pi/permission-gate.json`
3. `~/.config/pi-agent-extensions/permission-gate/rules.json`

Format:

```json
{
  "rules": [
    {
      "pattern": "clan vars generate",
      "label": "clan vars gen",
      "action": "prompt"
    },
    {
      "pattern": "clan machines update",
      "label": "clan",
      "action": "block",
      "reason": "you are not allowed to update machines"
    }
  ]
}
```

`extraRules` is also accepted for compatibility with existing `rules.json` files.

## Behavior

- Inspects `bash` tool calls before execution.
- Strips leading environment assignments and `rtk` / `rtk proxy` prefixes across shell segments (`&&`, `||`, `;`, `|`) so `rtk` rewrites do not bypass rules.
- `action: "block"` rejects the tool call immediately.
- `action: "prompt"` opens a TUI confirmation dialog (or blocks in non-interactive mode) when in `normal` mode, and auto-allows in `block-only` mode.
- Commands:
  - `/gate` — toggle between `normal` (green `󰒃`) and `block-only` (yellow `󰒃`)
  - `/gate normal|block-only|off` — set mode explicitly (`off` shows dim `󰒄`)
  - `/gate reload` — reload rules from disk
  - `/gate status` — show current mode and loaded rule count
