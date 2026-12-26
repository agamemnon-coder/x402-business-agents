// Mail sent on to a company's Purser address (P18-014, 26 December). The first input byte picks the reader:
//   0  which company an address belongs to (cloud/src/mail.ts slugOf);
//   1  Gmail's forwarding code, read from a message anyone can send (forwardingConfirmation): the sender, then the mail;
//   2  Cloudflare's own answers when a company's address is made (cloud/src/mailRoute.ts): the list, then the reply.
// Findings: anything thrown; a pass over 2 s; an address given to a company of another domain; a code that is not digits, or
// one taken from a sender that is not Google; an address said to be routed that no rule and no answer of Cloudflare
// carries; the token in what is said back, or sent anywhere but Cloudflare's API.
import { forwardingConfirmation, slugOf } from "../../cloud/src/mail.js";
import { routeMailFor } from "../../cloud/src/mailRoute.js";
import { fields, Finding, only } from "./util.js";

/** How many inputs each reader read whole. */
export const read = { address: 0, code: 0, routed: 0 };

const DOMAIN = "in.purser.example", TOKEN = "token-that-stays-here";
const CFG = { token: TOKEN, zoneId: "0123456789abcdef0123456789abcdef", domain: DOMAIN, worker: "purser-cloud" };

export async function fuzz(data: Buffer): Promise<void> {
  if (!data.length) return;
  const b = data.subarray(1);
  switch (data[0]! % 3) {
    case 0: {
      const address = b.toString("utf8"), slug = only("slugOf", [], () => slugOf(address, DOMAIN)) ?? null;
      if (slug === null) return;
      read.address++;
      if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) throw new Finding(`an address was given to ${JSON.stringify(slug)}`);
      const at = address.trim().toLowerCase();
      if (!at.endsWith(`@${DOMAIN}`) || !at.startsWith(slug) || at.split("@").length !== 2) throw new Finding("an address of another domain was given to a company");
      return;
    }
    case 1: {
      const [from, raw] = fields(b, 2) as [Buffer, Buffer];
      const c = only("forwardingConfirmation", [], () => forwardingConfirmation(raw, from.toString("utf8")));
      if (!c) return;
      read.code++;
      if (!/^\d{6,12}$/.test(c.code) || !/^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,190}$/.test(c.gmail)) throw new Finding("a code or an address of another shape was taken");
      if (from.toString("utf8").trim().toLowerCase() !== "forwarding-noreply@google.com") throw new Finding("a code was taken from another sender");
      return;
    }
    default: {
      const [list, reply] = fields(b, 2).map((x) => x.toString("utf8")) as [string, string];
      const asked: string[] = [];
      const out = async (url: string, init: RequestInit) => {
        asked.push(init.method ?? "GET");
        if (!url.startsWith("https://api.cloudflare.com/client/v4/zones/")) throw new Finding("the token went to another address");
        return new Response(init.method === "POST" ? reply : list);
      };
      let r: Awaited<ReturnType<typeof routeMailFor>>;
      try { r = await routeMailFor(out, CFG, "acme-bv"); } catch (e) { throw e instanceof Finding ? e : new Finding("routeMailFor threw", e); }
      if (JSON.stringify(r).includes(TOKEN)) throw new Finding("the token is in what is said back");
      if (asked.length > 21) throw new Finding(`${asked.length} calls for one address`);
      if (!r.routed) return;
      read.routed++;
      if (r.created !== asked.includes("POST")) throw new Finding("a rule said to be made was not asked for");
      if (!r.created && !(list.includes("purser-cloud") && /acme-bv@/i.test(list))) throw new Finding("an address was said to be routed by a rule that does not carry it");
    }
  }
}
