// The public passport verifier page (20 Dec 2026; GET /v1/agents/verify, cloud/src/agentPassRoutes.ts): paste an agent
// passport or its Verifiable Credential, see who authorized it, what it may do, when it ends, its chain and whether it
// is revoked. No sign-in. The page posts what was pasted to POST /v1/agents/verify, which parses it with zod, checks it
// against the company's published keys and stores nothing of it. For a credential it shows each proof and whether it
// passed (20 Dec 2026): Purser's own (Ed25519 + ML-DSA-65, required) and the standard W3C one (eddsa-jcs-2022). Everything shown is written with textContent: a
// passport's names are the issuer's data, never markup. Its own nonce CSP: no other script, style or connection.
import { TT_NONE_CSP } from "../../src/ui/trustedTypes.js";

const nonceOf = (): string => Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");

const CSS = `:root{color-scheme:light dark;--bg:#fafafa;--fg:#0a0a0a;--mute:#737373;--line:#e5e5e5;--card:#fff;--ok:#16a34a;--bad:#dc2626;--warn:#d97706;--acc:#007f78}
@media (prefers-color-scheme:dark){:root{--bg:#0a0a0a;--fg:#fafafa;--mute:#a3a3a3;--line:#262626;--card:#141414}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:720px;margin:0 auto;padding:56px 16px 64px}
.mark{display:flex;align-items:center;gap:10px;font-weight:600;letter-spacing:-.01em;margin-bottom:40px}.mark img{width:28px;height:28px;border-radius:8px}
h1{font-size:32px;line-height:1.1;letter-spacing:-.03em;margin:0 0 8px;font-weight:650}.sub{color:var(--mute);margin:0 0 28px}
textarea,input{width:100%;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--fg);background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px;outline:none;transition:border-color .15s}
textarea{min-height:180px;resize:vertical}textarea:focus,input:focus{border-color:var(--acc)}
.row{display:flex;gap:10px;margin-top:10px}.row input{flex:1;font-family:inherit;font-size:15px}
button{border:0;border-radius:14px;padding:0 22px;min-height:48px;font:600 15px/1 inherit;background:var(--fg);color:var(--bg);cursor:pointer}button:disabled{opacity:.5}
#out{margin-top:32px;display:none}.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:20px 22px;margin-bottom:12px}
.pill{display:inline-flex;align-items:center;gap:8px;font-weight:600;font-size:14px;border-radius:999px;padding:6px 12px;background:color-mix(in srgb,var(--c) 12%,transparent);color:var(--c)}
.pill::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--c)}
.grid{display:grid;grid-template-columns:140px 1fr;gap:10px 16px;margin-top:16px}.k{color:var(--mute);font-size:14px}.v{overflow-wrap:anywhere}
.chain{list-style:none;margin:0;padding:0}.chain li{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px solid var(--line)}.chain li:first-child{border-top:0}
.why{color:var(--mute);font-size:14px;margin-top:12px}.foot{color:var(--mute);font-size:13px;margin-top:40px}
@media (max-width:520px){.grid{grid-template-columns:1fr}.row{flex-direction:column}h1{font-size:28px}}`;

const JS = `const $=(s)=>document.querySelector(s);
const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!==undefined)e.textContent=String(x);return e;};
const money=(c,cur)=>new Intl.NumberFormat(undefined,{style:"currency",currency:cur}).format(c/100);
const COLORS={active:"var(--ok)",revoked:"var(--bad)",expired:"var(--warn)",not_yet_valid:"var(--warn)",invalid:"var(--bad)"};
const LABELS={active:"Valid",revoked:"Revoked",expired:"Expired",not_yet_valid:"Not valid yet",invalid:"Not valid"};
const PROOFS={"purser-ed25519-mldsa65-2026":"Purser's proof (Ed25519 + ML-DSA-65)","eddsa-jcs-2022":"W3C Data Integrity (eddsa-jcs-2022)"};
const RESULTS={passed:["Passed","var(--ok)"],failed:["Failed","var(--bad)"],absent:["Not included","var(--mute)"]};
function grid(rows){const g=el("div","grid");for(const [k,v] of rows){if(v===undefined||v===null||v==="")continue;g.append(el("div","k",k),el("div","v",v));}return g;}
function show(r){const out=$("#out");out.replaceChildren();out.style.display="block";
 const st=r.status||"invalid";const head=el("div","card");const p=el("span","pill",LABELS[st]||st);p.style.setProperty("--c",COLORS[st]||"var(--bad)");head.append(p);
 if(r.reason)head.append(el("div","why",r.reason));out.append(head);
 if(r.proofs&&r.proofs.length){const c=el("div","card");const ul=el("ul","chain");for(const x of r.proofs){const li=el("li");const [w,col]=RESULTS[x.result]||[x.result,"var(--bad)"];const s=el("span","pill",w);s.style.setProperty("--c",col);li.append(el("span","",PROOFS[x.cryptosuite]||x.cryptosuite),s);ul.append(li);}c.append(ul);out.append(c);}
 if(!r.passport)return;const m=r.passport.mandate;
 const a=el("div","card");a.append(grid([["Authorized by",r.authorized_by.cfo+" · "+r.authorized_by.company],["Agent",r.passport.agent.name+" ("+r.passport.agent.id+")"],["Sub-passport",r.issued_under?r.issued_under.label:""],
  ["Per payment",money(m.per_payment_cents,m.currency)],["Per day",money(m.per_day_cents,m.currency)],["Per month",money(m.per_month_cents,m.currency)],
  ["Payees",m.payees],["Categories",(m.categories||[]).join(", ")||"Any"],["Actions",(r.passport.scopes||[]).join(", ")||"None"],
  ["Valid",new Date(m.valid_from).toLocaleDateString()+" – "+new Date(m.valid_until).toLocaleDateString()],["Above the limits","The CFO approves each payment with Face ID"]]));out.append(a);
 if(r.chain&&r.chain.length){const c=el("div","card");const ul=el("ul","chain");for(const l of r.chain){const li=el("li");li.append(el("span","",(l.depth?"↳ ".repeat(l.depth):"")+l.agent),el("span","k",LABELS[l.status]||l.status));ul.append(li);}c.append(ul);out.append(c);}}
$("#f").addEventListener("submit",async(e)=>{e.preventDefault();const b=$("#go");b.disabled=true;
 let doc;try{doc=JSON.parse($("#doc").value);}catch{show({status:"invalid",reason:"That is not JSON."});b.disabled=false;return;}
 const body={document:doc.document??doc};if(doc.chain)body.chain=doc.chain;const co=$("#co").value.trim();if(co)body.company=co;
 try{const r=await fetch("/v1/agents/verify",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});const j=await r.json();show(j.status?j:{status:"invalid",reason:j.error||j.reason||"Not verified."});}
 catch{show({status:"invalid",reason:"Purser did not answer."});}b.disabled=false;});`;

/** The verifier page itself: a form, and a result drawn from POST /v1/agents/verify. */
export function verifierPage(): Response {
  const nonce = nonceOf();
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Verify an agent passport · Purser</title><meta name="description" content="Check who authorized an AI agent, what it may spend and do, when that ends, and whether it was revoked.">
<link rel="icon" href="/favicon.svg"><style nonce="${nonce}">${CSS}</style></head><body><main>
<div class="mark"><img src="/favicon.svg" alt="">Purser</div>
<h1>Verify an agent passport</h1><p class="sub">Who authorized it, what it may do, when it ends.</p>
<form id="f"><textarea id="doc" spellcheck="false" placeholder="Paste a passport or credential (JSON)" aria-label="Passport or credential" required></textarea>
<div class="row"><input id="co" placeholder="Company address (optional for a credential)" aria-label="Company address" autocomplete="off"><button id="go" type="submit">Verify</button></div></form>
<section id="out" aria-live="polite"></section>
<p class="foot">Checked against the company's published keys and its DID document. Nothing you paste is kept.</p>
</main><script nonce="${nonce}">${JS}</script></body></html>`;
  return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
    "content-security-policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; ${TT_NONE_CSP}` } });
}
