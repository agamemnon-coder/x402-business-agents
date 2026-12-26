// The page a named platform admin registers their one passkey on (X-PLAN-002; cloud/src/adminPasskeys.ts). Every
// deployment has this page and its own passkeys, and requires every platform action to carry a fresh admin passkey assertion, so the owner needs a way to make that passkey
// without a terminal. The admin key is typed into the page and used only as the Authorization header of the two calls
// to this origin; it is never stored, logged or sent anywhere else. The passkey is made on the owner's device (Face ID,
// ES256), then proves itself with an assertion over the cloud's register challenge, signed in the sign-in domain
// SHA-256("purser/signin/v1" || challenge) like every sign-in, never an approval's. Its own strict CSP: one nonce, this
// origin only, nothing framed, Trusted Types (the page writes text only).

import { securityMarkSvg } from "../../src/ui/brand/securityMark.js";

export const ADMIN_PASSKEY_PATH = "/tools/admin-passkey";

export const adminPasskeyCsp = (n: string) =>
  `default-src 'none'; script-src 'nonce-${n}'; style-src 'nonce-${n}'; img-src 'self' data:; connect-src 'self'; frame-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'`;

// 11 Dec 2026 (the owner: "a tighter screen; there seems to be no security on it"; then: "all security is Purser Security": its mark on top): the site's navy, one card, and what
// guards the step said on it: the key is never kept, Purser never gets the passkey's private key, every admin action asks it.
const CSS = `:root{color-scheme:dark}*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px 16px;font:400 16px/1.5 Inter,system-ui,-apple-system,sans-serif;color:#edf3ff;background:radial-gradient(60% 50% at 80% 0%,rgba(63, 208, 191,.12),transparent 70%),#020814;-webkit-font-smoothing:antialiased}
main{width:100%;max-width:460px;padding:28px 24px;border-radius:20px;background:linear-gradient(180deg,rgba(19, 37, 54,.92),rgba(5,13,30,.92));border:1px solid rgba(63, 208, 191,.18);box-shadow:0 30px 70px -30px rgba(0,0,0,.9)}
.brand{display:flex;align-items:center;gap:14px;margin-bottom:22px}.brand svg{flex:none;filter:drop-shadow(0 10px 24px rgba(63, 208, 191,.35))}.brand span{display:flex;align-items:baseline;gap:10px}.brand b{font-size:20px;font-weight:600;letter-spacing:-.01em}.brand em{font-style:normal;font-size:12px;font-weight:600;letter-spacing:.32em;color:#3fd0bf}
h1{font-size:24px;font-weight:400;letter-spacing:-.02em;margin:0 0 6px}.muted{color:#a8b7d4;font-size:14.5px;margin:0}
ul{list-style:none;margin:18px 0 4px;padding:0;display:grid;gap:8px}li{display:flex;gap:10px;align-items:center;font-size:13.5px;color:#e2eaec}
li i{flex:none;width:8px;height:8px;border-radius:50%;background:#3fd0bf;box-shadow:0 0 8px #3fd0bf}
label{display:block;margin:20px 0 6px;font-size:13px;font-weight:500;color:#a8b7d4}
input{width:100%;padding:13px 14px;font:inherit;color:#edf3ff;background:#030b1c;border:1px solid rgba(63, 208, 191,.22);border-radius:12px;outline:none}
input:focus{border-color:#3fd0bf;box-shadow:0 0 0 4px rgba(63, 208, 191,.16)}
button{margin-top:16px;width:100%;min-height:52px;font:inherit;font-weight:500;border:0;border-radius:14px;color:#132536;background:linear-gradient(112deg,#e2eaec,#3fd0bf 60%,#3fd0bf);box-shadow:0 12px 30px -12px rgba(63, 208, 191,.6);cursor:pointer}
#out{margin:16px 0 0;white-space:pre-wrap;font-size:14px;color:#e2eaec}#out:empty{display:none}`;

/** What a page needs to have a passkey sign in the sign-in domain: this page's and the owner's on /v1/try/ops (./try/adminPage.ts). */
export const ADMIN_SIGN_JS = `const b64u=(b)=>{let s='';for(const x of new Uint8Array(b))s+=String.fromCharCode(x);return btoa(s).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'')};
const fromB64u=(s)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((s.length+3)%4)),c=>c.charCodeAt(0));
const signInCh=async(s)=>{const t=new TextEncoder().encode('purser/signin/v1'),n=fromB64u(s),u=new Uint8Array(t.length+n.length);u.set(t,0);u.set(n,t.length);return new Uint8Array(await crypto.subtle.digest('SHA-256',u))};`;

const JS = `${ADMIN_SIGN_JS}
const out=document.getElementById('out');const say=(t)=>{out.textContent=t};
const rpId=document.querySelector('meta[name="purser-rp"]').content;
async function call(key,path,body){const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+key},body:JSON.stringify(body)});let j={};try{j=await r.json()}catch{}if(!r.ok)throw new Error((j&&j.error)||('HTTP '+r.status));return j}
document.getElementById('go').addEventListener('click',async()=>{
  const field=document.getElementById('key');const key=field.value.trim();field.value='';
  if(!key){say('Paste your admin key first.');return}
  ${/* The two keys look alike (16 Dec 2026): a company owner's starter key is not an admin key, and says so before any call. */""}
  if(key.startsWith('pck_')){say('That is a starter key (pck_…), for the owner of a company. This page takes your admin key, which starts with pak_.');return}
  if(!key.startsWith('pak_')){say('An admin key starts with pak_. Make one on the admin key page, then add its entry to ADMIN_KEYS.');return}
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
  }catch(e){const m=e&&e.message?e.message:String(e);say(m==='platform admin only'?'Not registered: this Purser Cloud does not know this key yet. Add its entry line to the ADMIN_KEYS secret of the deployment at '+location.host+' and deploy, then try again.':'Not registered: '+m)}
});`;

export function adminPasskeyPage(n: string, cfg: { rpId: string }): string {
  const rp = cfg.rpId.replace(/[^a-z0-9.-]/gi, "");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">
<meta name="purser-rp" content="${rp}">
<title>Admin passkey · Purser</title><style nonce="${n}">${CSS}</style></head><body><main>
<div class="brand">${securityMarkSvg("dark", 52).trim()}<span><b>Purser</b><em>SECURITY</em></span></div>
<h1>Register your admin passkey</h1>
<p class="muted">Once per admin, on the device you will approve platform actions with.</p>
<ul><li><i></i>Your admin key is used for two calls to this site and is never kept.</li><li><i></i>Purser never gets the passkey's private key; Face ID unlocks it.</li><li><i></i>From then on every platform action asks this passkey.</li></ul>
<label for="key">Admin key</label><input id="key" type="password" autocomplete="off" spellcheck="false" placeholder="pak_…">
<button id="go" type="button">Register with Face ID</button>
<p id="out" role="status" aria-live="polite"></p>
<noscript><p>This page needs JavaScript to make the passkey.</p></noscript>
<script type="module" nonce="${n}">${JS}</script>
</main></body></html>`;
}
