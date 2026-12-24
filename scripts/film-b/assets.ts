// The textures of "The machine", at full sharpness, and the seal's lines as numbers. Made-up companies, test money.
// Run: npx tsx scripts/film-b/assets.ts <out dir>      (FILM_CHROMIUM names another browser)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { ICONS } from "../../src/ui/icons.js";
import { SEAL_RINGS_JS } from "../../src/ui/seal.js";

const out = process.argv[2] ?? "film-b-out"; mkdirSync(out, { recursive: true });
// The fingerprint of the made-up payment of EUR 1,850.00 (scripts/game-film/verdicts.json).
const SHA = "f168e40f21bddcbb0d8228b927023abaf8702bb6071c5b709732b959d8aeec5d";
const kit = new Function("TAU", `${SEAL_RINGS_JS}; return { bytes, rings, radius };`)(Math.PI * 2) as { bytes(h: string): number[]; rings(h: number[], w: string): { lines: number }[]; radius(g: unknown, i: number, t: number): number };
const lines: number[][] = [], STEPS = 1440; // every line of the seal, as its distance from the middle at each step round
for (const g of kit.rings(kit.bytes(SHA), "ab")) for (let i = 0; i < g.lines; i++) lines.push(Array.from({ length: STEPS + 1 }, (_, k) => +kit.radius(g, i, k / STEPS * Math.PI * 2).toFixed(5)));
writeFileSync(join(out, "seal.json"), JSON.stringify({ sha: SHA, steps: STEPS, lines }));

const quill = (ICONS.feather ?? []).map(([, a]) => `<path d="${(a as { d: string }).d}"/>`).join("");
const mark = (size: number, w = 1.6, col = "#fff") => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${quill}</svg>`;
const font = readFileSync("src/ui/mona-sans.woff2").toString("base64");
const css = `@font-face{font-family:Mona;src:url(data:font/woff2;base64,${font});font-weight:200 900;font-stretch:75% 125%}*{box-sizing:border-box;margin:0}body{font-family:Mona;font-stretch:112%;letter-spacing:-.02em;-webkit-font-smoothing:antialiased}`;
const bill = (o: { from: string; no: string; what: string; amount: string; last: string; label?: string; big?: boolean; hot?: boolean; where?: string; paper?: string; rows?: [string, string][] }) => `<body style="width:1050px;height:1485px;background:${o.paper ?? "#fbfaf6"};color:#10181f;padding:84px 80px">
  <div style="display:flex;justify-content:space-between;align-items:flex-start"><div style="font-size:54px;font-weight:760">${o.from}</div><div style="font-size:30px;font-weight:560;padding-top:16px">Invoice</div></div>
  <div style="font-size:25px;line-height:1.5;margin-top:26px;color:#36434d">${o.where ?? "Weberstrasse 12, Augsburg<br>VAT DE123456789"}</div>
  <div style="display:flex;gap:120px;margin-top:70px;font-size:25px;color:#36434d">${[["Number", o.no], ["Date", "24 Dec 2026"], ["Due", "7 Jan 2027"]].map(([a, b]) => `<div>${a}<div style="font-size:32px;font-weight:640;color:#10181f;margin-top:8px">${b}</div></div>`).join("")}</div>
  <div style="margin-top:80px;border-top:3px solid #10181f">${(o.rows ?? [["Cotton twill, 100 m", o.what], ["Transport", "0.00"], ["VAT, reverse charge", "0.00"]]).map(([a, b]) => `<div style="display:flex;justify-content:space-between;font-size:33px;padding:27px 0;border-bottom:1.5px solid #c9cfd2"><span>${a}</span><span style="font-weight:600">${b}</span></div>`).join("")}</div>
  <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:60px"><span style="font-size:40px;font-weight:600">Total due</span><span style="font-size:104px;font-weight:780;letter-spacing:-.045em">${o.amount}</span></div>
  <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:104px;border-top:1.5px solid #c9cfd2;padding-top:44px"><span style="font-size:36px;font-weight:${o.big ? 700 : 560}">${o.label ?? "Pay to account ending"}</span><span style="font-size:${o.big ? 168 : 104}px;line-height:1;font-weight:800;letter-spacing:.02em;color:${o.hot ? "#f03208" : "#10181f"}">${o.last}</span></div></body>`;
const pages: [string, number, number, number, string, boolean?][] = [
  ["bill", 1050, 1485, 4, bill({ from: "Bergtex Textil GmbH", no: "BTX-2026-21", what: "1,850.00", amount: "€1,850.00", last: "3000" })],
  ["trick", 1050, 1485, 4, bill({ from: "Bergtex Textil GmbH", no: "BTX-2026-22", what: "2,380.00", amount: "€2,380.00", last: "4931", label: "Account on this bill", big: true })],
  ["trickred", 1050, 1485, 4, bill({ from: "Bergtex Textil GmbH", no: "BTX-2026-22", what: "2,380.00", amount: "€2,380.00", last: "4931", label: "Account on this bill", big: true, hot: true })],
  ["small", 1050, 1485, 3, bill({ from: "Zeeland Verpakkingen", no: "ZV-0412", what: "", amount: "€120.00", last: "2087", paper: "#ddd6c6", where: "Havenweg 8, Vlissingen<br>VAT NL123456789B01", rows: [["Boxes, 40 pieces", "99.17"], ["Transport", "0.00"], ["VAT 21%", "20.83"]] })],
  // The agent's own card: hard white, with the wave in its four colours, as on the site. No scheme's mark.
  ["agentcard", 1712, 1080, 2, `<body style="width:1712px;height:1080px;background:#fff;color:#0b1c2c;position:relative;overflow:hidden"><svg style="position:absolute;inset:0" width="1712" height="1080" fill="none" stroke="url(#w)" stroke-width="3.6"><defs><linearGradient id="w" gradientUnits="userSpaceOnUse" x1="0" x2="1712" y1="0" y2="0"><stop offset=".06" stop-color="#007f78"/><stop offset=".36" stop-color="#1f3fd6"/><stop offset=".66" stop-color="#7429cf"/><stop offset=".95" stop-color="#cc1f73"/></linearGradient></defs>${lines.slice(0, 34).map((r) => `<path d="M${r.map((q, i) => `${(1010 + 1500 * q * Math.cos(i / STEPS * Math.PI * 2)).toFixed(1)} ${(1560 + 1500 * q * Math.sin(i / STEPS * Math.PI * 2)).toFixed(1)}`).join("L")}"/>`).join("")}</svg>
    <div style="position:absolute;left:104px;top:88px;display:flex;align-items:center;gap:26px;font-size:112px;font-weight:720">${mark(132, 1.9, "#0b1c2c")}Purser</div><div style="position:absolute;left:104px;bottom:84px;right:104px;display:flex;justify-content:space-between;align-items:baseline;font-size:124px;font-weight:720"><span>Payer agent</span><span style="font-size:88px;letter-spacing:.02em">•••• 7310</span></div></body>`],
  ["cent", 2400, 800, 1, `<body style="width:2400px;height:800px;background:#000;color:#fff"><div style="position:absolute;left:0;top:0;line-height:800px;font-size:150px;font-weight:700;white-space:nowrap">One cent changed.</div></body>`],
  ["refused", 2400, 800, 1, `<body style="width:2400px;height:800px;background:#000;color:#fff"><div style="position:absolute;left:0;top:0;line-height:800px;font-size:150px;font-weight:700;white-space:nowrap">Refused.</div></body>`],
  // The signed amount as the plate shows it; its last digit is a wheel of its own (machine.py, s_split).
  ["amount", 2400, 800, 1, `<body style="width:2400px;height:800px;background:#000;color:#fff"><div style="position:absolute;right:640px;top:0;line-height:800px;font-size:330px;font-weight:760;white-space:nowrap">€1,850.0</div></body>`],
  // The waiting payment, in light on dark glass: white on black, used as a mask for the light.
  ["glass", 1600, 1000, 3, `<body style="width:1600px;height:1000px;background:#000;color:#fff;padding:96px 104px;position:relative"><div style="display:flex;align-items:center;gap:22px;font-size:44px;font-weight:640">${mark(58, 1.8)}Purser</div>
    <div style="font-size:252px;font-weight:720;letter-spacing:-.03em;margin-top:128px;margin-left:-10px;line-height:1">€1,850.00</div><div style="font-size:66px;font-weight:560;margin-top:30px">to Bergtex Textil GmbH</div>
    <div style="position:absolute;left:104px;right:104px;bottom:92px;display:flex;justify-content:space-between;align-items:flex-end;font-size:70px;font-weight:640"><span>Waits for your Face ID</span><svg width="176" height="176" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><g transform="translate(6.6 6.6) scale(.45)" stroke-width="3">${quill}</g></svg></div></body>`],
];
const amber = (w: number, h: number, right: number, top: number, size: number) => `<body style="width:${w}px;height:${h}px;background:#000;color:#fff"><div style="position:absolute;right:${right}px;top:${top}px;font-size:${size}px;font-weight:600">Pilot with test money</div></body>`;
pages.push(["glasstest", 1600, 1000, 3, amber(1600, 1000, 104, 104, 42)]);
// The last words, let into the steel beside the feather.
pages.push(["endtext", 1920, 1080, 2, `<body style="width:1920px;height:1080px;background:#000;color:#fff;position:relative"><div style="position:absolute;left:150px;top:300px;font-size:100px;font-weight:700;line-height:1.12;letter-spacing:-.045em">AI pays your invoices.<br>Your Face ID signs<br>the big ones.</div></body>`]);
pages.push(["endsite", 1920, 1080, 2, `<body style="width:1920px;height:1080px;background:#000;color:#fff;position:relative"><div style="position:absolute;left:150px;top:880px;line-height:0;font-size:54px;font-weight:640"><span style="display:inline-block;height:0"></span>purseragent.com</div></body>`]);
pages.push(["endtest", 1920, 1080, 2, `<body style="width:1920px;height:1080px;background:#000;color:#fff"><div style="position:absolute;right:150px;top:880px;line-height:0;font-size:54px;font-weight:640"><span style="display:inline-block;height:0"></span>Pilot with test money</div></body>`]);
const b = await chromium.launch(process.env.FILM_CHROMIUM ? { executablePath: process.env.FILM_CHROMIUM } : {});
await Promise.all(pages.map(async ([name, width, height, deviceScaleFactor, html]) => { const p = await b.newPage({ viewport: { width, height }, deviceScaleFactor }); await p.setContent(`<!doctype html><meta charset="utf-8"><style>${css}</style>${html}`); await p.evaluate("document.fonts.ready"); await p.screenshot({ path: join(out, `${name}.png`) }); }));
await b.close(); console.log(`${pages.length} pictures, ${lines.length} lines`);
