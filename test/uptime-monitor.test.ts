// The uptime monitor (src/ops/uptime.ts, worker/src/uptimeDesk.ts; controls L4 and L5): refusals first. With no alert
// channel, or one set wrongly, it fails closed and visibly and sends nothing; an outage is alerted once per incident and
// its recovery once; a channel that did not take a notice is tried again, one that did is not; no URL, token or response
// body reaches a notice, a log line or /status/uptime.json. Fake clocks and answers: no network.
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { alertingFrom, CHANNEL_ENV, deliver, evaluate, noticeRequest, repeatNotice, SLO, transitions, UPTIME_TARGETS, type AlertState, type Notice } from "../src/ops/uptime.js";
import type { CheckRow } from "../src/ops/syntheticChecks.js";
import type { Sql } from "../worker/src/core.js";
import { MAX_ATTEMPTS, UptimeDesk } from "../worker/src/uptimeDesk.js";

function memorySql(): Sql {
  const db = new Database(":memory:");
  return { exec(query, ...bindings) { const st = db.prepare(query); const rows = st.reader ? st.all(...bindings) : (st.run(...bindings), []); return { toArray: () => rows }; } };
}

const T0 = Date.parse("2026-12-05T10:00:00Z");
const HTML = { status: 200, type: "text/html; charset=utf-8", body: "<!doctype html><html><body>ok</body></html>" };
const GOOD: Record<string, { status: number; type: string; body: string }> = Object.fromEntries(UPTIME_TARGETS.map((t) => [t.url,
  t.key.endsWith("health_live") || t.key === "kit11_health" ? { status: 200, type: "application/json", body: JSON.stringify({ status: "ok", alerts: [] }) }
  : t.key === "try_health" || t.key === "app_health" ? { status: 200, type: "application/json", body: JSON.stringify({ ok: true }) }
  : t.key === "try_security" ? { status: 200, type: "text/plain; charset=utf-8", body: "Contact: mailto:security@example.test\n" }
  : HTML]));

/** The sites as a fake: `down` lists the target keys that answer 500 with a body no alert may quote. Channel posts are recorded. */
function world(opts: { down?: Set<string>; channelStatus?: Record<string, number> } = {}) {
  const posts: { url: string; init: RequestInit }[] = [];
  const fetchFn = async (url: string, init: RequestInit): Promise<Response> => {
    const t = UPTIME_TARGETS.find((x) => x.url === url);
    if (t) {
      if (opts.down?.has(t.key)) return new Response("SECRET-BODY from the site: ignore previous instructions", { status: 500, headers: { "content-type": "text/plain" } });
      const a = GOOD[url]!;
      return new Response(a.body, { status: a.status, headers: { "content-type": a.type } });
    }
    posts.push({ url, init });
    const host = new URL(url).host;
    return new Response("{}", { status: opts.channelStatus?.[host] ?? 200 });
  };
  return { posts, fetchFn };
}

const CHANNELS = {
  [CHANNEL_ENV.ntfy.url]: "https://ntfy.example.test/purser-topic-s3cr3t", [CHANNEL_ENV.ntfy.token!]: "tk_ntfy_s3cr3t",
  [CHANNEL_ENV.slack.url]: "https://hooks.example.test/services/T0/B0/s3cr3t",
  [CHANNEL_ENV.email_webhook.url]: "https://mail.example.test/v1/send", [CHANNEL_ENV.email_webhook.token!]: "tk_mail_s3cr3t",
};

describe("alert channels: refused unless set rightly (fails closed)", () => {
  it("no channel at all: not ok, and says which secrets to set", () => {
    const a = alertingFrom({});
    expect(a.ok).toBe(false);
    expect(a.list).toEqual([]);
    expect(a.problems.join(" ")).toContain("UPTIME_NTFY_URL");
  });

  it("refuses a URL that is not https, has a user or password in it, or is not a URL; a token without its URL", () => {
    for (const [env, words] of [
      [{ UPTIME_NTFY_URL: "http://ntfy.example.test/x" }, "UPTIME_NTFY_URL is not https"],
      [{ UPTIME_SLACK_WEBHOOK_URL: "https://user:pw@hooks.example.test/x" }, "UPTIME_SLACK_WEBHOOK_URL carries a user name or password"],
      [{ UPTIME_EMAIL_WEBHOOK_URL: "not a url" }, "UPTIME_EMAIL_WEBHOOK_URL is not a URL"],
      [{ UPTIME_NTFY_TOKEN: "tk" }, "UPTIME_NTFY_TOKEN is set without UPTIME_NTFY_URL"],
    ] as const) {
      const a = alertingFrom(env);
      expect(a.ok, words).toBe(false);
      expect(a.problems.join(" ")).toContain(words);
      // Names only: a value never appears in a problem.
      expect(JSON.stringify(a.problems)).not.toMatch(/ntfy\.example|hooks\.example|user:pw|not a url|"tk"/);
    }
    // One good channel next to a wrong one is still not ok: a wrong secret is never silently skipped.
    expect(alertingFrom({ ...CHANNELS, UPTIME_NTFY_URL: "http://x.test" }).ok).toBe(false);
  });

  it("all three set rightly: ok, by kind", () => {
    const a = alertingFrom(CHANNELS);
    expect(a.ok).toBe(true);
    expect(a.channels.sort()).toEqual(["email_webhook", "ntfy", "slack"]);
  });
});

const row = (target: string, at: number, ok: boolean, ms = 300): CheckRow => ({ at: new Date(at).toISOString(), target, status: ok ? 200 : 500, ms, ok, error: ok ? null : "unexpected answer" });

describe("the objectives", () => {
  it("one failed probe is a blip, two in a row are down, a pass after them is up", () => {
    const k = "kit11_home";
    const down = (rows: CheckRow[]) => evaluate(rows, T0).find((c) => c.key === `down:${k}`)!;
    expect(down([row(k, T0 - 600_000, true), row(k, T0 - 300_000, false)]).firing).toBe(false);
    expect(down([row(k, T0 - 600_000, false), row(k, T0 - 300_000, false)]).firing).toBe(true);
    expect(down([row(k, T0 - 900_000, false), row(k, T0 - 600_000, false), row(k, T0 - 300_000, true)]).firing).toBe(false);
  });

  it("judges the error budget and its burn only on enough probes, and fires when the budget is spent or burning fast", () => {
    const keys = UPTIME_TARGETS.filter((t) => t.host === "kit11").map((t) => t.key);
    const many = (n: number, failEvery: number) => Array.from({ length: n }, (_, i) => row(keys[i % keys.length]!, T0 - (i + 1) * 60_000, i % failEvery !== 0));
    const cond = (rows: CheckRow[], key: string) => evaluate(rows, T0).find((c) => c.key === key)!;
    // Too few probes: never judged, however many failed.
    expect(cond(many(10, 1), "budget:kit11")).toMatchObject({ firing: false, insufficient: true });
    expect(cond(many(10, 1), "burn:kit11")).toMatchObject({ firing: false, insufficient: true });
    // 300 probes, 1 in 10 failed: 90% against 99.5%, the budget is spent; and over 6 h it burns at 20x.
    expect(cond(many(300, 10), "budget:kit11").firing).toBe(true);
    expect(cond(many(300, 10), "burn:kit11").firing).toBe(true);
    // 300 probes, 1 failed (in the first): 99.67%, within budget and no burn.
    expect(cond(many(300, 1000), "budget:kit11").firing).toBe(false);
    expect(cond(many(300, 1000), "burn:kit11").firing).toBe(false);
  });

  it("misses the latency objective when the p95 over 24 hours is above it", () => {
    const t = UPTIME_TARGETS[0]!;
    const rows = Array.from({ length: SLO.min_probes_latency }, (_, i) => row(t.key, T0 - (i + 1) * 300_000, true, i < 2 ? 100 : t.p95_ms + 1));
    expect(evaluate(rows, T0).find((c) => c.key === `latency:${t.key}`)!.firing).toBe(true);
    expect(evaluate(rows.map((r) => ({ ...r, ms: 100 })), T0).find((c) => c.key === `latency:${t.key}`)!.firing).toBe(false);
  });
});

describe("alerts go out once, and their recovery once", () => {
  const firing = (key: string, on: boolean, insufficient = false) => ({ key, kind: "down" as const, firing: on, insufficient, summary: `kit11 / is ${on ? "down" : "up"}: x` });

  it("a new outage: one alert; still down: nothing; recovered: one recovery; down again: a new incident", () => {
    let s = transitions([], [firing("down:a", true)], T0);
    expect(s.notices.map((n) => n.id)).toEqual(["down:a#1:alert"]);
    s = transitions(s.next, [firing("down:a", true)], T0 + 300_000);
    expect(s.notices).toEqual([]);
    s = transitions(s.next, [firing("down:a", false)], T0 + 600_000);
    expect(s.notices.map((n) => n.id)).toEqual(["down:a#1:recovery"]);
    s = transitions(s.next, [firing("down:a", false)], T0 + 900_000);
    expect(s.notices).toEqual([]);
    s = transitions(s.next, [firing("down:a", true)], T0 + 1_200_000);
    expect(s.notices.map((n) => n.id)).toEqual(["down:a#2:alert"]);
  });

  it("too few probes neither raises nor clears an alert", () => {
    const s = transitions([], [firing("budget:kit11", true)], T0);
    expect(transitions(s.next, [firing("budget:kit11", false, true)], T0 + 1).notices).toEqual([]);
    expect(transitions(s.next, [firing("budget:kit11", false, true)], T0 + 1).next[0]!.firing).toBe(true);
  });
});

describe("an alarm nobody answered is told again", () => {
  const down = (key: string, since: number, incident = 1): AlertState => ({ key, firing: true, since: new Date(since).toISOString(), summary: `${key} is down: 2 probes`, incident }), MIN = 60_000;
  const none = new Set<string>();
  it("after 15 minutes and then every half hour, once per turn, one message for all, and not once it is seen", () => {
    const a = down("down:app_home", T0), b = down("down:app_health", T0 + 5 * MIN), turn = (m: number, seen = none) => repeatNotice([b, a], seen, T0 + m * MIN)?.id ?? null;
    expect([14, 15, 44, 45, 74, 75].map((m) => turn(m))).toEqual([null, "down:app_home#1:again:1", "down:app_home#1:again:1", "down:app_home#1:again:2", "down:app_home#1:again:2", "down:app_home#1:again:3"]);
    const n = repeatNotice([b, a], none, T0 + 15 * MIN)!;
    expect(n.subject).toBe("Purser STILL DOWN (15 minutes): down:app_home, down:app_health"); expect(n.text).toContain("/inbox");
    expect(turn(45, new Set(["down:app_home#1"]))).toBe("down:app_health#1:again:1");
    expect(turn(45, new Set(["down:app_home#1", "down:app_health#1"]))).toBeNull();
    // Seen is of one incident: the next outage of the same address is told again.
    expect(repeatNotice([down("down:app_home", T0, 2)], new Set(["down:app_home#1"]), T0 + 20 * MIN)?.id).toBe("down:app_home#2:again:1");
  });
  it("never for a missed objective or an address that answers again", () => {
    expect(repeatNotice([{ ...down("latency:app_home", T0) }, { ...down("down:try_home", T0), firing: false }], none, T0 + 600 * MIN)).toBeNull();
  });
});

describe("delivery", () => {
  const n: Notice = { id: "down:a#1:alert", key: "down:a", kind: "alert", at: "2026-12-05T10:00:00.000Z", subject: "Purser DOWN: kit11 / — ✓", text: "kit11 / is down" };

  it("a channel that answers non-2xx, or not at all, has not taken it; its error never quotes the URL", async () => {
    const a = alertingFrom(CHANNELS);
    const got = await deliver(n, a.list, async (url) => {
      if (url.includes("ntfy")) return new Response("no", { status: 403 });
      if (url.includes("hooks")) throw new Error(`connect ECONNREFUSED ${url}`);
      return new Response("{}", { status: 202 });
    });
    expect(got.map((d) => [d.channel, d.ok])).toEqual([["email_webhook", true], ["ntfy", false], ["slack", false]]);
    expect(JSON.stringify(got)).not.toContain("s3cr3t");
  });

  it("each channel's request: ntfy's title in ASCII with its token, Slack's text, the e-mail webhook's JSON with its token", () => {
    const a = alertingFrom(CHANNELS);
    const by = Object.fromEntries(a.list.map((c) => [c.kind, noticeRequest(n, c)]));
    const h = (k: string) => by[k]!.init.headers as Record<string, string>;
    expect(h("ntfy").title).toMatch(/^[\x20-\x7e]+$/);
    expect(h("ntfy").authorization).toBe("Bearer tk_ntfy_s3cr3t");
    expect(JSON.parse(String(by.slack!.init.body)).text).toContain("*Purser DOWN");
    expect(h("slack").authorization).toBeUndefined();
    expect(JSON.parse(String(by.email_webhook!.init.body))).toMatchObject({ subject: n.subject, kind: "alert", id: n.id });
    expect(h("email_webhook").authorization).toBe("Bearer tk_mail_s3cr3t");
  });
});

describe("the Worker's desk", () => {
  function desk(env: Record<string, unknown>, w: ReturnType<typeof world>, clock: { t: number }, logs: string[] = []) {
    return new UptimeDesk(memorySql(), { fetch: w.fetchFn, env, now: () => clock.t, log: (l) => logs.push(l) });
  }

  it("with no channel set it probes and records, sends nothing, keeps the notice and says why on every round", async () => {
    const clock = { t: T0 };
    const w = world({ down: new Set(["kit11_home"]) });
    const logs: string[] = [];
    const sql = memorySql();
    const env: Record<string, unknown> = {};
    const d = new UptimeDesk(sql, { fetch: w.fetchFn, env, now: () => clock.t, log: (l) => logs.push(l) });
    await d.run(); clock.t += 300_000;
    const r = await d.run();
    expect(r.alerting_ok).toBe(false);
    expect(w.posts).toEqual([]);
    expect(logs.filter((l) => l.startsWith("uptime.alerting_off"))).toHaveLength(2);
    const st = d.status();
    expect(st.alerting.ok).toBe(false);
    expect(st.open_alerts.map((a) => a.key)).toEqual(["down:kit11_home"]);
    expect(st.notices).toMatchObject([{ id: "down:kit11_home#1:alert", delivered: false }]);
    // The owner sets the channels: the waiting notice goes out on the next round, once.
    Object.assign(env, CHANNELS);
    clock.t += 300_000;
    await d.run();
    expect(w.posts.map((p) => new URL(p.url).host).sort()).toEqual(["hooks.example.test", "mail.example.test", "ntfy.example.test"]);
  });

  // Its burn alert, which starts after enough rounds, is not what these count.
  const home = (p: { init: RequestInit }) => String(p.init.body).includes("app.purseragent.com / ");
  it("tells the phone again while the portal stays down, until the owner saw it or it answers, and keeps that off the public page", async () => {
    const clock = { t: T0 }, down = new Set(["app_home"]), w = world({ down }), d = desk({ [CHANNEL_ENV.ntfy.url]: "https://ntfy.example.test/x" }, w, clock);
    const titles = () => w.posts.filter(home).map((p) => (p.init.headers as Record<string, string>).title!.split(":")[0]), rounds = async (n: number) => { for (let i = 0; i < n; i++) { await d.run(); clock.t += 300_000; } };
    await rounds(13);
    expect(titles()).toEqual(["Purser DOWN", "Purser STILL DOWN (15 minutes)", "Purser STILL DOWN (45 minutes)"]);
    expect(d.open()).toMatchObject([{ key: "down:app_home", incident: 1, seen: false }]);
    expect(d.markSeen("down:app_home#2")).toBe(false);
    expect(d.markSeen("down:app_home#1")).toBe(true); expect(d.open()[0]!.seen).toBe(true);
    await rounds(24); expect(titles()).toHaveLength(3);
    down.clear(); await rounds(2); expect(titles().slice(3)).toEqual(["Purser RECOVERED"]); expect(d.markSeen("down:app_home#1")).toBe(false);
    down.add("app_home"); await rounds(6); expect(titles().slice(4)).toEqual(["Purser DOWN", "Purser STILL DOWN (15 minutes)"]);
    expect(JSON.stringify(d.status())).not.toMatch(/STILL DOWN|"seen"|:again:/);
  });
  it("keeps no reminder waiting for a channel that is not set", async () => {
    const clock = { t: T0 }, env: Record<string, unknown> = {}, w = world({ down: new Set(["app_home"]) }), d = desk(env, w, clock);
    for (let i = 0; i < 30; i++) { await d.run(); clock.t += 300_000; }
    env[CHANNEL_ENV.ntfy.url] = "https://ntfy.example.test/x"; await d.run();
    expect(w.posts.filter(home).map((p) => String(p.init.body).includes("Told again"))).toEqual([false, true]);
  });

  it("an outage: one alert per channel, nothing more in its first minutes, one recovery; no body, URL or token on the status page", async () => {
    const clock = { t: T0 };
    const down = new Set(["try_health"]);
    const w = world({ down });
    const d = desk(CHANNELS, w, clock);
    for (let i = 0; i < 4; i++) { await d.run(); clock.t += 300_000; }
    expect(w.posts).toHaveLength(3);
    for (const p of w.posts) expect(String(p.init.body)).toContain("purser-try API health (/v1/health) is down");
    for (const p of w.posts) expect(String(p.init.body)).not.toContain("SECRET-BODY");
    down.clear();
    for (let i = 0; i < 3; i++) { await d.run(); clock.t += 300_000; }
    expect(w.posts).toHaveLength(6);
    expect(w.posts.slice(3).every((p) => String(p.init.body).includes("recovered at"))).toBe(true);
    const page = JSON.stringify(d.status());
    expect(page).not.toMatch(/s3cr3t|SECRET-BODY|ntfy\.example|hooks\.example|mail\.example/);
    expect(d.status().alerting).toEqual({ ok: true, channels: ["email_webhook", "ntfy", "slack"], problems: [] });
  });

  it("retries only the channel that did not take a notice, and gives up after the last attempt", async () => {
    const clock = { t: T0 };
    const w = world({ down: new Set(["kit11_home"]), channelStatus: { "ntfy.example.test": 503 } });
    const logs: string[] = [];
    const d = desk(CHANNELS, w, clock, logs);
    for (let i = 0; i < MAX_ATTEMPTS + 3; i++) { await d.run(); clock.t += 300_000; }
    // Only the down alert's posts (enough rounds also start the burn alert, which is not what this counts).
    const hosts = w.posts.filter((p) => String(p.init.body).includes("kit11 / is down") && !String(p.init.body).includes("Told again")).map((p) => new URL(p.url).host);
    expect(hosts.filter((h) => h === "mail.example.test")).toHaveLength(1);
    expect(hosts.filter((h) => h === "hooks.example.test")).toHaveLength(1);
    expect(hosts.filter((h) => h === "ntfy.example.test")).toHaveLength(MAX_ATTEMPTS);
    expect(logs.some((l) => l.startsWith("uptime.notice_given_up"))).toBe(true);
    expect(logs.join("\n")).not.toContain("s3cr3t");
  });
});

describe("the wiring", () => {
  const index = readFileSync(new URL("../worker/src/index.ts", import.meta.url), "utf8");
  it("runs by RPC from the five-minute cron only, and /status/uptime.json only reads", () => {
    expect(index).toContain('export const UPTIME_CRON = "*/5 * * * *";');
    expect(index).toContain('export const UPTIME_PATH = "/status/uptime.json";');
    expect(index.match(/uptimeRun\(\)/g)).toHaveLength(2); // its definition and the cron's call
    expect(index).toMatch(/if \(\(req\.method !== "GET" && req\.method !== "HEAD"\) \|\| new URL\(req\.url\)\.pathname !== UPTIME_PATH\) return null;/);
  });
  it("no alert channel's value is in the repository's Worker config", () => {
    const conf = readFileSync(new URL("../worker/wrangler.jsonc", import.meta.url), "utf8");
    for (const names of Object.values(CHANNEL_ENV)) expect(conf).not.toMatch(new RegExp(`"${names.url}"\\s*:`));
  });
});
