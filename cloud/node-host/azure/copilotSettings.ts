// The Microsoft 365 Copilot agent on the Node host (./copilot.ts; page: infra/azure/services/copilot.md): its one setting, and
// what the server and the package (infra/azure/copilot/) have to agree on. A leaf: it loads nothing of the cloud.

export const COPILOT_NAME = "PURSER_AZURE_COPILOT";

export class CopilotSettingsRefused extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join("; "));
    this.name = "CopilotSettingsRefused";
  }
}

/** Whether the agent may connect here: only the word "on". Unset: off, and nothing of it is there. Anything else refuses the start. */
export function readCopilotSettings(env: Record<string, string | undefined>): boolean {
  const v = env[COPILOT_NAME]?.trim() ?? "";
  if (v === "") return false;
  if (v !== "on") throw new CopilotSettingsRefused([`${COPILOT_NAME} is on, or not set`]);
  return true;
}

/**
 * Where Microsoft sends a person's browser back to after they signed in here: one address for every agent of every company
 * (learn.microsoft.com/en-us/plugins/plugin-authentication-oauth, of 16 November 2026).
 */
export const MICROSOFT_RETURN = "https://teams.microsoft.com/api/platform/v1.0/oAuthRedirect";

/**
 * The tools the agent has: Purser's own reading tools (../../src/claude/mcp.ts READ_TOOLS), and ten of them, since Microsoft
 * says that answers can get worse above ten (learn.microsoft.com/en-us/plugins/overview-plugins, Limitations). The package names
 * them and the server answers no other to it.
 */
export const COPILOT_TOOLS = ["what_needs_attention", "list_invoices", "get_invoice", "pending_approvals", "explain_payment",
  "list_transactions", "spend_breakdown", "cash_position", "vat_summary", "cfo_policy"] as const;
