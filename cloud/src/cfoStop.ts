// The CFO says no (26 Dec 2026; docs/security/roles.md, "Taking the CFO's say away"). Two things take a CFO's place, and
// both wait 72 hours: the erasure of the CFO (./cfoGone.ts), and an approval key for somebody else, its cooling-off
// (src/engine/host.ts passkeyFinish). The CFO is told of both, and stops both here with one signature of their own
// sign-in passkey. Without a session: an owner may have deactivated them first, so they cannot sign in any more.
//
// It only ever stops. The passkey signs under a tag of its own (src/lib/challengeDomain.ts CFO_STOP_TAG): the signature
// opens no session and approves nothing, and one made for a sign-in stops nothing. The challenge is good once, for five
// minutes. Which passkeys count: the CFO's own, also one an owner removed (cfo_old_passkeys), for a CFO not erased, and
// only against what came after that passkey. So an account an owner made for the purpose stops nothing that was there.
//
// A CFO who was deactivated stops a new approval key for STOP_DAYS after that: long enough to be heard, and a company is
// not held for ever by someone who left. A key another CFO's own key confirmed is a CFO's choice, and stays; not when the
// key that confirmed it is of a kind reported unsafe since: then nobody can say who held it.
//
// The page is Purser's own, English or Dutch by the browser, with one small script and nothing else.
import { verifyAssertion, type AssertionB64 } from "../../worker/src/webauthn.js";
import { cfoStopChallengeOf } from "../../src/lib/challengeDomain.js";
import { AuthError, SIGN_IN_FAILED, takeChallenge } from "./auth.js";
import { endLeave, openLeaves } from "./cfoGone.js";
import type { EngineApi } from "./engine/api.js";
import { logEvent } from "./log.js";
import { isDeactivated } from "./people.js";
import type { Sql } from "./store.js";
import { TenantDb, type Stmt } from "./tenant.js";

export const CFO_STOP_PATH = "/cfo-stop";
/** How long after their deactivation a CFO still stops a new approval key. */
const STOP_DAYS = 30;
/** The company a stop's challenge is made for: none (the passkey says which), and never a sign-in's. */
export const STOP_CHALLENGE = "cfo-stop";

/**
 * Keeps the public half of a CFO's passkey an owner removes, in the same write. A row is never replaced: another key under
 * the same id gets a row of its own, and the same passkey enrolled and removed again counts from the first time.
 */
export const keepOldPasskeyStmt = (tenantId: string, credentialId: string, at: string): Stmt => ({
  sql: "INSERT OR IGNORE INTO cfo_old_passkeys (tenant_id, credential_id, user_id, x, y, created_at, removed_at) SELECT c.tenant_id, c.credential_id, c.user_id, c.x, c.y, c.created_at, ? FROM credentials c JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id WHERE c.tenant_id = ? AND c.credential_id = ? AND u.role = 'cfo' AND u.erased_at IS NULL",
  params: [at, tenantId, credentialId],
});

interface Key { tenant_id: string; user_id: string; x: string; y: string; created_at: string; counter: number | null }
/**
 * The CFO passkeys with this id, in every open company, the oldest first. More than one is no refusal: whoever makes a
 * passkey chooses its id, so an owner could give it to a passkey of their own in a company they made for it (in this one
 * ./auth.ts enrolPasskey refuses that). Whose signature it is, the public key decides (stopAsCfo); a copy is younger than what it copies.
 */
async function cfoKeys(sql: Sql, credentialId: string): Promise<Key[]> {
  return sql.all<Key>(`SELECT k.tenant_id, k.user_id, k.x, k.y, k.created_at, k.counter FROM (
      SELECT tenant_id, credential_id, user_id, x, y, created_at, counter FROM credentials WHERE credential_id = ? UNION ALL
      SELECT tenant_id, credential_id, user_id, x, y, created_at, NULL FROM cfo_old_passkeys WHERE credential_id = ?) k
    JOIN users u ON u.tenant_id = k.tenant_id AND u.id = k.user_id JOIN tenants t ON t.id = k.tenant_id
    WHERE u.role = 'cfo' AND u.erased_at IS NULL AND t.closed_at IS NULL AND k.x <> '' ORDER BY k.created_at, k.tenant_id LIMIT 20`, [credentialId, credentialId]);
}

export interface Stopped { tenantId: string; person: string; removal: string | null; keys: { credential_id: string; person: string | null; voided: string[] }[]; /** The company's engine did not answer, so its new keys were not looked at. */ engineFailed?: true }

/**
 * The signature checked, then everything it stops stopped, in each company where this very passkey is a CFO's (one who is
 * CFO of two may use one passkey for both). Every refusal is a sign-in's: 401 and the same words.
 */
export async function stopAsCfo(sql: Sql, a: { challengeId: string; credentialId: string; assertion: AssertionB64; rpId: string; origin: string; secret: string; now: Date; engine?: ((tenantId: string) => EngineApi) | undefined }): Promise<Stopped[]> {
  const issued = await takeChallenge(sql, a.secret, STOP_CHALLENGE, a.challengeId, a.now), challenge = await cfoStopChallengeOf(issued), out: Stopped[] = [];
  for (const key of await cfoKeys(sql, a.credentialId)) {
    const v = await verifyAssertion(a.assertion, { x: key.x, y: key.y }, { challenge, origin: a.origin, rpId: a.rpId, lastCounter: key.counter ?? 0 });
    if (v.ok && (key.counter === null || (await new TenantDb(sql, key.tenant_id).takeCounter(a.credentialId, v.counter)))) out.push(await stopWith(sql, key, a));
  }
  if (!out.length) throw new AuthError(401, SIGN_IN_FAILED);
  return out;
}
async function stopWith(sql: Sql, key: Key, a: { now: Date; engine?: ((tenantId: string) => EngineApi) | undefined }): Promise<Stopped> {
  const db = new TenantDb(sql, key.tenant_id), at = a.now.toISOString();
  const out: Stopped = { tenantId: key.tenant_id, person: key.user_id, removal: null, keys: [] };
  for (const l of await openLeaves(sql, key.tenant_id)) {
    if (l.person === key.user_id && key.created_at <= l.asked_at && await endLeave(db, l.id, "cfo.leaves_stopped", { by: key.user_id, at, detail: { person: l.person, with: "their own passkey" } })) out.removal = l.id;
  }
  if (a.engine && await stopsKeys(sql, key, a.now)) try {
    const engine = a.engine(key.tenant_id), byCfo = await confirmedByCfo(db);
    for (const k of (await engine.status()).passkeys ?? []) {
      if (!k.cooling_until || !k.enrolled_at || k.enrolled_at < key.created_at || (k.how === "endorsed" && !k.confirmer_stopped && byCfo(k.credential_id))) continue;
      // Also one on their own account: an owner could have put it there. Named so, it is no key's own person who stops it.
      const r = await engine.revokeKey({ credential_id: k.credential_id, by: `cfo-stop:${key.user_id}`, mode: "veto" });
      if (r.ok) out.keys.push({ credential_id: k.credential_id, person: k.person, voided: r.voided });
    }
  } catch (e) {
    logEvent("error", "cfo_stop_engine_failed", { tenant: key.tenant_id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, a.now);
    out.engineFailed = true;
  }
  return out;
}
/** Whether this CFO still stops new approval keys: active, or deactivated less than STOP_DAYS ago. */
async function stopsKeys(sql: Sql, k: Key, now: Date): Promise<boolean> {
  if (!(await isDeactivated(sql, k.tenant_id, k.user_id))) return true;
  const r = await sql.first<{ at: string }>("SELECT deactivated_at AS at FROM people_access WHERE tenant_id = ? AND user_id = ?", [k.tenant_id, k.user_id]);
  return r !== null && Date.parse(r.at) + STOP_DAYS * 86_400_000 > now.getTime();
}
/**
 * Whether the log says a CFO's own approval key confirmed this key (approval_key.added). It names a key by the start of
 * its id, which whoever makes a key chooses: every line with that start must say so, as in ./keyVouch.ts vouchingCfos.
 */
async function confirmedByCfo(db: TenantDb): Promise<(credentialId: string) => boolean> {
  const said = (await db.select<{ detail_json: string }>("security_events", { kind: "approval_key.added" })).map((e) => JSON.parse(e.detail_json) as { credential?: unknown; confirmed_by_role?: unknown });
  return (id) => { const lines = said.filter((d) => d.credential === id.slice(0, 12)); return lines.length > 0 && lines.every((d) => d.confirmed_by_role === "cfo"); };
}

/**
 * The CFOs beside whoever gets a new approval key, not erased: `passkey`, they have one of their own (or had, and an owner
 * removed it); `hears`, they are told of it here: active, or deactivated less than STOP_DAYS ago. `person` themselves
 * too, when their account holds another passkey besides one: an owner can put one of their own there and make the key.
 */
export async function cfosBeside(sql: Sql, tenantId: string, person: string, now: Date): Promise<{ id: string; passkey: boolean; hears: boolean }[]> {
  const rows = await sql.all<{ id: string; off: string | null; n: number }>(`SELECT u.id AS id, a.deactivated_at AS off, (SELECT COUNT(*) FROM credentials c WHERE c.tenant_id = u.tenant_id AND c.user_id = u.id)
      + (SELECT COUNT(*) FROM cfo_old_passkeys k WHERE k.tenant_id = u.tenant_id AND k.user_id = u.id) AS n
    FROM users u LEFT JOIN people_access a ON a.tenant_id = u.tenant_id AND a.user_id = u.id WHERE u.tenant_id = ? AND u.role = 'cfo' AND u.erased_at IS NULL ORDER BY u.id`, [tenantId]);
  const since = new Date(now.getTime() - STOP_DAYS * 86_400_000).toISOString();
  return rows.filter((r) => r.id !== person || Number(r.n) > 1).map((r) => ({ id: r.id, passkey: Number(r.n) > 0, hears: r.off === null || r.off > since }));
}

const WORDS = {
  en: { title: "Stay as CFO", h: "Is someone taking your place as CFO?", p: "Did you get an e-mail that you are removed as CFO, or that someone else gets an approval key? And is that not right? Then press the button and confirm with your passkey. It also works when you can no longer sign in.",
    b: "Stop it", busy: "Confirm with your passkey", removal: "Stopped. You stay CFO.", keys: "Stopped. The new approval key does not work.", both: "Stopped. You stay CFO, and the new approval key does not work.", none: "Nothing was waiting to be stopped. If something did happen, call an owner of your company.",
    told: "Every owner is told about this.", again: "They can ask for it again. You then get an e-mail again.", no: "That did not work. Use a passkey you had as CFO on this Purser Cloud.", busy2: "Purser could not finish this. Wait a minute and press the button again.", off: "The passkey check was stopped. Nothing changed. Try again.", script: "This page needs JavaScript to ask your passkey." },
  nl: { title: "CFO blijven", h: "Neemt iemand jouw plek als CFO in?", p: "Kreeg je een e-mail dat je als CFO wordt verwijderd, of dat iemand anders een goedkeuringssleutel krijgt? En klopt dat niet? Druk dan op de knop en bevestig met je passkey. Het werkt ook als je niet meer kunt inloggen.",
    b: "Stop dit", busy: "Bevestig met je passkey", removal: "Gestopt. Jij blijft CFO.", keys: "Gestopt. De nieuwe goedkeuringssleutel werkt niet.", both: "Gestopt. Jij blijft CFO, en de nieuwe goedkeuringssleutel werkt niet.", none: "Er was niets om te stoppen. Is er toch iets gebeurd? Bel dan een eigenaar van je bedrijf.",
    told: "Elke eigenaar krijgt hier bericht van.", again: "Ze kunnen het opnieuw vragen. Dan krijg je weer een e-mail.", no: "Dat lukte niet. Gebruik een passkey die je hier als CFO had.", busy2: "Purser kon dit niet afmaken. Wacht een minuut en druk opnieuw op de knop.", off: "De passkeycontrole is gestopt. Er is niets veranderd. Probeer het opnieuw.", script: "Deze pagina heeft JavaScript nodig om je passkey te vragen." },
} as const;

export const cfoStopCsp = (n: string) => `default-src 'none'; script-src 'nonce-${n}'; style-src 'nonce-${n}'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'`;
const CSS = `:root{color-scheme:light dark}*{box-sizing:border-box}body{font:18px/1.55 system-ui,sans-serif;max-width:560px;margin:0 auto;padding:48px 20px}h1{font-size:28px;line-height:1.25;margin:0 0 16px}p{margin:0 0 20px}button{font:inherit;font-weight:600;min-height:52px;padding:12px 28px;border:0;border-radius:12px;background:#0b5cad;color:#fff;cursor:pointer}button:disabled{opacity:.6;cursor:default}#out{margin-top:24px;font-weight:600;white-space:pre-line}`;

/** The page. `rpId`: this cloud's relying party. */
export function cfoStopPage(n: string, o: { rpId: string; nl: boolean }): string {
  const w = WORDS[o.nl ? "nl" : "en"], rp = o.rpId.replace(/[^a-z0-9.-]/gi, "");
  const js = `const W=${JSON.stringify(w).replace(/</g, "\\u003c")},RP=${JSON.stringify(rp)};
const b64u=(b)=>{let s='';for(const x of new Uint8Array(b))s+=String.fromCharCode(x);return btoa(s).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'')};
const un=(s)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((s.length+3)%4)),(c)=>c.charCodeAt(0));
const post=async(p,b)=>{const r=await fetch(p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});if(!r.ok)throw new Error(String(r.status));return r.json()};
const go=document.getElementById('go'),out=document.getElementById('out');
go.onclick=async()=>{go.disabled=true;out.textContent=W.busy;try{
  const ch=await post('/v1/auth/cfo-stop/challenge',{}),t=new TextEncoder().encode('purser/cfo-stop/v1'),c=un(ch.challenge),u=new Uint8Array(t.length+c.length);u.set(t,0);u.set(c,t.length);
  let k;try{k=await navigator.credentials.get({publicKey:{rpId:RP,challenge:new Uint8Array(await crypto.subtle.digest('SHA-256',u)),userVerification:'required',timeout:120000}})}catch{out.textContent=W.off;return}
  const r=await post('/v1/auth/cfo-stop',{challenge_id:ch.challenge_id,credential_id:b64u(k.rawId),assertion:{authenticatorData:b64u(k.response.authenticatorData),clientDataJSON:b64u(k.response.clientDataJSON),signature:b64u(k.response.signature)}});
  out.textContent=r.removal||r.keys?[r.removal&&r.keys?W.both:r.removal?W.removal:W.keys,W.told,W.again].join('\\n'):W.none}
catch(e){out.textContent=e.message==='401'?W.no:W.busy2}finally{go.disabled=false}};`;
  return `<!doctype html><html lang="${o.nl ? "nl" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${w.title} · Purser</title><style nonce="${n}">${CSS}</style></head><body><main><h1>${w.h}</h1><p>${w.p}</p><button id="go" type="button">${w.b}</button><p id="out" role="status" aria-live="polite"></p><noscript><p>${w.script}</p></noscript></main><script type="module" nonce="${n}">${js}</script></body></html>`;
}
