// A company's IP allowlist for its API keys (controls A8, 5 Dec 2026): optional; when an owner sets it, every call made
// with one of the company's keys (admin keys, sync keys, read keys, Claude connector tokens and the access tokens signed
// for them) must come from an address in it, and is refused otherwise (403 ip_not_allowed). Fail closed: when it is set,
// a call without a readable address (no cf-connecting-ip, or one that is not an address), or a list that cannot be read
// or parsed, is refused too. Sessions (a person signed in with a passkey) are not held to it: a person signs in from
// wherever they are, with their passkey.
//
// Set by a signed-in owner with a fresh passkey assertion only (POST /v1/security/ip-allowlist; ./stepUp.ts
// SESSION_ONLY_ROUTES, ASSERTION_ROUTES): a key cannot widen the network it may call from. Each change is a security
// event every owner reads, and goes to the alert webhook. The address is Cloudflare's cf-connecting-ip, which its edge
// sets and overwrites (docs/cloud.md: behind any other proxy this header must not be trusted).
// Every query carries the tenant id (./tenant.ts TenantDb).

import { z } from "zod";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

/** How many ranges a company may list. */
export const MAX_RANGES = 50;

export class NetworkRefused extends Error {
  constructor(readonly status: 400 | 403, readonly code: string, message: string) { super(message); this.name = "NetworkRefused"; }
}

interface Range { bits: number; prefix: number; value: bigint; text: string }

function v4(s: string): bigint | null {
  const parts = s.split(".");
  if (parts.length !== 4) return null;
  let n = 0n;
  for (const p of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(p) || Number(p) > 255) return null;
    n = (n << 8n) | BigInt(p);
  }
  return n;
}

function v6(s: string): bigint | null {
  if (!/^[0-9a-fA-F:.]+$/.test(s) || s.length > 45) return null;
  let head = s, tail = "";
  const dbl = s.indexOf("::");
  if (dbl >= 0) {
    if (s.indexOf("::", dbl + 1) >= 0) return null;
    head = s.slice(0, dbl); tail = s.slice(dbl + 2);
  }
  const split = (x: string): string[] | null => {
    if (x === "") return [];
    const g = x.split(":");
    const out: string[] = [];
    for (let i = 0; i < g.length; i++) {
      const p = g[i]!;
      // An embedded IPv4 address (::ffff:192.0.2.1) as the last two groups.
      if (i === g.length - 1 && p.includes(".")) {
        const four = v4(p);
        if (four === null) return null;
        out.push(((four >> 16n) & 0xffffn).toString(16), (four & 0xffffn).toString(16));
      } else if (/^[0-9a-fA-F]{1,4}$/.test(p)) out.push(p);
      else return null;
    }
    return out;
  };
  const h = split(head), t = split(tail);
  if (!h || !t) return null;
  const missing = 8 - h.length - t.length;
  if (dbl >= 0 ? missing < 1 : missing !== 0) return null;
  const groups = [...h, ...Array<string>(dbl >= 0 ? missing : 0).fill("0"), ...t];
  let n = 0n;
  for (const g of groups) n = (n << 16n) | BigInt(`0x${g}`);
  return n;
}

/** An address as a number and its family (32 or 128 bits); null for anything that is not one. IPv4-mapped IPv6 reads as IPv4. */
export function parseAddress(s: string): { bits: 32 | 128; value: bigint } | null {
  const t = s.trim();
  const four = v4(t);
  if (four !== null) return { bits: 32, value: four };
  const six = v6(t);
  if (six === null) return null;
  if (six >> 32n === 0xffffn) return { bits: 32, value: six & 0xffffffffn };
  return { bits: 128, value: six };
}

/** A range: an address with an optional /prefix (a bare address is /32 or /128). Throws NetworkRefused on a bad one. */
export function parseRange(text: string): Range {
  const t = text.trim();
  const m = /^([^/]+)(?:\/(\d{1,3}))?$/.exec(t);
  const a = m ? parseAddress(m[1]!) : null;
  if (!m || !a) throw new NetworkRefused(400, "bad_ip_range", `not an IP address or CIDR range: ${t.slice(0, 60)}`);
  const prefix = m[2] === undefined ? a.bits : Number(m[2]);
  if (prefix > a.bits) throw new NetworkRefused(400, "bad_ip_range", `a /${prefix} is longer than the address: ${t.slice(0, 60)}`);
  // A range wider than a /8 (IPv4) or a /32 (IPv6) is not an allowlist: refused, so "0.0.0.0/0" cannot switch it off quietly.
  if (prefix < (a.bits === 32 ? 8 : 32)) throw new NetworkRefused(400, "ip_range_too_wide", `a range wider than /${a.bits === 32 ? 8 : 32} allows nearly everyone; list your own networks: ${t.slice(0, 60)}`);
  const mask = ((1n << BigInt(prefix)) - 1n) << BigInt(a.bits - prefix);
  return { bits: a.bits, prefix, value: a.value & mask, text: `${m[1]!.trim()}/${prefix}` };
}

/** Whether the address is in one of the ranges. */
export function inRanges(address: string, ranges: readonly Range[]): boolean {
  const a = parseAddress(address);
  if (!a) return false;
  return ranges.some((r) => {
    if (r.bits !== a.bits) return false;
    const mask = ((1n << BigInt(r.prefix)) - 1n) << BigInt(r.bits - r.prefix);
    return (a.value & mask) === r.value;
  });
}

export const AllowlistBody = z.object({ cidrs: z.array(z.string().min(1).max(60)).max(MAX_RANGES) }).strict();

interface Row { id: string; cidrs: string; updated_at: string; updated_by: string }

/** The company's list as set ([] when none is). Throws when the stored list cannot be read: the caller fails closed. */
export async function keyAllowlist(sql: Sql, tenantId: string): Promise<{ cidrs: string[]; updated_at: string | null; updated_by: string | null }> {
  let r: Row | null;
  try {
    r = await new TenantDb(sql, tenantId).one<Row>("key_ip_allowlist", { id: "main" });
  } catch (e) {
    // A database made before the table existed (ensureSchema adds it on first use): no company has a list there.
    if (e instanceof Error && /no such table/i.test(e.message)) return { cidrs: [], updated_at: null, updated_by: null };
    throw e;
  }
  if (!r) return { cidrs: [], updated_at: null, updated_by: null };
  const cidrs = JSON.parse(r.cidrs) as unknown;
  if (!Array.isArray(cidrs) || cidrs.some((x) => typeof x !== "string")) throw new Error("the stored IP allowlist is not a list of ranges");
  return { cidrs: cidrs as string[], updated_at: r.updated_at, updated_by: r.updated_by };
}

/** A range as the list keeps it. */
export const normalRange = (cidr: string): string => parseRange(cidr).text;

/** Sets (or, with [], clears) the list; every range is checked first and stored in its normal form. */
export async function setKeyAllowlist(sql: Sql, tenantId: string, cidrs: string[], by: string, now: Date): Promise<{ cidrs: string[] }> {
  const ranges = [...new Set(cidrs.map((c) => parseRange(c).text))];
  const db = new TenantDb(sql, tenantId);
  const iso = now.toISOString();
  const had = await db.one("key_ip_allowlist", { id: "main" });
  await db.apply([had ? db.update("key_ip_allowlist", { id: "main" }, { cidrs: JSON.stringify(ranges), updated_at: iso, updated_by: by })
    : db.insert("key_ip_allowlist", { id: "main", cidrs: JSON.stringify(ranges), updated_at: iso, updated_by: by })]);
  return { cidrs: ranges };
}

/**
 * The gate the router runs on every call made with one of the company's keys. Nothing when the company set no list;
 * otherwise the caller's address must be in it. Fail closed: no address, a bad one, or a list that cannot be read.
 */
export async function requireKeyNetwork(sql: Sql, tenantId: string, address: string | null): Promise<void> {
  let list: string[];
  try {
    list = (await keyAllowlist(sql, tenantId)).cidrs;
  } catch {
    throw new NetworkRefused(403, "ip_allowlist_unreadable", "this company's IP allowlist for API keys cannot be read: key calls are refused until an owner sets it again");
  }
  if (!list.length) return;
  let ranges: Range[];
  try { ranges = list.map(parseRange); } catch {
    throw new NetworkRefused(403, "ip_allowlist_unreadable", "this company's IP allowlist for API keys holds a range that is not one: key calls are refused until an owner sets it again");
  }
  if (!address || !parseAddress(address)) throw new NetworkRefused(403, "ip_not_allowed", "this company allows its API keys from listed networks only, and this call's address is unknown");
  if (!inRanges(address, ranges)) throw new NetworkRefused(403, "ip_not_allowed", "this company allows its API keys from listed networks only; this address is not one of them (an owner sets them: POST /v1/security/ip-allowlist)");
}
