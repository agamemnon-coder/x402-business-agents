// A fake third-party finance MCP server (a bank's or a spend platform's), for the approval firewall's tests
// (test/mcp-firewall.test.ts). No network, test money: it records every call it receives, exactly as received
// (arguments and _meta), and answers from fixed made-up data. `failNext` makes the next call to a tool throw (an answer
// lost on the way) or answer isError (the upstream refused it).

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";

export interface ReceivedCall { name: string; arguments: Record<string, unknown> | undefined; meta: Record<string, unknown> | undefined }

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object" as const, properties, required });

export const FAKE_TOOLS: Tool[] = [
  { name: "get_balance", description: "The account's balances (test money).", inputSchema: obj({ currency: { type: "string" } }) },
  { name: "list_payments", description: "Recent payments.", inputSchema: obj({}) },
  { name: "create_transfer", description: "Send money to a beneficiary.", inputSchema: obj({ amount: { type: "string" }, currency: { type: "string" }, beneficiary_id: { type: "string" }, reference: { type: "string" } }, ["amount", "currency", "beneficiary_id"]),
    outputSchema: obj({ transfer_id: { type: "string" }, status: { type: "string" } }, ["transfer_id", "status"]) },
  { name: "add_beneficiary", description: "Add a payee.", inputSchema: obj({ name: { type: "string" }, iban: { type: "string" } }, ["name", "iban"]) },
  { name: "close_account", description: "Close an account.", inputSchema: obj({ account_id: { type: "string" } }) },
  { name: "balances", description: "A neutral name the upstream marks read only.", inputSchema: obj({}), annotations: { readOnlyHint: true } },
];

export class FakeFinanceMcp {
  readonly calls: ReceivedCall[] = [];
  private fail = new Map<string, "throw" | "error">();
  readonly server: Server;

  constructor() {
    this.server = new Server({ name: "fake-bank", version: "0.0.1" }, { capabilities: { tools: {} } });
    this.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: FAKE_TOOLS }));
    this.server.setRequestHandler(CallToolRequestSchema, (req) => {
      const { name, arguments: args, _meta } = req.params;
      this.calls.push({ name, arguments: args === undefined ? undefined : structuredClone(args), meta: _meta === undefined ? undefined : structuredClone(_meta as Record<string, unknown>) });
      const f = this.fail.get(name);
      this.fail.delete(name);
      if (f === "throw") throw new Error("upstream connection reset (test)");
      if (f === "error") return { content: [{ type: "text", text: "insufficient funds (test)" }], isError: true };
      if (name === "get_balance") return { content: [{ type: "text", text: "EUR 10,000.00 (test money)" }], structuredContent: { currency: "EUR", available: "10000.00" } };
      if (name === "create_transfer") return { content: [{ type: "text", text: "transfer tr_test_1 created" }], structuredContent: { transfer_id: "tr_test_1", status: "SUBMITTED" } };
      return { content: [{ type: "text", text: `${name} ok (test)` }] };
    });
  }

  failNext(tool: string, how: "throw" | "error"): void { this.fail.set(tool, how); }
  callsTo(tool: string): ReceivedCall[] { return this.calls.filter((c) => c.name === tool); }
}
