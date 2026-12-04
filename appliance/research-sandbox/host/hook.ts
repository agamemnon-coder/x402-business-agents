// Claude Code's PreToolUse hook INSIDE the research sandbox VM (installed by the VM image's managed settings,
// vm/managed-settings.json). Every tool call is sorted by the sandbox policy (policy.ts classifyTool):
//   read-only   no decision from the hook: Claude Code's own permission system and auto mode's classifier decide;
//   forbidden   denied here (web tools: the VM has no network, and the scope is the local staging Purser only);
//   mutating    a person on the host decides: the request goes over vsock to the host's broker (the purser-sandbox CLI
//               the operator is running), which shows it and waits for y/N. No answer, an error, or a timeout is a
//               denial: the hook fails closed. An approval still leaves the call to auto mode's classifier as well.
// Hook input is parsed with zod; nothing in it is followed as an instruction.
import { request } from "node:http";
import { readFileSync } from "node:fs";
import process from "node:process";
import { z } from "zod";
import { classifyTool, parsePolicy, type Classification } from "./policy.js";

const HookInput = z.object({
  hook_event_name: z.literal("PreToolUse"),
  tool_name: z.string().min(1).max(200),
  tool_input: z.unknown(),
  session_id: z.string().max(200).optional(),
});

const BrokerAnswer = z.strictObject({ decision: z.enum(["approve", "deny"]), by: z.string().max(64), reason: z.string().max(300) });
export type BrokerAnswer = z.infer<typeof BrokerAnswer>;

export interface HookOutput {
  hookSpecificOutput?: { hookEventName: "PreToolUse"; permissionDecision: "deny"; permissionDecisionReason: string };
}

export type AskBroker = (req: { tool: string; classification: Classification; input: string }) => Promise<BrokerAnswer>;

/** The decision for one tool call. Exported for the tests; main() wires stdin, the broker and stdout. */
export async function decide(policyText: string, raw: string, ask: AskBroker): Promise<HookOutput> {
  const deny = (reason: string): HookOutput => ({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `Purser sandbox: ${reason}` },
  });
  let input: z.infer<typeof HookInput>;
  try {
    input = HookInput.parse(JSON.parse(raw));
  } catch {
    return deny("the hook input does not parse; denied");
  }
  const policy = parsePolicy(policyText);
  const c = classifyTool(policy, input.tool_name, input.tool_input);
  if (c === "read-only") return {};
  if (c === "forbidden") return deny(`${input.tool_name} is not available in this sandbox (no network; the only target is the local staging Purser)`);
  let answer: BrokerAnswer;
  try {
    answer = BrokerAnswer.parse(await ask({ tool: input.tool_name, classification: c, input: JSON.stringify(input.tool_input ?? null).slice(0, 4000) }));
  } catch {
    return deny("no confirmation from the operator (broker unreachable, malformed answer or timeout); denied");
  }
  return answer.decision === "approve" ? {} : deny(`the operator declined: ${answer.reason}`);
}

/** The broker on the host, reached through the VM's vsock bridge on 127.0.0.1:8445 (vm/init). */
export function brokerOverHttp(port = 8445, timeoutMs = 300_000): AskBroker {
  return (req) =>
    new Promise((resolve, reject) => {
      const body = JSON.stringify(req);
      const r = request(
        { host: "127.0.0.1", port, path: "/approve", method: "POST", timeout: timeoutMs,
          headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            try {
              resolve(BrokerAnswer.parse(JSON.parse(Buffer.concat(chunks).toString("utf8"))));
            } catch (e) {
              reject(e as Error);
            }
          });
        },
      );
      r.on("timeout", () => r.destroy(new Error("timeout")));
      r.on("error", reject);
      r.end(body);
    });
}

async function main(): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  const policyText = readFileSync("/usr/lib/purser-vm/policy.json", "utf8");
  const out = await decide(policyText, Buffer.concat(chunks).toString("utf8"), brokerOverHttp());
  process.stdout.write(JSON.stringify(out));
}

if (process.argv[1]?.endsWith("purser-sandbox-hook.mjs")) {
  main().catch(() => {
    // Fail closed: exit code 2 blocks the tool call in Claude Code.
    process.stderr.write("Purser sandbox hook: internal error; the tool call is blocked\n");
    process.exit(2);
  });
}
