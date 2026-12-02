// Shadow mode, part 3: the replay's report for a person (src/shadow/replay.ts makes the JSON). Markdown for a pull
// request or an e-mail, and one self-contained HTML page (no script, no outside file). Every name, number and reason in
// a row comes from the company's file or from Purser's checks: the HTML escapes all of it. Pure.

import type { ShadowOutcome, ShadowReport, ShadowRowResult } from "./replay.js";

const WORDS: Record<ShadowOutcome, string> = { paid_alone: "Paid alone, within the limit", to_cfo: "Sent to the CFO", held: "Held for a person" };
const SHORT: Record<ShadowOutcome, string> = { paid_alone: "paid alone", to_cfo: "to the CFO", held: "held" };

const totals = (r: ShadowReport, o: ShadowOutcome) => r.summary.outcomes[o].totals.map((t) => `${t.currency} ${t.total}`).join(", ") || "-";
const mdCell = (s: string) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ").replace(/([*_`[\]<>])/g, "\\$1");

function headline(r: ShadowReport): string[] {
  const s = r.summary;
  return [
    `${s.rows} paid invoices replayed${s.refused ? `, ${s.refused} rows refused (listed at the end)` : ""}.`,
    `- ${WORDS.paid_alone}: ${s.outcomes.paid_alone.count} (${totals(r, "paid_alone")})`,
    `- ${WORDS.to_cfo}: ${s.outcomes.to_cfo.count} (${totals(r, "to_cfo")})`,
    `- ${WORDS.held}: ${s.outcomes.held.count} (${totals(r, "held")})`,
    "",
    `Caught: ${s.duplicates_caught} duplicate${s.duplicates_caught === 1 ? "" : "s"} (the same invoice number again), ${s.possible_duplicates} possible duplicate${s.possible_duplicates === 1 ? "" : "s"} (same supplier and total under another number), ${s.iban_changes_caught} IBAN change${s.iban_changes_caught === 1 ? "" : "s"}, ${s.lookalike_names} lookalike name${s.lookalike_names === 1 ? "" : "s"}, ${s.above_usual} amount${s.above_usual === 1 ? "" : "s"} above the supplier's usual, ${s.invalid_ibans} invalid IBAN${s.invalid_ibans === 1 ? "" : "s"}.`,
  ];
}

const reasonOf = (x: ShadowRowResult) => [x.why, ...x.notes.map((n) => `(${n})`)].join(" ");

/** The report as Markdown. */
export function shadowMarkdown(r: ShadowReport): string {
  const agents = r.mode.agents === "off" ? "off (code's checks only, no model)" : `on: the Checker agent (${r.mode.agents.model}), cap USD ${r.mode.agents.cap_usd}, spent USD ${r.mode.agents.spent_usd}`;
  const out = [
    "# Shadow mode: what Purser would have done",
    "",
    `> ${r.note}`,
    "",
    ...(r.source ? [`File: \`${mdCell(r.source.name)}\` (SHA-256 \`${r.source.sha256}\`).`] : []),
    `Limit to pay alone: ${r.policy.alone_limit} (${r.policy.alone_limit_source}). Agents: ${agents}. Suppliers on file: ${r.mode.on_file === "first" ? "each supplier's first account in the file" : "none"}.`,
    "",
    "## Summary",
    "",
    ...headline(r),
    "",
    "What decided the outcomes: " + (Object.entries(r.summary.decided_by).map(([k, n]) => `${k} ${n}`).join(", ") || "nothing (all paid alone)") + ".",
    "",
    "## Each invoice",
    "",
    "| Line | Supplier | Invoice | Date | Amount | Account | Purser would have | Why |",
    "| ---: | --- | --- | --- | ---: | --- | --- | --- |",
    ...r.rows.map((x) => `| ${x.line} | ${mdCell(x.supplier)} | ${mdCell(x.invoice_no)} | ${x.invoice_date} | ${x.currency} ${x.amount} | ${x.account_last4 ? `…${mdCell(x.account_last4)}` : "none"} | ${SHORT[x.outcome]} | ${mdCell(reasonOf(x))} |`),
    "",
  ];
  if (r.refused.length) {
    out.push("## Rows refused", "", "Not replayed: each is listed with its line in the file and why.", "", "| Line | Why |", "| ---: | --- |", ...r.refused.map((x) => `| ${x.line} | ${mdCell(x.reason)} |`), "");
  }
  out.push("## The CFO policy used", "", "| Rule | Value |", "| --- | --- |", ...Object.entries(r.policy.values).map(([k, v]) => `| \`${k}\` | ${v === "" ? "(not set)" : mdCell(v)} |`), "");
  out.push("## What a replay cannot know", "", ...r.limits.map((l) => `- ${l}`), "", "Made with `npm run shadow` (docs/shadow/README.md).", "");
  return out.join("\n");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The report as one self-contained HTML page: no script, no outside file, everything escaped. */
export function shadowHtml(r: ShadowReport): string {
  const s = r.summary;
  const card = (o: ShadowOutcome) => `<div class="card ${o}"><div class="n">${s.outcomes[o].count}</div><div class="l">${esc(WORDS[o])}</div><div class="t">${esc(totals(r, o))}</div></div>`;
  const caught = [["Duplicates", s.duplicates_caught], ["Possible duplicates", s.possible_duplicates], ["IBAN changes", s.iban_changes_caught], ["Lookalike names", s.lookalike_names], ["Above usual", s.above_usual], ["Invalid IBANs", s.invalid_ibans]] as const;
  const rows = r.rows.map((x) => `<tr><td class="num">${x.line}</td><td>${esc(x.supplier)}</td><td>${esc(x.invoice_no)}</td><td>${esc(x.invoice_date)}</td><td class="num">${esc(`${x.currency} ${x.amount}`)}</td><td>${x.account_last4 ? `…${esc(x.account_last4)}` : "none"}</td><td><span class="pill ${x.outcome}">${esc(SHORT[x.outcome])}</span></td><td>${esc(reasonOf(x))}</td></tr>`).join("\n");
  const refused = r.refused.length
    ? `<h2>Rows refused</h2><p>Not replayed: each is listed with its line in the file and why.</p><table><thead><tr><th class="num">Line</th><th>Why</th></tr></thead><tbody>${r.refused.map((x) => `<tr><td class="num">${x.line}</td><td>${esc(x.reason)}</td></tr>`).join("")}</tbody></table>`
    : "";
  const agents = r.mode.agents === "off" ? "off (code's checks only, no model)" : `on: the Checker agent (${r.mode.agents.model}), cap USD ${r.mode.agents.cap_usd}, spent USD ${r.mode.agents.spent_usd}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Shadow mode report</title>
<style>
:root{--bg:#ffffff;--fg:#111827;--muted:#6b7280;--line:#e5e7eb;--card:#f9fafb;--ok:#047857;--cfo:#b45309;--held:#b91c1c;--note:#fef3c7}
@media (prefers-color-scheme: dark){:root{--bg:#0b1220;--fg:#e5e7eb;--muted:#9ca3af;--line:#1f2937;--card:#111827;--ok:#34d399;--cfo:#fbbf24;--held:#f87171;--note:#3b2f0b}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1100px;margin:0 auto;padding:24px 16px}
h1{font-size:24px;margin:0 0 8px}h2{font-size:18px;margin:28px 0 8px}
.note{background:var(--note);border-radius:8px;padding:10px 12px}
.muted{color:var(--muted)}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin:12px 0}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px}
.card .n{font-size:28px;font-weight:700}.card.paid_alone .n{color:var(--ok)}.card.to_cfo .n{color:var(--cfo)}.card.held .n{color:var(--held)}
.card .t{color:var(--muted);font-size:13px}
.caught{display:flex;flex-wrap:wrap;gap:8px;padding:0;list-style:none}.caught li{border:1px solid var(--line);border-radius:999px;padding:4px 10px}
.wrap{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}
.num{text-align:right;white-space:nowrap}
.pill{border-radius:999px;padding:2px 8px;font-size:12px;white-space:nowrap;border:1px solid currentColor}.pill.paid_alone{color:var(--ok)}.pill.to_cfo{color:var(--cfo)}.pill.held{color:var(--held)}
code{font-size:13px}
</style>
</head>
<body>
<main>
<h1>Shadow mode: what Purser would have done</h1>
<p class="note">${esc(r.note)}</p>
<p class="muted">${r.source ? `File: <code>${esc(r.source.name)}</code> (SHA-256 <code>${esc(r.source.sha256.slice(0, 16))}…</code>). ` : ""}Limit to pay alone: ${esc(r.policy.alone_limit)} (${esc(r.policy.alone_limit_source)}). Agents: ${esc(agents)}.</p>
<h2>Summary</h2>
<p>${s.rows} paid invoices replayed${s.refused ? `, ${s.refused} rows refused` : ""}.</p>
<div class="cards">${card("paid_alone")}${card("to_cfo")}${card("held")}</div>
<ul class="caught">${caught.map(([k, n]) => `<li>${esc(k)}: <strong>${n}</strong></li>`).join("")}</ul>
<h2>Each invoice</h2>
<div class="wrap"><table><thead><tr><th class="num">Line</th><th>Supplier</th><th>Invoice</th><th>Date</th><th class="num">Amount</th><th>Account</th><th>Purser would have</th><th>Why</th></tr></thead>
<tbody>
${rows}
</tbody></table></div>
${refused}
<h2>The CFO policy used</h2>
<div class="wrap"><table><tbody>${Object.entries(r.policy.values).map(([k, v]) => `<tr><td><code>${esc(k)}</code></td><td>${v === "" ? "(not set)" : esc(v)}</td></tr>`).join("")}</tbody></table></div>
<h2>What a replay cannot know</h2>
<ul>${r.limits.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
<p class="muted">Made with <code>npm run shadow</code> (docs/shadow/README.md).</p>
</main>
</body>
</html>
`;
}
