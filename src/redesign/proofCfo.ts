// /proof's five lines for a CFO (site audit, 2 Dec: "a five-line CFO summary at the top: what this proves, what it does
// not, how to check; the rest below"). Every figure is an evidence wall tile (docs/evidence/evidence-wall.json, each
// with its record in data-rec), said in the tile's own words, the same words Home, the README and /security use
// (test/headline-numbers.test.ts). What it does not prove is /security's own list of what is not finished
// (./notFinished.ts). A line whose tile the wall lacks is left out, never typed in.

import { committedWall, type EvidenceWall } from "./evidenceWall.js";
import { NOT_FINISHED_ID } from "./notFinished.js";
import { esc, icon } from "./ui.js";

export const CFO_SUMMARY_ID = "cfo-summary";
export const CFO_SUMMARY_HEAD = "In five lines, for a CFO";

interface Line { key: string; icon: string; head: string; html: string; rec: string }

export function cfoSummaryLines(w: EvidenceWall | null = committedWall()): Line[] {
  const tiles = new Map((w?.groups ?? []).flatMap((g) => g.tiles.map((t) => [t.key, t] as const)));
  const fig = (key: string) => {
    const t = tiles.get(key);
    return t ? { text: `${t.fig} ${t.label}`, rec: t.rec } : null;
  };
  const cent = fig("try-cent"), attacks = fig("zero-trust"), checks = fig("verify-all"), transfers = fig("try-transfers"), claude = fig("claude-main");
  const out: Line[] = [];
  if (cent) out.push({ key: "proves", icon: "scan-face", head: "What it proves", rec: cent.rec,
    html: esc(`Above an agent's limit nothing is paid until the CFO signs the exact terms with a passkey; change one cent after the signature and it is refused (${cent.text}).`) });
  const shown = [transfers, claude].filter((x): x is { text: string; rec: string } => !!x);
  if (shown.length) out.push({ key: "ran", icon: "landmark", head: "What ran", rec: shown.map((x) => x.rec).join(" "),
    html: esc(`${shown.map((x) => x.text).join("; ")}. Test money: the Airwallex sandbox and the Alta testnet.`) });
  if (attacks) out.push({ key: "attacked", icon: "shield-check", head: "Attacked on purpose", rec: attacks.rec,
    html: esc(`${attacks.text}: our own tests on Purser's real code, the rails simulated.`) });
  out.push({ key: "not", icon: "triangle-alert", head: "What it does not prove", rec: "src/redesign/notFinished.ts",
    html: `${esc("No real money, no customers, no independent security review, one CFO passkey; who holds the passkey is not proven.")} <a href="security#${NOT_FINISHED_ID}">${esc("What is not finished")}</a>` });
  if (checks) out.push({ key: "check", icon: "file-check", head: "How to check", rec: checks.rec,
    html: `${esc(`Every figure below opens its record; ${checks.text}.`)} <a href="verify">${esc("Verify a proof file")}</a>` });
  return out;
}

export function cfoSummaryHtml(w: EvidenceWall | null = committedWall()): string {
  const lines = cfoSummaryLines(w);
  if (!lines.length) return "";
  return `<section class="pcfo" id="${CFO_SUMMARY_ID}" aria-labelledby="pcfo-h"><h2 id="pcfo-h">${esc(CFO_SUMMARY_HEAD)}</h2><ol>${lines.map((l) => `<li class="pcfo-${l.key}" data-rec="${esc(l.rec)}"><span class="pcfo-i">${icon(l.icon, 16)}</span><span><b>${esc(l.head)}.</b> ${l.html}</span></li>`).join("")}</ol></section>`;
}

export const CFO_SUMMARY_CSS = `
.pcfo { max-width: 1160px; margin: 18px auto 0; padding: 18px 20px; border-radius: 18px; background: var(--surface); border: 1px solid var(--border); box-shadow: 0 10px 30px -20px rgba(15,23,42,.35); }
.pcfo h2 { margin: 0 0 10px; font-size: 13px; line-height: 1.3; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: var(--muted); }
.pcfo ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.pcfo li { display: grid; grid-template-columns: 24px minmax(0, 1fr); gap: 8px; align-items: start; font-size: 15.5px; line-height: 1.5; color: var(--text); }
.pcfo li b { font-weight: 700; }
.pcfo .pcfo-i { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 7px; background: color-mix(in srgb, var(--accent) 12%, transparent); color: var(--accent); margin-top: 1px; }
.pcfo li.pcfo-not .pcfo-i { background: color-mix(in srgb, var(--warn, #b54708) 14%, transparent); color: var(--warn, #b54708); }
.pcfo a { color: var(--accent); font-weight: 650; white-space: nowrap; }
@media (max-width: 640px) { .pcfo { margin: 14px var(--gut, 16px) 0; padding: 14px 14px; } .pcfo li { font-size: 15px; } }
`;
