// The page a named platform admin registers their one passkey on (X-PLAN-002; cloud/src/adminPasskeys.ts). Production
// requires every platform action to carry a fresh admin passkey assertion, so the owner needs a way to make that passkey
// without a terminal. The admin key is typed into the page and used only as the Authorization header of the two calls
// to this origin; it is never stored, logged or sent anywhere else. The passkey is made on the owner's device (Face ID,
// ES256), then proves itself with an assertion over the cloud's register challenge, signed in the sign-in domain
// SHA-256("purser/signin/v1" || challenge) like every sign-in, never an approval's. Its own strict CSP: one nonce, this
// origin only, nothing framed, Trusted Types (the page writes text only).

export const ADMIN_PASSKEY_PATH = "/tools/admin-passkey";

export const adminPasskeyCsp = (n: string) =>
  `default-src 'none'; script-src 'nonce-${n}'; style-src 'nonce-${n}'; img-src 'self' data:; connect-src 'self'; frame-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'`;

const CSS = `body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:24px 16px;max-width:560px;margin-inline:auto;color:#111;background:#fff}
@media (prefers-color-scheme:dark){body{color:#eee;background:#111}input{background:#1b1b1b;color:#eee}}
h1{font-size:1.4rem}label{display:block;margin:16px 0 6px;font-weight:600}input{width:100%;box-sizing:border-box;padding:12px;font:inherit;border:1px solid #888;border-radius:8px}
button{margin-top:16px;width:100%;min-height:48px;font:inherit;font-weight:600;border:0;border-radius:8px;background:#1f2937;color:#fff}
#out{margin-top:16px;white-space:pre-wrap}.muted{color:#666}`;

const JS = `const b64u=(b)=>{let s='';for(const x of new Uint8Array(b))s+=String.fromCharCode(x);return btoa(s).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'')};
const fromB64u=(s)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((s.length+3)%4)),c=>c.charCodeAt(0));
const signInCh=async(s)=>{const t=new TextEncoder().encode('purser/signin/v1'),n=fromB64u(s),u=new Uint8Array(t.length+n.length);u.set(t,0);u.set(n,t.length);return new Uint8Array(await crypto.subtle.digest('SHA-256',u))};
const out=document.getElementById('out');const say=(t)=>{out.textContent=t};
const rpId=document.querySelector('meta[name="purser-rp"]').content;
async function call(key,path,body){const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+key},body:JSON.stringify(body)});let j={};try{j=await r.json()}catch{}if(!r.ok)throw new Error((j&&j.error)||('HTTP '+r.status));return j}
document.getElementById('go').addEventListener('click',async()=>{
  const field=document.getElementById('key');const key=field.value.trim();field.value='';
  if(!key){say('Paste your admin key first.');return}
  try{
    say('Asking Purser for a challenge…');
    const ch=await call(key,'/v1/admin/passkey/challenge',{purpose:'register'});
    say('Make the passkey on this device (Face ID)…');
    const cred=await navigator.credentials.create({publicKey:{rp:{id:rpId,name:'Purser platform admin'},user:{id:crypto.getRandomValues(new Uint8Array(16)),name:'purser-admin',displayName:'Purser platform admin'},challenge:crypto.getRandomValues(new Uint8Array(32)),pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection:{residentKey:'preferred',userVerification:'required'},attestation:'none',timeout:120000}});
    const spki=new Uint8Array(cred.response.getPublicKey());const pt=spki.slice(spki.length-65);
    if(pt[0]!==4||cred.response.getPublicKeyAlgorithm()!==-7)throw new Error('this device made no P-256 (ES256) passkey');
    say('Prove it once more (Face ID)…');
    const a=await navigator.credentials.get({publicKey:{rpId,challenge:await signInCh(ch.challenge),allowCredentials:[{type:'public-key',id:cred.rawId}],userVerification:'required',timeout:120000}});
    const done=await call(key,'/v1/admin/passkey',{challenge_id:ch.challenge_id,credential_id:b64u(cred.rawId),x:b64u(pt.slice(1,33)),y:b64u(pt.slice(33,65)),assertion:{authenticatorData:b64u(a.response.authenticatorData),clientDataJSON:b64u(a.response.clientDataJSON),signature:b64u(a.response.signature)}});
    say('Registered for admin '+done.admin+'. From now on every platform action asks this passkey (Face ID). Close this page.');
  }catch(e){say('Not registered: '+(e&&e.message?e.message:String(e)))}
});`;

export function adminPasskeyPage(n: string, cfg: { rpId: string }): string {
  const rp = cfg.rpId.replace(/[^a-z0-9.-]/gi, "");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">
<meta name="purser-rp" content="${rp}">
<title>Admin passkey · Purser</title><style nonce="${n}">${CSS}</style></head><body>
<h1>Register your admin passkey</h1>
<p class="muted">Once per admin. Your admin key is used for two calls to this site and is not kept. The passkey stays on this device; Face ID unlocks it.</p>
<label for="key">Admin key</label><input id="key" type="password" autocomplete="off" spellcheck="false" placeholder="pck_…">
<button id="go" type="button">Register with Face ID</button>
<p id="out" role="status" aria-live="polite"></p>
<noscript><p>This page needs JavaScript to make the passkey.</p></noscript>
<script type="module" nonce="${n}">${JS}</script>
</body></html>`;
}
