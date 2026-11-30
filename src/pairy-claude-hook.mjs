#!/usr/bin/env node
/**
 * Claude Code PreToolUse hook: ask the paired phone to Allow or Deny a tool call.
 *
 * Add to ~/.claude/settings.json (see docs/PAIRY-HUB.md):
 *   "hooks": { "PreToolUse": [ { "matcher": "Bash|Edit|Write|MultiEdit|NotebookEdit|WebFetch",
 *     "hooks": [ { "type": "command", "command": "node /path/to/pairy/src/pairy-claude-hook.mjs", "timeout": 120 } ] } ] }
 *
 * If Pairy is not running, the phone does not answer in time, or approvals are
 * switched off, the hook prints nothing and Claude Code shows its normal prompt.
 */

const port = Number(process.env.PAIRY_PORT || process.env.PORT || 8620);

async function main() {
  let input = "";
  for await (const chunk of process.stdin) { input += chunk; if (input.length > 256 * 1024) return; }
  let event;
  try { event = JSON.parse(input); } catch { return; }
  const body = JSON.stringify({ tool_name: event.tool_name, tool_input: event.tool_input, cwd: event.cwd, source: "Claude Code" });
  let decision = "ask";
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/hub/approvals/request`, {
      method: "POST", body, headers: { "content-type": "application/json", "x-pairy-hook": "1" },
      signal: AbortSignal.timeout(115_000),
    });
    if (res.ok) decision = (await res.json()).decision;
  } catch { return; }
  if (decision !== "allow" && decision !== "deny") return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: {
    hookEventName: "PreToolUse", permissionDecision: decision,
    permissionDecisionReason: decision === "allow" ? "Approved on your phone with Pairy" : "Denied on your phone with Pairy",
  } }));
}

main().catch(() => {});
