// The AI's guess of each pilot request is gone (15 Dec 2026, the owner: "the ai read guess is maybe pretty bad and
// should be removed"): no model reads a request, the owner's notice and /inbox carry no guess, and the guesses stored
// before are deleted with their table.
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH } from "../src/business/pilotRequest.js";
import { INBOX_PAGE } from "../src/servers/dashboard.js";
import { PilotDesk } from "../worker/src/pilotDesk.js";

const BASE = "https://kit11.example.workers.dev";

describe("a pilot request without an AI guess", () => {
  it("sends the owner the request's words only, lists no guess, and drops the guesses stored before", async () => {
    const db = new Database(":memory:");
    // A desk from before: its table of guesses, with one in it.
    db.exec("CREATE TABLE pilot_ai (ref TEXT PRIMARY KEY, kind TEXT NOT NULL, summary TEXT NOT NULL, personal INTEGER NOT NULL)");
    db.prepare("INSERT INTO pilot_ai VALUES (?, ?, ?, ?)").run("PR-OLDGUESS00", "individual", "A guess.", 0);
    const told: string[] = [];
    const d = new PilotDesk(sqlOver(db), { adminToken: "relay-token", log: () => {}, notify: async (n) => { told.push(`${n.subject}\n${n.text}`); return [{ channel: "ntfy", ok: true, status: 200, error: null }]; } });
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'pilot_ai'").all()).toEqual([]);
    const res = await d.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": "198.51.100.7" }, body: JSON.stringify({ name: "Ada Jansen", email: "ada@northwind.example", comments: "300 invoices a month" }) }));
    expect(res.status).toBe(201);
    expect(told).toHaveLength(1);
    expect(told[0]).not.toMatch(/AI read|a guess/i);
    const list = await (await d.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { headers: { "cf-connecting-ip": "192.0.2.10", authorization: "Bearer relay-token" } }))).json() as { requests: Record<string, unknown>[] };
    expect(list.requests).toHaveLength(1);
    expect(Object.keys(list.requests[0]!)).not.toContain("ai");
  });

  it("has no model binding, no reader and nothing in /inbox that shows a guess", () => {
    expect(readFileSync(new URL("../worker/wrangler.jsonc", import.meta.url), "utf8")).not.toMatch(/"ai"\s*:/);
    expect(readFileSync(new URL("../worker/src/index.ts", import.meta.url), "utf8")).not.toMatch(/pilotAi|\bread:/);
    expect(INBOX_PAGE).not.toMatch(/ib-ai|AI read|r\.ai\b/);
  });
});
