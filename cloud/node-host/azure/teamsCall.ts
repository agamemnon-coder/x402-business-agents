// "Ask for the key" (../../src/askKey.ts) inside Teams: a panel beside the meeting, the same as a tab, where somebody asks a colleague for their key,
// and the page on the meeting's stage that everybody in it sees. What is asked, what it means and how it ends is the core's; the pictures too
// (../../src/askKeyView.ts, askKeyPage.ts). Here is only where they stand, and how Teams says who asks.
//
//   the panel   asks with the token Teams gives it (./teamsToken.ts), for a person who tied their account (./teamsTies.ts). Somebody who is no owner
//               and no CFO ties it "to ask only": that tie opens this and nothing else: the names and roles of colleagues, no list, no invoice and no amount
//   the stage   holds a first name, the two digits and how it ended. Its address is a random one of that question alone
//   answering   never here. A frame in Teams may not ask for a passkey, and this one does not try: whoever is asked answers in their own browser
//
//   https://learn.microsoft.com/en-us/microsoftteams/platform/apps-in-teams-meetings/build-apps-for-teams-meeting-stage (13 July 2026)
//   https://learn.microsoft.com/en-us/microsoftteams/platform/apps-in-teams-meetings/build-tabs-for-meeting (13 October 2026): on a desktop, and in a
//   browser in the developer preview only. In a call with another organisation the panel does not work; the same button is in Purser itself.
import { ROUTES } from "../../src/app.js";
import { KEY_ASK_JS, KEY_COMMON_JS, KEY_STAGE_JS } from "../../src/askKeyPage.js";
import { KEY_CSS, KEY_THEMES, KEY_VIEW_JS } from "../../src/askKeyView.js";
import { randomToken } from "../../src/crypto.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import type { Share } from "./teams.js";
import { json, type Ctx } from "./teamsOutlook.js";
import { js, langOf, tabHeaders, TEAMS_JS, themeOf } from "./teamsTab.js";
import type { Asker } from "./teamsTies.js";

type Route = (typeof ROUTES)[number];
/** A question that is open is looked at every second and a half. */
const LOOKS: Share = { of: "teams-call", address: 600, person: 60 };
const STAGE_ID = /^[A-Za-z0-9_-]{16,300}$/;

/** What both pages do first: whether it is Teams that shows them, and in which colours. Without Teams they still work, as a page in a browser. */
const BEFORE = String.raw`
const T=window.microsoftTeams,ORIGIN=__ORIGIN__,WT=__WORDS__,late=(x,ms)=>Promise.race([x,new Promise((_ok,no)=>setTimeout(()=>no(new Error('late')),ms))]),theme=(t)=>{document.documentElement.dataset.theme=t==='dark'||t==='glass'?'dark':t==='contrast'?'contrast':'default'};
let inTeams=false;const ready=(async()=>{try{await late(T.app.initialize(),8000);inTeams=true;const c=await late(T.app.getContext(),5000);theme(c.app.theme);IK.setLang(/^nl\b/i.test(c.app.locale||'')?'nl':'en');T.app.registerOnThemeChangeHandler(theme)}catch(e){}})();
`;
const PANEL = String.raw`
const HOME=null,OUT=(u)=>()=>{const at=ORIGIN+u;if(inTeams)T.app.openLink(at).catch(()=>window.open(at,'_blank','noopener'));else window.open(at,'_blank','noopener')};let why='tie';
${/* On the stage where Teams lets this person put it there (a presenter or organiser, in a meeting, on a desktop); else as a page in the browser, to share by hand. */""}
const SHARE=(u)=>{const page=OUT(u);try{T.meeting.shareAppContentToStage((e,ok)=>{if(!ok)page()},ORIGIN+'/v1/teams/call/stage?id='+encodeURIComponent(u.split('/').pop()))}catch(e){page()}};
const signIn=()=>{IK.draw(root,'',[h(W('who_h')),p(WT[IK.lang][why]),why==='tie'?go(WT[IK.lang].tie_go,OUT('/#/connections')):go(W('again'),()=>start())],{})};
const mineGet=async(path,o)=>{let t;try{await ready;t=await late(T.authentication.getAuthToken(),20000)}catch(e){why='token';return {status:401,d:{}}}
  const r=await fetch('/v1/teams/its-me'+path,{...o,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',headers:{...(o&&o.body?{'content-type':'application/json'}:{}),authorization:'Bearer '+t}}),d=await r.json().catch(()=>null);
  if(r.status===401||r.status===403){why=r.status===403?'tie':'token';return {status:401,d:{}}}return {status:r.status,d:d||{}}};
`;
const WORDS = {
  en: { tie: "Tie this Teams account to you once, in Purser, with your passkey. Then you can ask a colleague for their key here.", tie_go: "Tie it in Purser", token: "Teams does not say who you are now. Try again, or ask in Purser itself." },
  nl: { tie: "Koppel dit Teams-account één keer aan jou, in Purser, met je passkey. Daarna kun je hier een collega om de sleutel vragen.", tie_go: "Koppel het in Purser", token: "Teams zegt nu niet wie je bent. Probeer het opnieuw, of vraag het in Purser zelf." },
} as const;

export function callPage(o: { origin: string; nonce: string; lang: "en" | "nl"; theme: string; stage: string | null; lib?: { src: string; integrity: string } }): string {
  const lib = o.lib ?? TEAMS_JS, before = BEFORE.replace("__ORIGIN__", () => js(o.origin)).replace("__WORDS__", () => js(WORDS));
  return `<!doctype html><html lang="${o.lang}" data-theme="${o.theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Purser</title><style nonce="${o.nonce}">${KEY_CSS}${KEY_THEMES}</style></head><body><div id="ik"></div>
<script nonce="${o.nonce}" src="${lib.src}" integrity="${lib.integrity}" crossorigin="anonymous"></script>
<script nonce="${o.nonce}">(()=>{'use strict';${KEY_VIEW_JS}${KEY_COMMON_JS}IK.setLang(${js(o.lang)});const ID=${js(o.stage ?? "")};${before}${o.stage === null ? PANEL + KEY_ASK_JS : `ready.then(()=>{${KEY_STAGE_JS}});`}})();</script></body></html>`;
}

export function callRoutes(d: { sql: Sql; origin: string; asker: (c: Ctx, share: Share) => Promise<Asker | Response> }): Route[] {
  const html = (c: Ctx, stage: string | null): Response => { const nonce = randomToken(16), q = c.url.searchParams; return new Response(callPage({ origin: d.origin, nonce, lang: langOf(q.get("lang")), theme: themeOf(q.get("theme")), stage }), { status: 200, headers: tabHeaders(nonce) }); };
  /** The core's own route, as this person signed in another way than with a passkey: it may ask, and nothing of what it may do is more than that. */
  const core = (method: "GET" | "POST", path: string) => async (c: Ctx): Promise<Response> => {
    const t = await d.asker(c, LOOKS);
    if (t instanceof Response) return t;
    const it = ROUTES.find((r) => r.method === method && r.path === path)!;
    return it.run({ ...c, db: new TenantDb(d.sql, t.tenant_id), caller: { tenantId: t.tenant_id, kind: "session", principal: t.user_id, user: t.user_id, role: t.role, scopes: new Set(["read"]), via: "oidc", ...(t.asks_only ? { asksOnly: true as const } : {}) } });
  };
  const auth = "Authorization: Bearer <the token Teams gives the panel>, of an account that is tied, also one that is tied to ask only, which neither asks nor reads an amount. It approves and pays nothing.";
  return [
    { method: "GET", path: "/v1/teams/call", need: "public", summary: "The page of \"Ask for the key\" beside a meeting in Teams, and as a tab. It holds nothing of a company; only Teams, Outlook and Microsoft 365 may show it in a frame.", run: async (c) => html(c, null) },
    { method: "GET", path: "/v1/teams/call/stage", need: "public", summary: "The page for the meeting's stage: ?id= of one question. It reads GET /v1/its-me/stage/{id}: a first name, the two digits and how it ended.", run: async (c) => { const id = c.url.searchParams.get("id") ?? ""; return STAGE_ID.test(id) ? html(c, id) : json(404, { error: "there is no such question" }); } },
    { method: "GET", path: "/v1/teams/its-me", need: "public", summary: `The same as GET /v1/its-me, for the panel in Teams. ${auth}`, run: core("GET", "/v1/its-me") },
    { method: "POST", path: "/v1/teams/its-me", need: "public", summary: `The same as POST /v1/its-me, for the panel in Teams. ${auth}`, run: core("POST", "/v1/its-me") },
    { method: "GET", path: "/v1/teams/its-me/{id}", need: "public", summary: `The same as GET /v1/its-me/{id}, for the panel in Teams. ${auth}`, run: core("GET", "/v1/its-me/{id}") },
    { method: "POST", path: "/v1/teams/its-me/{id}", need: "public", summary: `The same as POST /v1/its-me/{id}, for the panel in Teams: take one's own question back, or say that one saw a "not me". ${auth}`, run: core("POST", "/v1/its-me/{id}") },
  ];
}
