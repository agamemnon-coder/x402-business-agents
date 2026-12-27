<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Cookie statement

**No tracking cookies, no advertising, no cookie banner: the few cookies Purser sets are strictly necessary for a sign-in you start yourself, visitor counting is cookieless, and your browser keeps your settings on your own device.**

[![Template, not legal advice](https://img.shields.io/badge/template-not_legal_advice-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Reviewed by counsel: no](https://img.shields.io/badge/reviewed_by_counsel-no-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Tracking cookies: none](https://img.shields.io/badge/tracking_cookies-none-007f78?style=flat-square&labelColor=0b1c2c)](#1-in-short)&nbsp;[![Nederlands](https://img.shields.io/badge/Nederlands-cookieverklaring-007f78?style=flat-square&labelColor=0b1c2c)](cookieverklaring.md)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Published |
|---|---|---|---|---|---|
| The maintainer | 1.1 | 27 December 2026 | 21 June 2027, and when a cookie is added | No | At `/cookies`, always |

> [!IMPORTANT]
> **Not legal advice; not reviewed by counsel.** Each cookie below is one the code sets; test/legal-contracts.test.ts
> holds every name and lifetime here equal to the constant in the code that sets it. Published always at `/cookies`;
> the Dutch text, [cookieverklaring.md](cookieverklaring.md), at `/nl/cookies`.

## 1. In short

1. Purser sets **no tracking, analytics or advertising cookies** and does not follow you across sites, so it shows no
   cookie banner.
2. A public page of the site sets no cookie at all. A cookie is set only when you start something that needs one: a
   sign-in, or a step in the demo.
3. Every cookie Purser sets is first-party, `HttpOnly`, `Secure` and limited to this site (`__Host-`), and lives for
   hours or minutes, not months.

## 2. The cookies

| Cookie | Set when | What it holds | Lifetime |
|---|---|---|---|
| `__Host-pilot_oauth` | You choose to sign in with GitHub, Google or Microsoft on the pilot form | The sign-in's state, so the provider's answer can be checked | 10 minutes, removed when the sign-in ends |
| `__Host-pilot_id` | That sign-in finished | The name and e-mail address the provider gave, read once to fill in the form | 10 minutes, removed once read |
| `__Host-kit11_session` | An operator signs in to their approval relay with a passkey | A random session id | 12 hours |
| `__Host-purser-inbox` | The owner opens the pilot inbox | A signed session for the owner only | 8 hours |
| `__Host-purser_try_cfo` | In the hands-on demo, you as the test CFO invite a second approver | A random mark, kept by the server only as its SHA-256, so the same browser cannot also be the second approver | 3 hours |

These are strictly necessary for a service you asked for, so no consent is needed for them (Art. 11.7a(3)(b) of the
Dutch Telecommunications Act).

## 3. Counting visitors without cookies

The site counts by itself how often two pages are opened, Home and Try your invoices: the page's name and the day, and
nothing about you. It sets no cookie, and no page loads a script of another company. You can say no with the switch on
this page. A browser that sends Global Privacy Control or Do Not Track is not counted.

## 4. What your browser keeps

Purser's pages keep some things in your browser's own storage (`localStorage` and `sessionStorage`), on your device
only and never sent to Purser by themselves: your Purser Cloud sign-in for the tab, your settings (language, last
company, layout), the demo's progress and Ask Purser's conversations. The privacy statement lists each key. You can
clear them at any time in your browser.

## 5. Cloudflare's own security cookies

Cloudflare serves the site. When its bot protection or a security challenge is active for a request, Cloudflare may
set a strictly necessary security cookie of its own (such as `__cf_bm` or `cf_clearance`). Purser does not read them.
*Counsel: open. The owner checks in the Cloudflare dashboard which bot and challenge features are on for the zone.*

## 6. Questions

Ask at **privacy@purseragent.com**.

## See also

- [cookieverklaring.md](cookieverklaring.md): the Dutch text.
- The [privacy statement](https://purseragent.com/privacy).
