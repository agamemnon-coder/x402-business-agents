// The first screen of /airwallex, /alta and /visa (22 Dec 2026, the owner: a finance reader must understand it at once):
// what it does for you in one line, the scene Home shows for this name, and its figures as text. All from the same row
// Home draws (./builtOnRows.ts), so a record that no longer shows it takes the figures and the scene off both. The pages'
// evidence stays below as it was; its own heading becomes the second one.
import { ALTA_FIRST } from "../ui/formerly.js";
import { AWARDS } from "./awards.js";
import { builtOnRows, type BuiltOnRow } from "./builtOnRows.js";
import { RAILS_CSS, railSceneHtml, railsTag } from "../ui/railScenes.js";
import { motionTag } from "../ui/sealMotion.js";
import { esc } from "./ui.js";

type Name = Extract<BuiltOnRow["name"], "Airwallex" | "Alta" | "Visa">;
export const PARTNER_H1: Record<Name, string> = {
  Airwallex: "Your signature travels with the payment.",
  Alta: "An agent can't spend past its limit.",
  Visa: "One card, for one purchase.",
};

/** What it does for the reader, before the figures. */
const PARTNER_LEAD: Record<Name, string> = {
  Airwallex: "Purser pays through Airwallex, and you can prove later exactly what you signed.",
  Alta: `The limit is kept on ${ALTA_FIRST}, outside Purser and out of the agent's reach.`,
  Visa: "With Visa, through Airwallex, an agent gets a card it can use once.",
};

export function openingHtml(name: Name, rows: readonly BuiltOnRow[] = builtOnRows()): string {
  const r = rows.find((x) => x.name === name);
  return `<section class="po" id="opening"${r ? ` data-rec="${esc(r.rec)}"` : ""}><div class="po-t"><h1>${esc(PARTNER_H1[name])}</h1><p class="po-d">${esc(PARTNER_LEAD[name])}</p>${r ? `<p>${esc(r.proof)}</p>` : ""}${r?.award ? `<p class="po-a">${esc(r.award)} <span>${esc(AWARDS.event)}</span></p>` : ""}</div>${r?.scene ? railSceneHtml(r.scene, { eager: true }) : ""}</section>`;
}

/** The page's body with the opening on top; the heading it had becomes its first section's. */
export function withOpening(name: Name, body: string): string {
  const at = body.indexOf('<div class="phd">'), a = body.indexOf("<h1>", at), b = body.indexOf("</h1>", a);
  if (at < 0 || a < 0) throw new Error(`/${name.toLowerCase()} has no heading to open above`);
  return `${body.slice(0, at)}${openingHtml(name)}\n  ${body.slice(at, a)}<h2 class="po-h">${body.slice(a + 4, b)}</h2>${body.slice(b + 5)}`;
}
export const openingScripts = (): string => `${motionTag()}\n${railsTag()}`;

export const OPENING_CSS = `${RAILS_CSS}
.po { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr); gap: 24px 56px; align-items: center; margin: 0 0 56px; padding: 24px 0 40px; border-bottom: 2px solid var(--text); }
.po h1 { font-size: clamp(38px, 5.4vw, 76px); line-height: 1.02; letter-spacing: -.045em; font-stretch: 108%; margin: 0; } .po p { margin: 26px 0 0; font-size: 19px; line-height: 1.5; max-width: 27em; color: var(--muted); } .po .po-d { color: var(--text); font-size: 22px; line-height: 1.4; max-width: 22em; } .po .po-d + p { margin-top: 14px; } .po .po-a { color: var(--text); font-weight: 640; font-size: 17px; } .po .po-a span { display: block; font-weight: 400; color: var(--muted); }
h2.po-h { flex: 1 1 100%; font-size: clamp(26px, 3vw, 38px); line-height: 1.12; letter-spacing: -.03em; margin: 0; }
@media (max-width: 820px) { .po { grid-template-columns: minmax(0, 1fr); padding: 8px 0 20px; margin-bottom: 36px; gap: 14px; } .po p { margin-top: 16px; font-size: 17px; } }
`;
