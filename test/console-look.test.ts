// How the portal looks (21 Dec 2026; cloud/src/consoleLook.ts): one palette whose words pass AA by day and by night, one
// scale of type, no decoration, and colour only with a job. And the Overview's passports and post-quantum figures
// (cloud/src/consoleOverviewPlus.ts ovTrust): no figure that the routes do not answer.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { CONSOLE_LOOK, flatten, PALETTE, REFUSED } from "../cloud/src/consoleLook.js";
import { OVERVIEW_PLUS_JS } from "../cloud/src/consoleOverviewPlus.js";
import { MESSAGES } from "../src/ui/i18n.js";

const html = consolePage("n0nce", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });
const style = /<style nonce="n0nce">([\s\S]*?)<\/style>/.exec(html)![1]!;
/** WCAG's relative luminance and contrast. */
const lum = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i]!, 0);
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number]; return (x + 0.05) / (y + 0.05); };

describe("the colours", () => {
  it.each(["light", "dark"] as const)("pass AA for every pair of words on a ground (%s)", (theme) => {
    const p = PALETTE[theme];
    for (const ground of [p.bg, p.surface, p.sunken]) for (const word of ["text", "muted", "accent", "ok", "warn"] as const)
      expect(contrast(p[word], ground), `${theme} ${word} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(p["on-accent"], p.accent)).toBeGreaterThanOrEqual(4.5);
    // A chart's series need 3:1 against the card they are drawn on (WCAG 1.4.11).
    for (const s of [p.ser1, p.ser2]) expect(contrast(s, p.surface), `${theme} ${s}`).toBeGreaterThanOrEqual(3);
  });
  it.each(["light", "dark"] as const)("draw the edge of a field and of a switch at 3 to 1 on every ground, and the fields use it (WCAG 1.4.11, %s)", (theme) => {
    const p = PALETTE[theme];
    for (const ground of [p.bg, p.surface, p.sunken]) expect(contrast(p.edge, ground), `${theme} edge on ${ground}`).toBeGreaterThanOrEqual(3);
    // The line between two rows is not one a person has to see to use something: it would not do for a field.
    expect(contrast(p.border, p.surface)).toBeLessThan(3);
    expect(CONSOLE_LOOK).toMatch(/:is\(input:not\([^{]*select, textarea\) \{[^}]*border: 1px solid var\(--edge\)/);
    expect(style).toMatch(/input\.set-sw \{[^}]*background: var\(--edge\)/);
  });
  it("Home: the white sheet's focus ring is the day's in both themes, and Sign on a line is never in the colour of its ground", () => {
    const sheet = /\.td-sheet \{[^}]*--accent: (#[0-9a-f]{6});/.exec(CONSOLE_LOOK)!;
    expect(contrast(sheet[1]!, "#ffffff")).toBeGreaterThanOrEqual(3);
    // .btn.sign takes the ground's colour as its ink with !important: this line has to say its own just as loudly (25 Dec 2026).
    expect(CONSOLE_LOOK).toMatch(/\.td-list \.td-do \.btn \{[^}]*background: none !important;[^}]*color: var\(--accent\) !important/);
  });
  it("an invoice opened on a phone or a tablet held upright, then turned: the payment is back beside the document, on the right", () => {
    // On a narrow screen the payment stands first in the page (consoleUi.ts); on a wide one its column has to come second.
    const wide = style.indexOf(".split.inv > .stack { order: 1; }"), narrow = style.indexOf("@media (max-width: 980px) { .split.inv > .stack { order: -1; } }");
    expect(wide).toBeGreaterThan(0); expect(narrow).toBeGreaterThan(wide);
  });
  it("a document longer than its box keeps its height, and the box takes the keys that scroll it (WCAG 2.1.1)", () => {
    // Pressed to the box's height, the rest of it could be read with a mouse only: Tab goes past the drawing itself.
    expect(style).toMatch(/\.pdfframe \{[^}]*flex: none/); expect(html).toContain("f.tabIndex=-1"); expect(html).toContain("if(box.scrollHeight>box.clientHeight){box.tabIndex=0;");
  });
  it("an amount in the list of invoices is never cut to fit its column", () => {
    expect(CONSOLE_LOOK).toMatch(/\.card\.list \.row \{ grid-template-columns: [^;]*92px minmax\(104px, auto\) 132px/);
  });
  it("are the same names by day and by night", () => {
    expect(Object.keys(PALETTE.dark).sort()).toEqual(Object.keys(PALETTE.light).sort());
  });
});

// 22 Dec 2026: red says "refused" and nothing else; what needs a person, waits or is off is ink with its icon.
describe("red", () => {
  const statuses = (JSON.parse(/const ST_IC=(\{[^}]*\})/.exec(html)![1]!.replace(/(\w+):'/g, '"$1":"').replace(/'/g, '"')) as Record<string, string>);
  it("is one token, used by one list, and the pages' own warning colours are ink", () => {
    expect(CONSOLE_LOOK).toContain("--warn: var(--text); --bad: var(--text);");
    expect(CONSOLE_LOOK).not.toContain(`--warn: ${PALETTE.light.warn}`);
    // Outside its definition (day and night) and its soft ground, the red is only in the rules for what was refused.
    const users = [...CONSOLE_LOOK.matchAll(/([^{}]+)\{([^{}]*var\(--refused(?:-soft)?\)[^{}]*)\}/g)].map((m) => m[1]!.trim().split("\n").at(-1)!).filter((x) => !x.startsWith(":root:root:root"));
    for (const u of users) expect(u, u).toMatch(/\.st\.blocked|\.btn\.danger|\.note-bad|\.stopbar|li\.stop/);
    // No view names the red itself: a new red thing is a line in REFUSED.
    expect(style.split(CONSOLE_LOOK.trim().slice(0, 200))[0]).not.toMatch(/--refused|#c42d08|#ff7a52/i);
  });
  it("every status an invoice can have: blocked and rejected are red, no other", () => {
    expect(Object.keys(statuses)).toHaveLength(9);
    for (const [s, icon] of Object.entries(statuses)) {
      expect(icon, s).toBeTruthy();
      expect(REFUSED.some((r) => r.includes(`.st.${s}`) || r.includes(`.s-${s} `)), s).toBe(s === "blocked" || s === "rejected");
    }
  });
  it("off, held, waiting, revoked, paused and late are not refusals", () => {
    for (const r of REFUSED) expect(r).not.toMatch(/held|warn|needs_|paused|revoked|\.off|\.neg|alert/);
    // Nor does a page call them "bad", the class that is red.
    expect(html).not.toMatch(/revoked'\?'bad'|paused'\|\|s==='revoked'\?'bad'|deactivated'\?' bad'|closed:'bad'/);
  });
});

describe("one scale, no decoration", () => {
  it("puts a view's own size, weight, spacing, capitals, shadow and gradient on the scale", () => {
    const flat = flatten(".x { font-size: 11.5px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; box-shadow: 0 2px 8px #000; background: linear-gradient(#fff, #000); }");
    expect(flat).toContain("font-size: 14px");
    expect(flat).toContain("font-weight: 600");
    expect(flat).toContain("letter-spacing: 0");
    expect(flat).toContain("text-transform: none");
    expect(flat).toContain("box-shadow: none");
    expect(flat).not.toContain("gradient(");
  });
  it("changes declarations only: every selector and every layout rule stays", () => {
    const css = ".a > .b[data-x=\"1\"]:hover { display: grid; gap: 4px; grid-template-columns: 1fr 24px; } @media (max-width: 760px) { .c { display: none; } }";
    expect(flatten(css)).toBe(css);
  });
  it("a partner's logo, a card's art and a QR code keep their own colours", () => {
    expect(flatten(".qr { background: #ffffff; color: #111111; }")).toContain("#ffffff");
    expect(flatten(".box { background: #ffffff; }")).toContain("var(--surface)");
  });
  it("the page stays visible behind every window that opens over it: its dimming is never a solid ground", () => {
    expect(flatten("dialog.x::backdrop { background: rgba(10,14,25,.45); }")).toContain("rgba(10,14,25,.45)");
    // The film of the first minute (dialog#opening) is the whole screen itself.
    const dims = [...style.matchAll(/([^{}]*)::backdrop\s*\{([^}]*)\}/g)].filter((m) => !/#opening/.test(m[1]!)).map((m) => m[2]!).filter((b) => /background/.test(b));
    expect(dims.length).toBeGreaterThan(1);
    for (const b of dims) expect(b).toMatch(/rgba\([^)]*,\s*0?\.\d+\)/);
  });
  it("is on the page: no small capitals, no gradient and no shadow outside the drawings, and the look comes last", () => {
    expect(style).not.toMatch(/text-transform:\s*uppercase/);
    expect(style.indexOf(CONSOLE_LOOK.trim().slice(0, 200))).toBeGreaterThan(style.length / 3);
    expect(CONSOLE_LOOK).not.toMatch(/linear-gradient|radial-gradient/);
    // A shadow only under what floats: the two menus, the signed note, and the one card a person has to act on.
    expect([...CONSOLE_LOOK.matchAll(/([^{}]+)\{[^{}]*box-shadow: 0/g)].map((m) => m[1]!.trim())).toEqual([".tmenu", ".co-menu", ".purser-note", ".lift"]);
  });
  it("moves nothing for a person who asked for less motion", () => {
    expect(CONSOLE_LOOK).toContain("@media (prefers-reduced-motion: reduce) { *, *::before");
  });
});

describe("the Overview's passports and post-quantum figures", () => {
  // 13 Dec 2026: two tiles in the key figures' one grid (no row of their own): ovTrust answers the tiles it has.
  const src = /\nfunction ovTrust\(PS,AK,PQ,now\)\{[\s\S]*?\n {2}return tiles\}\n/.exec(OVERVIEW_PLUS_JS)![0];
  type Tile = { label: string; value: string; sub: string; href: string; hot?: boolean };
  const run = (PS: unknown, AK: unknown, PQ: unknown, now = Date.parse("2026-12-12T12:00:00Z")) => {
    const kids = runInNewContext(`${src};ovTrust(PS,AK,PQ,now)`, {
      PS, AK, PQ, now, Date,
      t: (k: string, v?: Record<string, unknown>) => (v ? `${k} ${JSON.stringify(v)}` : k),
      ovKpi: (o: Tile) => o,
    }) as Tile[];
    return kids.length ? { kids } : null;
  };

  it("reads the three routes and opens their pages; nothing on it approves or pays", () => {
    expect(OVERVIEW_PLUS_JS).toContain("soft('/v1/agents/passports'),soft('/v1/agents/asks'),soft('/v1/pq')");
    expect(src).toContain("href:'#/passports'");
    expect(src).toContain("href:'#/pq'");
    expect(src).not.toMatch(/btn\(|button|method:|\/approve|\/pay/);
  });

  it("counts the passports in force (not revoked, still valid) and the asks that wait for a Face ID", () => {
    const PS = { passports: [
      { passport_id: "a", revoked_at: null, mandate: { valid_until: "2027-01-01T00:00:00Z" } },
      { passport_id: "b", revoked_at: "2026-12-01T00:00:00Z", mandate: { valid_until: "2027-01-01T00:00:00Z" } },
      { passport_id: "c", revoked_at: null, mandate: { valid_until: "2026-12-01T00:00:00Z" } },
    ] };
    const AK = { asks: [{ status: "waiting" }, { status: "first_approved" }, { status: "approved" }, { status: "rejected" }] };
    const PQ = { counts: { hybrid: 5, partial: 2, classical: 1, off: 0, broken: 0 } };
    const r = run(PS, AK, PQ)!;
    expect(OVERVIEW_PLUS_JS).toContain("...ovTrust(PS,AK,PQ,now)].filter(Boolean)");
    expect(r.kids[0]).toMatchObject({ value: "1", sub: 'cs.ov3.asks_n {"n":2}', href: "#/passports", hot: true });
    expect(r.kids[1]).toMatchObject({ value: 'cs.ov3.pq_v {"h":5,"n":8}', sub: 'cs.ov3.pq_s {"p":2,"c":1}', href: "#/pq" });
  });

  it("a route that does not answer leaves its figure out: nothing is filled in", () => {
    expect(run(null, null, null)).toBeNull();
    const r = run(null, null, { counts: { hybrid: 1, partial: 0, classical: 0, off: 0, broken: 0 } })!;
    expect(r.kids).toHaveLength(1);
    expect(r.kids[0]!.href).toBe("#/pq");
    // Passports without the asks route: the count of passports on record, not an invented number of asks.
    const p = run({ passports: [] }, null, null)!;
    expect(p.kids[0]).toMatchObject({ value: "0", sub: 'cs.ov3.pass_n {"n":0}' });
  });

  it("its words are in both languages", () => {
    for (const k of ["cs.ov3.pass", "cs.ov3.pass_n", "cs.ov3.asks_1", "cs.ov3.asks_n", "cs.ov3.pq", "cs.ov3.pq_v", "cs.ov3.pq_s", "cs.wg.n.figures"] as const) {
      expect(MESSAGES.en[k], k).toBeTruthy();
      expect(MESSAGES.nl[k], k).toBeTruthy();
    }
  });
});
