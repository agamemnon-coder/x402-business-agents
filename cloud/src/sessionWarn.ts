// The end of a console session, said before it comes (production walkthrough, 3 Dec: a 15-minute session ended with no
// warning, and the person landed on the sign-in, their page lost). Since 12 Dec 2026 a session ends once it sat idle
// too long (15 minutes for an owner or CFO, 30 for an accountant, viewer or clerk) or 8 hours after its sign-in
// (./auth.ts SESSION_IDLE_MS, SESSION_ABSOLUTE_MS): each request the person makes moves its end on, and each answer
// says what is left (x-purser-session-left); the page's own background poll does not. Two minutes before its end the
// console shows a warning whose "Stay signed in" runs a fresh passkey sign-in (the person's Face ID, the existing
// ceremony); when it ends, the page the person was on opens again after they sign in.
//
// The two functions that decide when and where are plain JavaScript in one string, SESSION_JS: the console's script
// carries it as it is (./console.ts), and test/console-session-warn.test.ts runs that same string. One source, the same
// bytes in every build (a function's toString differs between bundlers, and the console page's hash is a published
// record: docs/evidence/approval-page.json).

/** How long before a session's end the console warns: two minutes (WCAG 2.2.1, Timing Adjustable: at least 20 s to act). */
export const SESSION_WARN_MS = 2 * 60 * 1000;
/** How long a page to return to is kept after a session ended: long enough to sign in again, not a day later. */
export const RETURN_KEEP_MS = 30 * 60 * 1000;

/**
 * sessionPhase(exp, now, warnMs): where a session stands at `now` (milliseconds): "none" without one, "live" until the
 * warning, "warn" in the last `warnMs` before its end, "ended" from its end on; `left` is the milliseconds still to go
 * (0 once ended or without one).
 *
 * returnAfterSignIn(saved, slug, now, keepMs): the page to open after a sign-in, from what the console kept when the
 * session ended ({ hash, slug, at }): only for the same company, only while fresh (`keepMs`), only one of the console's
 * own pages (never the sign-in, the first run, an invite, a provider's way back or the platform page), and only in a
 * plain shape (a page, a record's id, a query). One exception: the phone ping's link to an agent ask (#/passports?ask=…),
 * kept before any sign-in with slug "*", opens after any company's sign-in. So does the approval page (./approveView.ts),
 * which is a page of its own and keeps its path: only /approve/{one proposal's id} on this origin, never another address.
 * Anything else: null, and the sign-in opens the Overview as before.
 */
export const SESSION_JS = String.raw`const SESSION_WARN_MS=${SESSION_WARN_MS},RETURN_KEEP_MS=${RETURN_KEEP_MS},APPROVE_PATH=/^\/approve\/[A-Za-z0-9_-]{1,64}$/;
function sessionPhase(exp,now,warnMs){if(typeof exp!=='number'||!Number.isFinite(exp))return {phase:'none',left:0};const left=exp-now;if(left<=0)return {phase:'ended',left:0};return {phase:left<=warnMs?'warn':'live',left}}
function returnAfterSignIn(saved,slug,now,keepMs){if(!saved||typeof saved!=='object')return null;const own=saved.path!==undefined,h=own?saved.path:saved.hash;
  if(typeof h!=='string'||typeof saved.slug!=='string'||typeof saved.at!=='number')return null;
  ${/* An agent ask from the phone ping opens after any sign-in (its company is the one signed in; another's is not found). */""}
  const ask=saved.slug==='*'&&/^#\/passports\?ask=ask_[0-9a-f]{32}$/.test(h);
  ${/* The approval page: exactly its path, whole. It approves nothing by opening, and shows only what this session may read. */""}
  const approval=own&&APPROVE_PATH.test(h);
  if((saved.slug!==slug&&!ask&&!(approval&&saved.slug==='*'))||now<saved.at||now-saved.at>keepMs)return null;
  if(own)return approval?h:null;
  if(!/^#\/[a-z][a-z0-9-]{0,30}(\/[A-Za-z0-9._:%-]{1,120})?(\?[A-Za-z0-9=&._:%-]{0,200})?$/.test(h))return null;
  const page=h.slice(2).split(/[/?]/)[0];if(['sign-in','start','enrol','oidc','guest','connect','platform'].includes(page))return null;
  return h}`;
