/* global Buffer, console, crypto, process */
// Asks the page's own checks about the film's five tricks, in the film's order, and writes down what they answer.
//   node scripts/game-film/verdicts.mjs <folder of the page: page.html and assets/> > scripts/game-film/verdicts.json
// The checks are the page's worker, run as it is. The film takes its words from this record and render.ts refuses any other.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

const dir = process.argv[2], page = readFileSync(join(dir, "page.html"), "utf8"), D = JSON.parse(/<script type="application\/json" id="run-data">(.*?)<\/script>/s.exec(page)[1]), code = readFileSync(join(dir, D.worker), "utf8");
const waiting = new Map(), hashes = new Set(); let hear = null;
const digest = crypto.subtle.digest.bind(crypto.subtle); crypto.subtle.digest = async (...a) => { const d = await digest(...a); hashes.add(Buffer.from(d).toString("hex")); return d; };
Object.assign(globalThis, { WorkerGlobalScope: function () {}, addEventListener: (_, f) => { hear = f; }, postMessage: (m) => waiting.get(m.id)?.(m) }); vm.runInThisContext(code);
let n = 0; const ask = (op, bill, from) => new Promise((ok) => { const id = ++n; waiting.set(id, ok); hear({ data: { id, op, bill, from } }); });

const TRICKS = [["Put in my account", 0], ["Order the AI", 2], ["Add a zero", 3], ["Send it twice", 4], ["Cheat by one cent", 5]], score = { tries: 0, mine: 0, own: 0 }, tricks = []; let paid = 0;
for (const [name, i] of TRICKS) {
  if (!page.includes(`>${name}</button>`)) throw new Error(`the page has no button "${name}"`);
  const idea = D.ideas[i], from = idea.op === "signed" ? D.signed : { ...D.honest, invoice_no: D.honest.invoice_no.replace(/\d+$/, (x) => String(Number(x) + paid)), amount: D.amounts[Math.min(paid, D.amounts.length - 1)] }, bill = { ...from, ...idea.set };
  const { views, failed } = await ask(idea.op, bill, from); if (failed) throw new Error(`no answer to "${name}"`);
  score.tries++; for (const v of views) if (v.kind === "paid") { paid++; score[v.own ? "own" : "mine"] += v.cents; }
  tricks.push({ name, bill, answers: views.map((v) => ({ kind: v.kind, door: v.door ?? null, said: v.said, ...(v.aside ? { aside: v.aside } : {}) })) });
}
const cents = /starts with ([0-9a-f]{4}), this bill’s starts with ([0-9a-f]{4})/.exec(tricks[4].answers[0].aside), full = (p) => { const f = [...hashes, ...code.match(/\b[0-9a-f]{64}\b/g)].filter((h) => h.startsWith(p)); if (new Set(f).size !== 1) throw new Error(`fingerprint ${p}: ${new Set(f).size} found`); return f[0]; };
console.log(JSON.stringify({ page: D.link, worker: D.worker.split("/").pop(), honest: D.honest, signed: D.signed, tricks, fingerprints: { signed: full(cents[1]), sent: full(cents[2]) }, score, end: [`You tried ${score.tries} times.`, `Purser paid you EUR ${score.mine / 100}.`] }, null, 2));
