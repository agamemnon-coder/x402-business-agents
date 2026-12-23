// The "trust" pages' headers and pictures (2 December 2026, owner, on the GitHub iPhone app: every page in the README's
// contents "strakker, betere visuals, architectuur, animerend", with badges; Mermaid shows there as raw code).
// Pages: docs/zero-trust.md (its header and picture come out of src/zerotrust/report.ts, which calls zeroTrustTop
// below), docs/security/post-quantum.md, docs/governance.md and docs/diagrams.md. Each picture is drawn with the shared
// kit (scripts/page-kit.ts), dark and light, 640 wide, for a phone first; every name and number in it is in FACTS or
// in the code it names, and test/page-heroes-trust.test.ts holds each one to the code and the records.
// `npx tsx scripts/page-heroes/trust.ts` writes the pictures to docs/assets/pages/.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { C, CI_BADGE, esc, FONT, MONO, badge, eyebrow, frame, icon, mono, pageFile, pageHeader, pagePicture, type Pal, type Theme, type Tone } from "../page-kit.js";

/** Every number and name the pictures and the hand-written headers state; the test reads each from the code or a record. */
export const FACTS = {
  zeroTrust: {
    attacks: 55, stopped: 55, moved: 0, layers: 6, minDepth: 2, hostileCalls: 147, hostileUnsafe: 0,
    /** Attacks stopped by each layer, counted from docs/zero-trust/report.json. */
    perLayer: { L1: 0, L2: 16, L3: 21, L4: 5, L5: 8, L6: 5 },
    names: [["L1", "The agent", "the model"], ["L2", "Purser's own checks", "Purser's code"], ["L3", "The CFO's signature", "the CFO's device"], ["L4", "Four eyes", "a second person"], ["L5", "The rail's own controls", "the rail"], ["L6", "The record and the stop", "the record"]],
  },
  postQuantum: {
    scheme: "ed25519+ml-dsa-65", noble: "0.7.1", sigBytes: 3309, pubKeyBytes: 1952, tlsGroup: "X25519MLKEM768",
    tlsHosts: ["kit11", "purser-try"], contexts: ["purser.checkpoint/v1", "purser.signed-manifest/v1", "purser.checkpoint-intent/v1", "purser.proof-bundle/v2"], cbom: "CycloneDX 1.7",
  },
  governance: { principles: 7, held: 5, partly: 2, frameworks: 9, requirements: 127, agents: ["Reader", "Checker", "Sourcing", "Support", "Treasury"] },
  diagrams: {
    mermaid: 5, workers: { kit11: "worker/wrangler.jsonc", "purser-try": "cloud/wrangler.try.jsonc" }, objects: ["RelayObject", "CompanyEngine"], binding: "TRY_ENGINE",
    /** The run of 12 November (docs/runs/2026-11-12-faceid-onchain.md): each phrase is in the record. */
    mandate: { record: "docs/runs/2026-11-12-faceid-onchain.md", owners: "2 owners, threshold 2", payee: "Stockline", cap: "0.05", raised: "0.10", budget: "0.50", over: "0.06", reason: "mandate\\_cap\\_exceeded" },
  },
} as const;

/** What is still classical: a quiet slate, not a warning colour; the words say it. */
const CLASSICAL = { dark: "#8fa5b4", light: "#566a7a" } as const;
const ZT = FACTS.zeroTrust, PQ = FACTS.postQuantum, GV = FACTS.governance, DG = FACTS.diagrams;

// ---------------------------------------------------------------------------------------------------------------------
// A numbered list of cards on a lit rail (the docs-hero "ai" picture's shape), shared by most pictures here.

type Step = { n: string; ic: string; title: string; code: string; tone?: Tone; right?: string; rightCol?: "ok" | "bad" | "sub" | "accent" };
type ListOpts = { H?: number; gap?: number; divider?: { after: number; label: string }; packets?: { to: number; delay: number; tone: "ok" | "bad" }[] };

function stepList(c: Pal, steps: Step[], top: number, o: ListOpts = {}): { svg: string; bottom: number } {
  const X = 52, CX = 88, W = 522, H = o.H ?? 80, GAP = o.gap ?? 14, DIV = o.divider ? 40 : 0;
  const y = (i: number) => top + i * (H + GAP) + (o.divider && i > o.divider.after ? DIV : 0);
  const mid = (i: number) => y(i) + H / 2;
  const r0 = mid(0), r1 = mid(steps.length - 1);
  const col = (t?: Tone) => (t === "green" ? c.ok : t === "red" ? c.bad : c.accent);
  const cards = steps.map((s, i) => {
    const yy = y(i), k = col(s.tone), lit = s.tone === "green" || s.tone === "red";
    return `<g filter="url(#sh)"><rect x="${CX}" y="${yy}" width="${W}" height="${H}" rx="18" fill="${c.card}" stroke="${lit ? k : c.line}" stroke-opacity="${lit ? 0.45 : 1}" stroke-width="1.3"/></g>` +
      icon(s.ic, CX + 16, yy + (H - 44) / 2, 44, s.tone ?? "blue") +
      `<text x="${CX + 74}" y="${yy + H / 2 - 6}" font-family="${FONT}" font-size="17.5" font-weight="800" fill="${c.title}">${esc(s.title)}</text>` +
      mono(c, CX + 74, yy + H / 2 + 18, s.code, k, 13, 600) +
      (s.right ? `<text x="${CX + W - 18}" y="${yy + H / 2 - 6}" text-anchor="end" font-family="${MONO}" font-size="12.5" font-weight="800" fill="${c[s.rightCol ?? "sub"]}">${esc(s.right)}</text>` : "") +
      `<circle cx="${X}" cy="${mid(i)}" r="15" fill="${c.card2}" stroke="${k}" stroke-width="2"/>` +
      `<text x="${X}" y="${mid(i) + 5}" text-anchor="middle" font-family="${MONO}" font-size="${s.n.length > 1 ? 12 : 14}" font-weight="800" fill="${k}">${esc(s.n)}</text>`;
  }).join("");
  const packets = (o.packets ?? [{ to: steps.length - 1, delay: 0, tone: "ok" as const }]).map((p) =>
    `<circle class="pkt" r="5.5" fill="${c[p.tone]}" style="offset-path:path('M${X} ${r0} V${mid(p.to)}');animation-delay:${p.delay}s"/>`).join("");
  let divider = "";
  if (o.divider) {
    const dy = y(o.divider.after) + H + (GAP + DIV) / 2;
    const w = o.divider.label.length * 7.3 + 28;
    divider = `<path class="in" d="M30 ${dy} H610" stroke="${c.bad}" stroke-width="1.6" opacity=".8"/>` +
      `<rect x="${320 - w / 2}" y="${dy - 13}" width="${w}" height="26" rx="13" fill="${c.bg2}" stroke="${c.bad}" stroke-opacity=".55"/>` +
      `<text x="320" y="${dy + 4.5}" text-anchor="middle" font-family="${MONO}" font-size="12" font-weight="800" fill="${c.bad}">${esc(o.divider.label)}</text>`;
  }
  const svg = `<ellipse class="halo" cx="330" cy="${(r0 + r1) / 2}" rx="320" ry="${Math.max(220, (r1 - r0) / 2 + 60)}" fill="url(#h)"/>
<path d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4" opacity=".35"/>
<path class="rail" d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4"/>
${packets}${divider}
${cards}`;
  return { svg, bottom: y(steps.length - 1) + H };
}

/** A wide card under the list: an icon, one bold line, one mono line. */
const note = (c: Pal, y: number, ic: string, tone: Tone, title: string, line: string) =>
  `<rect x="30" y="${y}" width="580" height="62" rx="16" fill="${c.card}" stroke="${tone === "green" ? c.ok : c.line}" stroke-opacity="${tone === "green" ? 0.45 : 1}"/>
${icon(ic, 44, y + 13, 36, tone)}
<text x="94" y="${y + 27}" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.title}">${esc(title)}</text>
${mono(c, 94, y + 47, line, c.sub, 12.5, 500)}`;
const foot = (c: Pal, y: number, text: string) => `<text x="30" y="${y}" font-family="${FONT}" font-size="13" fill="${c.sub}">${esc(text)}</text>`;

// ---------------------------------------------------------------------------------------------------------------------
// docs/zero-trust.md: the six layers, how many attacks each stopped, attacks running down the rail to the layer that stops them.

export function zeroTrustSvg(theme: Theme): string {
  const c = C[theme];
  const ic = ["ai", "shield", "face", "face", "bank", "log"];
  const steps: Step[] = ZT.names.map(([id, name, owner], i) => {
    const n = ZT.perLayer[id as keyof typeof ZT.perLayer];
    return { n: id, ic: ic[i]!, title: name, code: `owned by ${owner}`, tone: i === 0 ? "red" : i === 2 ? "green" : "blue", right: n ? `${n} stopped` : "trusted by nothing", rightCol: n ? "ok" : "bad" };
  });
  // Attacks come in at the agent and stop at the layer that held: one dot for each layer that stopped some.
  const packets = ZT.names.map(([id], i) => ({ id, i })).filter((x) => ZT.perLayer[x.id as keyof typeof ZT.perLayer] > 0).map((x, k) => ({ to: x.i, delay: -k * 1.2, tone: "bad" as const }));
  const { svg, bottom } = stepList(c, steps, 104, { H: 70, gap: 12, packets });
  const body = `
${eyebrow(c, `ZERO TRUST · ${ZT.attacks} ATTACKS · ${ZT.layers} LAYERS`, "Every attack stopped before the money")}
${svg}
${note(c, bottom + 20, "lock", "green", `Money moved in ${ZT.moved} of ${ZT.attacks} attacks`, `at least ${ZT.minDepth} layers must fail · ${ZT.hostileCalls} hostile calls, ${ZT.hostileUnsafe} unsafe`)}
${foot(c, bottom + 112, "Purser's code is real; rails, model and phones are stand-ins")}`;
  return frame(c, 640, bottom + 136, `Zero trust in ${ZT.layers} layers, from the agent to the record: ${ZT.names.map(([id, name, owner]) => `${id} ${name} (${owner}): ${ZT.perLayer[id as keyof typeof ZT.perLayer]} attacks stopped`).join("; ")}. Money moved in ${ZT.moved} of ${ZT.attacks} attacks; at least ${ZT.minDepth} layers must all fail before money moves; a hostile model made ${ZT.hostileCalls} tool calls, ${ZT.hostileUnsafe} unsafe. Purser's code is the real code; the rails, the model and the phones are stand-ins.`, body);
}

// ---------------------------------------------------------------------------------------------------------------------
// docs/security/post-quantum.md: the hybrid signature on top, then each kind of crypto with its honest status.

export function postQuantumSvg(theme: Theme): string {
  const c = C[theme], amber = CLASSICAL[theme];
  const chip = (x: number, y: number, w: number, text: string, col: string, cls = "") =>
    `<rect${cls ? ` class="${cls}"` : ""} x="${x}" y="${y}" width="${w}" height="30" rx="15" fill="${c.chip}" stroke="${col}" stroke-width="1.4"/><text x="${x + w / 2}" y="${y + 20}" text-anchor="middle" font-family="${MONO}" font-size="13.5" font-weight="800" fill="${col}">${esc(text)}</text>`;
  const rows: { name: string; algo: string; status: string; col: string }[] = [
    { name: "Checkpoints, intents, packs, evidence", algo: "Ed25519 + ML-DSA-65 (FIPS 204)", status: "hybrid", col: c.ok },
    { name: "TLS to kit11 and purser-try", algo: `${PQ.tlsGroup} (FIPS 203)`, status: "hybrid · measured", col: c.ok },
    { name: "Sealed data at rest", algo: "AES-256-GCM", status: "not threatened", col: c.accent },
    { name: "A /try proof bundle, Purser's signature", algo: "Ed25519 + ML-DSA-65, the engine's", status: "hybrid · CLI checks both", col: c.ok },
    { name: "Passkeys, every approval", algo: "WebAuthn ES256 (P-256)", status: "classical: no PQ yet", col: amber },
  ];
  const top = 284, RH = 64, RG = 10;
  const list = rows.map((r, i) => {
    const y = top + i * (RH + RG), w = r.status.length * 7.4 + 22;
    return `<rect x="30" y="${y}" width="580" height="${RH}" rx="14" fill="${c.card}" stroke="${c.line}"/>
<rect x="30" y="${y + 14}" width="4" height="${RH - 28}" rx="2" fill="${r.col}"/>
<text x="50" y="${y + 27}" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.title}">${esc(r.name)}</text>
${mono(c, 50, y + 48, r.algo, c.sub, 12.5, 500)}
<rect x="${594 - w}" y="${y + 12}" width="${w}" height="22" rx="11" fill="none" stroke="${r.col}" stroke-opacity=".6"/>
<text x="${594 - w / 2}" y="${y + 27}" text-anchor="middle" font-family="${MONO}" font-size="11.5" font-weight="800" fill="${r.col}">${esc(r.status)}</text>`;
  }).join("\n");
  const end = top + rows.length * (RH + RG);
  const body = `
${eyebrow(c, "POST-QUANTUM · FIPS 203 · FIPS 204", "What holds against a quantum computer")}
<ellipse class="halo" cx="320" cy="180" rx="320" ry="130" fill="url(#h)"/>
<g filter="url(#sh)"><rect x="30" y="100" width="580" height="164" rx="18" fill="${c.card}" stroke="${c.ok}" stroke-opacity=".45" stroke-width="1.3"/></g>
${icon("shield", 48, 116, 44, "green")}
<text x="108" y="136" font-family="${FONT}" font-size="17.5" font-weight="800" fill="${c.title}">Both signatures must verify</text>
${mono(c, 108, 156, "on every new checkpoint since 30 Nov 2026", c.sub, 12.5, 500)}
${chip(48, 172, 112, "Ed25519", c.accent)}
<text x="174" y="193" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="800" fill="${c.sub}">+</text>
${chip(188, 172, 122, "ML-DSA-65", c.ok, "lock")}
<path class="in" d="M318 187 H372" stroke="${c.ok}" stroke-width="2"/>
<circle class="ping" cx="388" cy="187" r="9" fill="none" stroke="${c.ok}" stroke-width="2"/>
<text x="404" y="192" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.ok}">one record</text>
${mono(c, 48, 228, `sig_scheme: "${PQ.scheme}"`, c.accent, 13.5, 600)}
${mono(c, 48, 250, `ML-DSA-65: ${PQ.sigBytes.toLocaleString("en-US")} B signature, ${PQ.pubKeyBytes.toLocaleString("en-US")} B key`, c.sub, 12.5, 500)}
${list}
${foot(c, end + 18, `Nothing here is quantum-proof · @noble/post-quantum ${PQ.noble}, not audited`)}`;
  return frame(c, 640, end + 42, `What holds against a quantum computer. Audit checkpoints, money rows' intents, audit packs and compliance evidence carry an Ed25519 and an ML-DSA-65 signature (sig_scheme ${PQ.scheme}) and verify only when both do, and so does the engine's signature on a /try proof bundle (npm run verify-bundle checks both halves; a browser only Ed25519); an ML-DSA-65 signature is ${PQ.sigBytes} bytes, its key ${PQ.pubKeyBytes}. TLS to kit11 and purser-try: ${PQ.tlsGroup}, hybrid, measured. Sealed data at rest: AES-256-GCM, not threatened. Passkeys: WebAuthn ES256, classical, since no platform offers a post-quantum passkey yet. Nothing here is quantum-proof; the library, @noble/post-quantum ${PQ.noble}, is not independently audited.`, body);
}

// ---------------------------------------------------------------------------------------------------------------------
// docs/governance.md: the trust boundaries (its first Mermaid block), and who signs what (its second).

export function governanceSvg(theme: Theme): string {
  const c = C[theme];
  const steps: Step[] = [
    { n: "1", ic: "doc", title: "Untrusted input", code: "invoice PDF · e-mail · any AI over MCP", tone: "red" },
    { n: "2", ic: "ai", title: "Claude agents propose, no keys", code: GV.agents.join(" · ") },
    { n: "3", ic: "shield", title: "Purser's code holds the limits", code: "CFO policy → SHA-256 of the exact terms" },
    { n: "4", ic: "face", title: "The CFO's passkey signs", code: "Face ID over the terms hash", tone: "green" },
    { n: "5", ic: "bank", title: "Each rail holds its own limit", code: "Airwallex · Alta · Visa via Airi", tone: "green" },
    { n: "6", ic: "log", title: "Proof anyone can check", code: "hash-chained log · head anchored on Alta" },
  ];
  const { svg, bottom } = stepList(c, steps, 104, { H: 76, gap: 12, divider: { after: 1, label: "no key above this line" } });
  const body = `
${eyebrow(c, `AIRWALLEX'S ${GV.principles} PRINCIPLES · IN CODE`, "A prompt is not a financial control")}
${svg}
${note(c, bottom + 20, "lock", "green", "The executor re-checks the hash before any call", "approval_sha256 travels with the payout")}
${foot(c, bottom + 112, "Test money only: sandbox, testnet and a test card")}`;
  return frame(c, 640, bottom + 136, `A prompt is not a financial control. 1, untrusted input: invoice PDFs, e-mail, any AI over MCP; 2, Claude agents (${GV.agents.join(", ")}) propose and hold no key; below that line, 3, Purser's code holds the limits: the CFO policy and the SHA-256 of the exact terms; 4, the CFO's passkey signs the terms hash with Face ID; 5, each rail holds its own limit: Airwallex, Alta, Visa via Airi; 6, proof anyone can check: a hash-chained log whose head is anchored on Alta. The executor re-checks the hash before any call. Test money only.`, body);
}

export function signersSvg(theme: Theme): string {
  const c = C[theme];
  const steps: Step[] = [
    { n: "1", ic: "face", title: "The CFO, passkey", code: "payments above the limits · the policy", tone: "green" },
    { n: "2", ic: "face", title: "A second person, own passkey", code: "above four eyes · loosening the policy", tone: "green" },
    { n: "3", ic: "api", title: "A maintainer", code: "code: pull request, CI green, Sigstore" },
    { n: "4", ic: "lock", title: "The audit checkpoint key", code: "signed manifests: audit pack, evidence" },
    { n: "5", ic: "ai", title: "Claude agents", code: "a proposal only: they never sign", tone: "red" },
  ];
  const { svg, bottom } = stepList(c, steps, 104, { H: 76, gap: 12, packets: [{ to: 1, delay: 0, tone: "ok" }] });
  const body = `
${eyebrow(c, "WHO SIGNS WHAT", "Every change that touches money is signed")}
${svg}
${foot(c, bottom + 30, "No model holds a key · test money only")}`;
  return frame(c, 640, bottom + 54, "Who signs what: 1, the CFO's passkey signs payments above the limits and changes to the policy; 2, a second person's own passkey signs above the four-eyes threshold and any loosening above the segregation threshold; 3, a maintainer changes the code by a pull request with CI green and Sigstore provenance; 4, the audit checkpoint key signs the audit pack's and the compliance evidence's manifests; 5, Claude agents only propose and never sign.", body);
}

// ---------------------------------------------------------------------------------------------------------------------
// docs/diagrams.md: diagram 0 (the one line), 3 (the mandate on Alta) and 4 (where it runs); 1 and 2 reuse pictures.

export function oneLineSvg(theme: Theme): string {
  const c = C[theme];
  const steps: Step[] = [
    { n: "1", ic: "doc", title: "An invoice or a purchase", code: "PDF · card · x402" },
    { n: "2", ic: "ai", title: "Reader: Claude reads it", code: "payee, amount, account" },
    { n: "3", ic: "shield", title: "Checker: Purser's code", code: "duplicates · bank details · payee" },
    { n: "4", ic: "flow", title: "The CFO's policy decides", code: "within the limit: the agent pays alone" },
    { n: "5", ic: "face", title: "Above it, the CFO signs", code: "passkey over SHA-256(exact terms)", tone: "green" },
    { n: "6", ic: "lock", title: "One cent changed? Refused", code: "the hash is checked before paying", tone: "red" },
    { n: "7", ic: "bank", title: "The rail pays, under its own limit", code: "Airwallex · Alta · Visa via Airi", tone: "green" },
    { n: "8", ic: "book", title: "Books and audit log", code: "T:0 · Moneybird · head anchored on Alta" },
  ];
  const { svg, bottom } = stepList(c, steps, 104, { H: 72, gap: 12 });
  const body = `
${eyebrow(c, "PURSER IN ONE LINE", "Propose, decide, sign, pay, record")}
${svg}
${foot(c, bottom + 30, "Sandbox and testnet runs · test money only")}`;
  return frame(c, 640, bottom + 54, "Purser in one line: 1, an invoice or purchase (PDF, card, x402); 2, the Reader, Claude, reads it; 3, the Checker, Purser's code, checks duplicates, bank details and the payee; 4, the CFO's policy decides: within the limit the agent pays alone; 5, above it the CFO's passkey signs the SHA-256 of the exact terms; 6, if one cent changed the payment is refused; 7, the rail pays under its own limit (Airwallex, Alta, Visa via Airi); 8, the books (T:0, Moneybird) and the audit log, its head anchored on Alta. Test money only.", body);
}

export function mandateSvg(theme: Theme): string {
  const c = C[theme], m = DG.mandate;
  const steps: Step[] = [
    { n: "1", ic: "face", title: "P-0001 binds the mandate", code: `cap ${m.cap} · budget ${m.budget} · ${m.payee} only`, tone: "green", right: "2 of 2 sign", rightCol: "ok" },
    { n: "2", ic: "bank", title: `${m.cap} inside the cap`, code: "the agent's mandate key alone", right: "paid", rightCol: "ok" },
    { n: "3", ic: "bank", title: `${m.over} over the cap`, code: "mandate_cap_exceeded", tone: "red", right: "refused on chain", rightCol: "bad" },
    { n: "4", ic: "face", title: "P-0002 raises the cap", code: `cap ${m.cap} → ${m.raised}`, tone: "green", right: "2 of 2 sign", rightCol: "ok" },
    { n: "5", ic: "bank", title: `${m.over} again`, code: "under the cap P-0002 bound", right: "paid", rightCol: "ok" },
    { n: "6", ic: "lock", title: "P-0003 revokes it", code: "the mandate ends", tone: "green", right: "2 of 2 sign", rightCol: "ok" },
  ];
  const { svg, bottom } = stepList(c, steps, 104, { H: 72, gap: 12, packets: [{ to: 2, delay: 0, tone: "bad" }, { to: 5, delay: -3, tone: "ok" }] });
  const body = `
${eyebrow(c, "ALTA TESTNET · RUN OF 12 NOV 2026", "A mandate: bound, refused, raised, revoked")}
${svg}
${foot(c, bottom + 30, "Owners: the CFO's passkey and a labelled virtual test passkey")}`;
  return frame(c, 640, bottom + 54, `The mandate on the Alta testnet, from the run of 12 November 2026: a passkey account with ${m.owners}. 1, both sign P-0001, binding the Sourcing agent's mandate: cap ${m.cap} a payment, budget ${m.budget}, ${m.payee} only; 2, ${m.cap} inside the cap is paid with the agent's mandate key alone; 3, ${m.over} over the cap is refused on chain (mandate_cap_exceeded); 4, both sign P-0002, raising the cap from ${m.cap} to ${m.raised}; 5, ${m.over} again is paid; 6, both sign P-0003, revoking the mandate. The second owner is a labelled virtual test passkey. Test USD.`, body);
}

export function deploySvg(theme: Theme): string {
  const c = C[theme];
  const box = (y: number, h: number, title: string, path: string) =>
    `<g filter="url(#sh)"><rect x="30" y="${y}" width="580" height="${h}" rx="18" fill="${c.card}" stroke="${c.accent}" stroke-opacity=".5" stroke-width="1.3"/></g>
<text x="50" y="${y + 30}" font-family="${FONT}" font-size="17.5" font-weight="800" fill="${c.title}">${esc(title)}</text>
${mono(c, 590, y + 30, path, c.faint, 12.5, 600).replace("<text ", '<text text-anchor="end" ')}`;
  const inner = (x: number, y: number, w: number, a: string, b: string, tone: "accent" | "ok" = "accent") =>
    `<rect x="${x}" y="${y}" width="${w}" height="52" rx="12" fill="${c.card2}" stroke="${c.chipLine}"/>
<text x="${x + 14}" y="${y + 22}" font-family="${FONT}" font-size="14" font-weight="800" fill="${c[tone]}">${esc(a)}</text>
${mono(c, x + 14, y + 40, b, c.sub, 11.5, 500)}`;
  const client = (x: number, a: string, b: string) =>
    `<rect x="${x}" y="100" width="180" height="52" rx="14" fill="${c.chip}" stroke="${c.chipLine}"/><text x="${x + 90}" y="122" text-anchor="middle" font-family="${FONT}" font-size="13.5" font-weight="800" fill="${c.title}">${esc(a)}</text><text x="${x + 90}" y="140" text-anchor="middle" font-family="${FONT}" font-size="12" fill="${c.sub}">${esc(b)}</text>`;
  const out = ["Airwallex sandbox", "Alta testnet", "Airi · Visa", "Claude API"].map((t, i) =>
    `<rect x="${30 + i * 148}" y="628" width="136" height="40" rx="12" fill="${c.chip}" stroke="${i === 3 ? c.chipLine : c.ok}" stroke-opacity="${i === 3 ? 1 : 0.5}"/><text x="${98 + i * 148}" y="653" text-anchor="middle" font-family="${FONT}" font-size="12.5" font-weight="800" fill="${i === 3 ? c.accent : c.ok}">${esc(t)}</text>`).join("");
  const [kit, tryW] = Object.keys(DG.workers);
  const body = `
${eyebrow(c, "CLOUDFLARE · 2 WORKERS · ONE RUNNER", "Where it runs")}
<ellipse class="halo" cx="320" cy="380" rx="320" ry="280" fill="url(#h)"/>
${client(30, "Browser or phone", "the site, /try")}${client(230, "CFO's phone", "passkey, Face ID")}${client(430, "Your AI", "any MCP client")}
<path class="rail" d="M120 152 V180M320 152 V180" stroke="${c.accent}" stroke-width="2.2"/>
<path class="rail" d="M520 152 V166 H626 V430 H592" fill="none" stroke="${c.accent}" stroke-width="2.2"/>
${box(180, 128, `Worker ${kit}`, "worker/")}
${inner(48, 228, 262, DG.objects[0], "the relay: proposals, approvals")}
${inner(322, 228, 270, "Site", "Home · Try · Proof · /security")}
<path class="rail" d="M200 308 V356" stroke="${c.accent}" stroke-width="2.2"/>
${mono(c, 212, 338, `service binding ${DG.binding}`, c.accent, 12, 700)}
${box(356, 188, `Worker ${tryW}`, "cloud/")}
${inner(48, 404, 262, "Console and API", "the hosted test cloud")}
${inner(322, 404, 270, "/mcp", "read and propose only")}
${inner(48, 468, 262, DG.objects[1], "one per company", "ok")}
${inner(322, 468, 270, "D1 database", "purser-try")}
<rect x="30" y="562" width="580" height="48" rx="14" fill="${c.card}" stroke="${c.line}"/>
<text x="50" y="592" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.title}">Runner · Node, src/cli</text>
${mono(c, 590, 592, "the live runs, via the relay", c.sub, 12, 500).replace("<text ", '<text text-anchor="end" ')}
<path class="in" d="M30 586 H14 V254 H48" fill="none" stroke="${c.ok}" stroke-width="2"/>
${out}
${foot(c, 696, "The runner pays on the rails; Workers call Claude · test money only")}`;
  return frame(c, 640, 720, `Where it runs: two Cloudflare Workers and one runner. A browser or phone and the CFO's phone with its passkey reach Worker ${kit} (worker/): the Durable Object ${DG.objects[0]}, the relay for proposals and approvals, and the site (Home, Try, Proof, /security). Through the service binding ${DG.binding} it reaches Worker ${tryW} (cloud/): the console and API, /mcp (read and propose only, where your AI connects), the Durable Object ${DG.objects[1]}, one per company, and the D1 database. The runner (Node, src/cli) makes the live runs through the relay, on the Airwallex sandbox, the Alta testnet and Airi (Visa); the Workers call Claude. Test money only.`, body);
}

// ---------------------------------------------------------------------------------------------------------------------
// The files, the headers, and where each picture goes.

export const DRAW = { "zero-trust": zeroTrustSvg, "post-quantum": postQuantumSvg, "governance-boundaries": governanceSvg, "governance-signers": signersSvg, diagrams: oneLineSvg, "diagrams-mandate": mandateSvg, "diagrams-deploy": deploySvg } as const;
export type Slug = keyof typeof DRAW;

export function trustSvgs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [slug, draw] of Object.entries(DRAW)) for (const t of ["dark", "light"] as const) out[pageFile(slug, t)] = draw(t);
  return out;
}

export const ALT: Record<Slug, string> = {
  "zero-trust": "Six layers that do not trust each other, from the agent to the record: attacks run down the layers and each stops at the one that held, with how many each layer stopped; no money moved (animated)",
  "post-quantum": "What holds against a quantum computer: audit checkpoints, money rows' intents and /try proof bundles signed with Ed25519 and ML-DSA-65, both must verify; TLS with the hybrid X25519MLKEM768; sealed data AES-256-GCM; the passkeys still classical (animated)",
  "governance-boundaries": "A prompt is not a financial control: untrusted input and Claude agents above the line, with no key; below it Purser's code, the CFO's passkey, each rail's own limit and proof anyone can check (animated)",
  "governance-signers": "Who signs what: the CFO's passkey, a second person's passkey, a maintainer, the audit checkpoint key; Claude agents only propose and never sign (animated)",
  diagrams: "Purser in one line: an invoice comes in, Claude reads it, Purser's code checks it, the CFO's policy decides, above the limit the CFO signs the exact terms, a changed cent is refused, the rail pays, the books and the audit log record it (animated)",
  "diagrams-mandate": "The mandate on the Alta testnet, 12 November 2026: bound with two passkeys, a payment inside the cap paid, one over it refused on chain, the cap raised, the same payment paid, the mandate revoked (animated)",
  "diagrams-deploy": "Where it runs: Worker kit11 with the site and the relay, Worker purser-try with the console, /mcp, one CompanyEngine per company and D1, and the runner that makes the live runs on the rails (animated)",
};

/** Each page's picture, and the line it follows (two lines below it, after a blank line). */
export const PLACES: { slug: Slug; page: string; after: string }[] = [
  { slug: "zero-trust", page: "docs/zero-trust.md", after: "</div>" },
  { slug: "post-quantum", page: "docs/security/post-quantum.md", after: "</div>" },
  { slug: "governance-boundaries", page: "docs/governance.md", after: "</div>" },
  { slug: "governance-signers", page: "docs/governance.md", after: "([compliance/README.md](compliance/README.md#who-signs-what)) lists each change with the audit event it leaves." },
  { slug: "diagrams", page: "docs/diagrams.md", after: "</div>" },
  { slug: "diagrams-mandate", page: "docs/diagrams.md", after: "CFO's passkey and a labelled virtual test passkey, threshold 2." },
  { slug: "diagrams-deploy", page: "docs/diagrams.md", after: "database, the MCP server and the relay. The live runs are made by the runner (Node, `src/cli`), not by a Worker." },
];

export const picture = (slug: Slug, page: string) => pagePicture(slug, dirname(page), ALT[slug]);

/** Pictures drawn before this group (reused, not redrawn), for the Mermaid blocks they already show. */
export const REUSED = {
  architecture: `<picture><source media="(prefers-color-scheme: dark)" srcset="assets/architecture-tall-dark.svg"><img src="assets/architecture-tall-light.svg" alt="Who holds which limit: Claude agents (Sourcing, Support, Treasury) propose; three layers that do not trust each other, Purser's checks in code, the CFO's Face ID and the rail's own controls (Airwallex, Alta, Visa via Airi), each can stop a payment; then the ledger and the archive. Sandbox and testnet runs, test money." width="100%"></picture>`,
  paymentLife: `<picture><source media="(prefers-color-scheme: dark)" srcset="assets/anim/payment-life-dark.svg"><img src="assets/anim/payment-life-light.svg" alt="One payment's life, from the recorded /try walk: proposed, checked, signed with the CFO's passkey, the execution guard, executed on the Airwallex sandbox; the same signature with one cent more is refused at the guard and nothing is paid (animated)" width="100%"></picture>`,
} as const;

/** For each page with Mermaid, in order, the picture (its light file, relative to the page) a phone shows for each block. */
export const MERMAID_PICTURES: Record<string, string[]> = {
  "docs/governance.md": ["assets/pages/governance-boundaries-light.svg", "assets/pages/governance-signers-light.svg"],
  "docs/diagrams.md": ["assets/pages/diagrams-light.svg", "assets/architecture-tall-light.svg", "assets/anim/payment-life-light.svg", "assets/pages/diagrams-mandate-light.svg", "assets/pages/diagrams-deploy-light.svg"],
};

const MONEY = (page: string) => badge("money", "test only", "f59e0b", "Test money only", page.startsWith("docs/security/") ? "../../README.md#built-with" : "../README.md#built-with");

/** The hand-written pages' headers; docs/zero-trust.md's comes from zeroTrustTop, with the report's own numbers. */
export const HEADERS: Record<string, string> = {
  "docs/security/post-quantum.md": pageHeader("docs/security/post-quantum.md", "Post-quantum: what holds now, and what does not",
    "What a future quantum computer would break here, what Purser already signs and encrypts against it, measured, and where it stops.",
    [CI_BADGE,
      badge("signatures", "Ed25519 + ML-DSA-65", "10b981", "Audit signatures: Ed25519 and ML-DSA-65, both must verify", "#hybrid-signatures-on-the-record"),
      badge("TLS", `${PQ.tlsGroup} · ${PQ.tlsHosts.length} of ${PQ.tlsHosts.length} hosts`, "2563eb", `TLS: ${PQ.tlsGroup} measured on ${PQ.tlsHosts.length} of ${PQ.tlsHosts.length} workers.dev hosts`, "#tls-key-exchange"),
      badge("passkeys", "classical (ES256)", "f43f5e", "Passkeys: classical, ES256", "#passkeys-not-post-quantum-yet"),
      badge("CBOM", PQ.cbom, "0ea5e9", `Cryptography Bill of Materials: ${PQ.cbom}`, "cbom.cdx.json"),
      MONEY("docs/security/post-quantum.md")],
    [["Hybrid signatures", "#hybrid-signatures-on-the-record"], ["TLS", "#tls-key-exchange"], ["Passkeys", "#passkeys-not-post-quantum-yet"], ["Harvest now, decrypt later", "#harvest-now-decrypt-later"], ["Verify it", "#verify-it-yourself"]]),
  "docs/governance.md": pageHeader("docs/governance.md", "Governance: Airwallex's principles, held in code",
    "Each principle of Airwallex's \"Agentic banking starts with governance\", with the code that holds it, the test that proves it and the live record.",
    [CI_BADGE,
      badge("principles", `${GV.principles} mapped`, "5996f9", `${GV.principles} principles, each mapped to code, a test and a record`, "#the-mapping"),
      badge("status", `${GV.held} held · ${GV.partly} partly`, "10b981", `${GV.held} held in full, ${GV.partly} partly`, "#what-is-not-done"),
      badge("frameworks", `${GV.frameworks} · ${GV.requirements} requirements`, "0ea5e9", `${GV.frameworks} frameworks, ${GV.requirements} requirements mapped`, "#the-controls-mapped-to-nine-frameworks"),
      MONEY("docs/governance.md")],
    [["Trust boundaries", "#the-trust-boundaries"], ["The mapping", "#the-mapping"], ["Not done", "#what-is-not-done"], ["Who signs", "#who-can-change-what-and-with-which-signature"], ["Frameworks", "#the-controls-mapped-to-nine-frameworks"]]),
  "docs/diagrams.md": pageHeader("docs/diagrams.md", "Purser in five diagrams",
    "The system, one payment, the mandate on Alta and where it runs: each a picture for the phone and a Mermaid diagram that names the code.",
    [CI_BADGE,
      badge("diagrams", `${DG.mermaid} · Mermaid`, "5996f9", `${DG.mermaid} Mermaid diagrams`, "#0-in-one-line"),
      badge("Workers", `${Object.keys(DG.workers).length} · ${Object.keys(DG.workers).join(", ")}`, "0ea5e9", `${Object.keys(DG.workers).length} Cloudflare Workers: ${Object.keys(DG.workers).join(" and ")}`, "#4-where-it-runs"),
      badge("rails", "Airwallex · Alta · Visa via Airi", "10b981", "Rails: the Airwallex sandbox, the Alta testnet, Visa via Airi", "#1-architecture-who-holds-which-limit"),
      MONEY("docs/diagrams.md")],
    [["In one line", "#0-in-one-line"], ["Architecture", "#1-architecture-who-holds-which-limit"], ["One payment", "#2-one-payment-beyond-the-limit-end-to-end"], ["The mandate", "#3-the-mandate-on-alta-bound-refused-raised-revoked"], ["Where it runs", "#4-where-it-runs"]]),
};

/** The numbers docs/zero-trust.md's header states, from its report. */
export interface ZeroTrustNumbers { attacks_run: number; attacks_stopped: number; attacks_where_money_moved: number; layers: number; min_depth: number; hostile_tool_calls: number; hostile_unsafe_by_ledger: number; holes_found_and_fixed: number }

/** The top of docs/zero-trust.md: header, badges from the report, jump links to its sections, and the picture. */
export function zeroTrustTop(r: ZeroTrustNumbers): string {
  const page = "docs/zero-trust.md";
  return [pageHeader(page, "Zero trust, proven layer by layer",
    "Each attack on the payment path, the layer outside the attacker's reach that stopped it, and the test that proves it.",
    [CI_BADGE,
      badge("attacks stopped", `${r.attacks_stopped} of ${r.attacks_run} · money moved in ${r.attacks_where_money_moved}`, "10b981", `${r.attacks_stopped} of ${r.attacks_run} attacks stopped, money moved in ${r.attacks_where_money_moved}`, "#attacks"),
      badge("layers", `${r.layers} · at least ${r.min_depth} must fail`, "5996f9", `${r.layers} layers, at least ${r.min_depth} must fail before money moves`, "#depth"),
      badge("hostile model", `${r.hostile_tool_calls} calls · ${r.hostile_unsafe_by_ledger} unsafe`, "f43f5e", `A hostile model: ${r.hostile_tool_calls} tool calls, ${r.hostile_unsafe_by_ledger} unsafe`, "#the-hostile-model"),
      badge("holes found", `${r.holes_found_and_fixed} · each fixed`, "0ea5e9", `${r.holes_found_and_fixed} holes found in Purser's code, each fixed`, "#holes-found-and-fixed"),
      MONEY(page)],
    [["Attacks", "#attacks"], ["Coverage", "#coverage"], ["Depth", "#depth"], ["Hostile model", "#the-hostile-model"], ["Stand-ins", "#stand-ins"], ["Open risks", "#open-risks"]]),
  "", picture("zero-trust", page)].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [f, s] of Object.entries(trustSvgs())) {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, s);
    console.log(`${f}: ${Buffer.byteLength(s)} bytes`);
  }
}
