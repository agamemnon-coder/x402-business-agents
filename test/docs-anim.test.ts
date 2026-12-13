// The Markdown pages' animated SVGs (scripts/docs-anim.ts): drawn from their records, committed as drawn, small, with no
// script, and still for a reader who asks for reduced motion.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readmeInFull } from "../scripts/readme-in-full.js";
import { ANIM_DIR, LIVE_CODE, RING_ATTACKS, animations, defenceFigures, layersAlt, liveAlt } from "../scripts/docs-anim.js";
import { demoFigures } from "../scripts/readme-demo-svg.js";

describe("the docs' animations", () => {
  const drawn = animations();

  it("the committed files are the ones the script draws (npm run docs:anim)", () => {
    // Other animations may live beside these (another page's own, drawn by its own script); these must all be here.
    const there = readdirSync(ANIM_DIR);
    for (const name of Object.keys(drawn)) expect({ name, there: there.includes(name) }).toEqual({ name, there: true });
    for (const [name, svg] of Object.entries(drawn)) expect({ name, same: readFileSync(join(ANIM_DIR, name), "utf8") === svg }).toEqual({ name, same: true });
  });

  for (const [name, svg] of Object.entries(drawn)) it(`${name}: a light and a dark file, under 30 KB, no script, still under reduced motion, with a title`, () => {
    expect(name).toMatch(/-(light|dark)\.svg$/);
    expect(Object.keys(drawn)).toContain(name.replace(/-(light|dark)\.svg$/, (_, t: string) => `-${t === "light" ? "dark" : "light"}.svg`));
    expect(Buffer.byteLength(svg)).toBeLessThan(30 * 1024);
    expect(svg).not.toMatch(/<script|\son[a-z]+=|javascript:/i);
    expect(svg).toContain("@media (prefers-reduced-motion: reduce){*{animation:none!important}}");
    expect(svg).toMatch(/<title>[^<]+Test money only|<title>[^<]+not been pulled live/);
    expect(svg).toMatch(/role="img" aria-label="[^"]+"/);
  });

  it("the one-cent picture shows the /try samples' own amounts and hashes", () => {
    const paid = JSON.parse(readFileSync(new URL("../docs/proof/try-paid.json", import.meta.url), "utf8")) as { terms_sha256: string };
    const refused = JSON.parse(readFileSync(new URL("../docs/proof/try-refused.json", import.meta.url), "utf8")) as { asked: { sha256: string } };
    const svg = drawn["one-cent-light.svg"]!;
    expect(svg).toContain(`${paid.terms_sha256.slice(0, 8)}…${paid.terms_sha256.slice(-4)}`);
    expect(svg).toContain(`${refused.asked.sha256.slice(0, 8)}…${refused.asked.sha256.slice(-4)}`);
    expect(svg).toContain("EUR 1,850.00");
    expect(svg).toContain("EUR 1,850.0<tspan");
  });

  // 30 Nov, the owner asked for an animated "one payment's life" on the architecture and contributing docs: every figure
  // is the recorded /try walk's (scripts/readme-demo-svg.ts demoFigures), a <desc> tells the whole story in words, and the
  // refusal is drawn as a still (no animation needed to read it).
  it("one payment's life shows the recorded walk's own figures, with a title and a description", () => {
    const f = demoFigures();
    for (const theme of ["light", "dark"] as const) {
      const svg = drawn[`payment-life-${theme}.svg`]!;
      expect(svg).toMatch(/<title>[^<]+<\/title>\n<desc>[^<]+Test money only\.<\/desc>/);
      for (const s of [f.invoice.no, `${f.invoice.currency} ${f.invoice.amount}`, `${f.invoice.currency} ${f.refused.amount}`, f.limit, f.signed.slice(0, 8), f.refused.sent.slice(0, 8), f.paid.status, "Refused at the execution guard"])
        expect({ theme, s, there: svg.includes(s) }).toEqual({ theme, s, there: true });
      expect(svg).toContain(`Nothing paid: ${f.refused.transfersBefore} transfers before, ${f.refused.transfersAfter} after.`);
      expect(f.refused.transfersAfter).toBe(f.refused.transfersBefore);
    }
  });

  it("the emergency stop says what is tested and what is not, as the runbook does", () => {
    const runbook = readFileSync(new URL("../docs/runbook.md", import.meta.url), "utf8");
    expect(runbook).toContain("The full stop has not been pulled live end to end.");
    expect(runbook).toContain("`CARD_INACTIVE` checked live\non a single card");
    expect(drawn["emergency-stop-dark.svg"]).toContain("The full stop has not been pulled live end to end");
    expect(drawn["emergency-stop-dark.svg"]).toContain("CARD_INACTIVE checked live on a single card");
  });

  // 30 Nov 2026, the owner asked for "more beautiful, animated visuals of the architecture": the live system map and the
  // defence layers. Every figure is a record's, every code path a card names exists, and a <desc> tells it in words.
  const root = (p: string) => new URL(`../${p}`, import.meta.url);
  const proof = (f: string) => JSON.parse(readFileSync(root(`docs/proof/${f}`), "utf8")) as { terms_sha256: string; terms: { amount: string; invoice_no: string; vendor: string; method: string }; decision: { sent_sha256: string; changed: string[]; transfers_before: number; transfers_after: number }; asked?: { terms: { amount: string } } };
  const short = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;

  it("the live system map shows the /try proof files' own figures, names code that exists, and has a description", () => {
    const paid = proof("try-paid.json"), refused = proof("try-refused.json");
    expect(refused.decision.transfers_after).toBe(refused.decision.transfers_before);
    for (const theme of ["light", "dark"] as const) {
      const svg = drawn[`architecture-live-${theme}.svg`]!;
      expect(svg).toMatch(/<title>[^<]+Test money only\.<\/title>\n<desc>[^<]+Test money only\.<\/desc>/);
      for (const s of [short(paid.terms_sha256), short(refused.decision.sent_sha256), "EUR 1,850.00", "EUR 1,850.01", paid.terms.invoice_no.split(" · ")[0]!, paid.terms.vendor, `${paid.terms.method} payout`,
        `Refused: the ${refused.decision.changed.join(", ")} changed`, `transfers: ${refused.decision.transfers_before} before, ${refused.decision.transfers_after} after`,
        "E-mail inbox", "Upload", "Your AI over MCP", "Face ID", "Execution guard", "Ed25519 checkpoint", "audit.checkpoint", "cancel window"])
        expect({ theme, s, there: svg.includes(s) }).toEqual({ theme, s, there: true });
      expect(Number(refused.asked!.terms.amount) - Number(paid.terms.amount)).toBeCloseTo(0.01, 6);
      // Every card names real code, and the drawing names nothing else that looks like a path.
      for (const p of Object.values(LIVE_CODE)) expect({ p, there: existsSync(root(p)) }).toEqual({ p, there: true });
      for (const m of svg.matchAll(/\b((?:cloud\/)?src\/[\w/.-]*)/g)) expect({ p: m[1], named: (Object.values(LIVE_CODE) as string[]).includes(m[1]!) }).toEqual({ p: m[1], named: true });
      // What is not switched on is said so.
      expect(svg).toContain("no deployment has it yet");
      expect(Buffer.byteLength(svg)).toBeLessThan(25 * 1024);
    }
    // The code the map names does what the map says.
    expect(readFileSync(root("src/policy/hashFirst.ts"), "utf8")).toMatch(/export function hashFirst/);
    expect(readFileSync(root("cloud/src/alerts.ts"), "utf8")).toMatch(/export async function dispatchConfirmation/);
    expect(readFileSync(root("cloud/src/engine/checkpoints.ts"), "utf8")).toContain('"audit.checkpoint"');
    expect(readFileSync(root("src/policy/cooldownRule.ts"), "utf8")).toContain('COOLDOWN_CHOICES = ["0", "5", "10", "15", "30"]');
  });

  it("the defence layers count each layer's stops from docs/zero-trust/report.json, with one of its attacks", () => {
    const r = JSON.parse(readFileSync(root("docs/zero-trust/report.json"), "utf8")) as { attacks_run: number; attacks_stopped: number; attacks_where_money_moved: number; layer_list: { id: string; name: string }[]; attacks: { id: string; bypassed: string[]; breach: { name: string }[]; stopped_by: { layer: string } }[] };
    const f = defenceFigures();
    expect(f.layers.map((l) => l.id)).toEqual(r.layer_list.map((l) => l.id));
    expect(f.layers.reduce((s, l) => s + l.stopped, 0)).toBe(r.attacks_stopped);
    for (const theme of ["light", "dark"] as const) {
      const svg = drawn[`defence-layers-${theme}.svg`]!;
      expect(svg).toMatch(/<title>[^<]+Test money only\.<\/title>\n<desc>[^<]+Test money only\.<\/desc>/);
      expect(svg).toContain(`${r.attacks_run} attacks run, ${r.attacks_stopped} stopped; money moved in ${r.attacks_where_money_moved}.`);
      for (const l of r.layer_list) {
        const n = r.attacks.filter((a) => a.stopped_by.layer === l.id).length;
        expect({ l: l.id, row: svg.includes(`>${n}</text><text class="muted s"`) && svg.includes(esc(`${l.id} · ${l.name}`)) }).toEqual({ l: l.id, row: true });
      }
      expect(Buffer.byteLength(svg)).toBeLessThan(25 * 1024);
    }
    // Each ring's attack is stopped there and got past every layer outside it (L6's attacker holds the record itself).
    for (const [layer, id] of Object.entries(RING_ATTACKS)) {
      const a = r.attacks.find((x) => x.id === id)!;
      expect({ id, stopped: a.stopped_by.layer }).toEqual({ id, stopped: layer });
      const ids = r.layer_list.map((l) => l.id), outside = ids.slice(0, ids.indexOf(layer));
      if (layer === "L6") expect(a.breach.map((b) => b.name)).toContain("the database file");
      else expect({ id, bypassed: a.bypassed }).toEqual({ id, bypassed: outside });
    }
  });

  it("the docs show both, light and dark, with the alt text drawn from the same records", () => {
    const read = (p: string) => readFileSync(root(p), "utf8");
    const pic = (dir: string, name: string) => `<picture><source media="(prefers-color-scheme: dark)" srcset="${dir}${name}-dark.svg"><img src="${dir}${name}-light.svg" alt="`;
    for (const doc of ["docs/architecture.md", "docs/how-it-works.md"]) {
      const md = read(doc);
      expect(md).toContain(`${pic("assets/anim/", "architecture-live")}${liveAlt().replace(/"/g, "&quot;")}" width="100%"></picture>`);
      expect(md).toContain(`${pic("assets/anim/", "defence-layers")}${layersAlt().replace(/"/g, "&quot;")}" width="100%"></picture>`);
    }
    // In docs/architecture.md the live map is the first picture after the header.
    const arch = read("docs/architecture.md");
    expect(arch.indexOf("architecture-live-dark.svg")).toBeLessThan(arch.indexOf("## At a glance"));
    // 13 Dec 2026: the README shows its own architecture picture (scripts/readme-visuals.ts); the live map is in
    // docs/architecture.md and docs/how-it-works.md (above), the defence layers in docs/readme-in-full.md.
    expect(read("README.md")).toContain("docs/assets/readme/v2/architecture-dark.svg");
    expect(readmeInFull()).toContain(pic("docs/assets/anim/", "defence-layers"));
  });
});

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
