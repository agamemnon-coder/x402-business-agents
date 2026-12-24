// The route that telling people adds (./alerts.ts has the rest): an owner sends a test to one alert target. Nothing here
// approves, pays or reads an answer from a chat: Purser takes no updates from one.

import { testTarget } from "./alerts.js";
import { AuthError, type Caller } from "./auth.js";
import { sendEnv, type TellEnv } from "./businessEvents.js";

export interface MessageCtx { params: string[]; now: Date; caller: Caller | null; env: TellEnv }
export interface MessageRoute<C extends MessageCtx> { method: "POST"; path: string; summary: string; need: "admin"; run: (c: C) => Promise<Response> }

export function messageRoutes<C extends MessageCtx>(kit: { json(status: number, body: unknown): Response }): MessageRoute<C>[] {
  return [
    { method: "POST", path: "/v1/alerts/targets/{id}/test", summary: "Send one test message to an alert target now, so the owner sees it arrive: { delivered, status } (what the product answered; 0 when nothing answered). It names no company and no payment, so it also goes to a target that still waits out its first day. A signed-in owner, never a key; at most 10 an hour for one target. A test that works switches a target that was off back on.", need: "admin", run: async (c) => {
      if (c.caller!.kind !== "session" || c.caller!.role !== "owner") throw new AuthError(403, "only a signed-in owner sends a test to someone's alerts");
      return kit.json(200, await testTarget(sendEnv(c.env, c.caller!.tenantId, c.now), c.params[0]!));
    } },
  ];
}
