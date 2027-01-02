// Every setting on #/settings, once (22 Dec 2026): the page is drawn from this list (settingsOf in ./consoleSettings.ts)
// and the search (Ctrl K, ./consoleShell.ts) finds settings in it, so there is no second list to keep in step. A card
// that is not here is not drawn, and a card this person may not see is neither drawn nor found.
//
// - `see` names who sees it: a rule of SET_SEE in ./consoleSettings.ts, on what GET /v1/me said. The API checks again.
// - `ask` names what only the API knows (is a sign-in account offered, is there a key log): asked when the search needs it.
// - `find` holds other words people type, in both languages: "taal" finds the language in an English portal too.
// - `row`: a line inside a card of the list, with an address of its own.
// The search opens a setting (#/settings?at=<id>). Nothing here can change one.

import { t as tr, type Key } from "../../src/ui/i18n.js";
import { CO_WORDS } from "./consoleCompany.js";
import { EVENTS_CARD_WORDS } from "./consoleEvents.js";
import { ENCRYPTED_WORDS } from "./consoleEncrypted.js";
import { MAILBOX_WORDS } from "./mailboxCard.js";
import { LAPTOP_WORDS } from "./consoleLaptops.js";
import { OWN_BANK_PAGE_WORDS } from "./consoleOwnBank.js";
import { SHADOW_WORDS } from "./consoleShadow.js";
import { WAIT_WORDS } from "./consoleWait.js";
import { SECURITY_WORDS } from "./securityCentreView.js";
import { EVERYONE_WORDS } from "./everyone.js";
import { READING_WORDS } from "./consoleReading.js";

/** Words as [English, Dutch]. */
export type Both = readonly [string, string];
export type See = "all" | "person" | "account" | "real" | "owner" | "notOwner" | "ownerHere" | "ownerReal" | "approver" | "keyInSecurity" | "passkey" | "engine" | "engineHere" | "engineReal" | "centre" | "decides" | "laptops" | "leave";
export type Ask = "identities" | "engine" | "continuity" | "logs";
export interface Setting { id: string; h: Both | null; see: See; ask?: Ask; find?: string; row?: true }
export interface SettingsGroup { key: string; group: "you" | "company" | "safety" | "advanced"; icon: string; h: Both; /** What is in it, on the overview. */ sub: Both; cards: readonly Setting[] }

const k = (key: Key): Both => [tr("en", key), tr("nl", key)];
const from = <W extends { en: Record<string, string>; nl: Record<string, string> }>(w: W, key: keyof W["en"] & string): Both => [w.en[key]!, w.nl[key]!];

export const SETTINGS: readonly SettingsGroup[] = [
  { key: "profile", group: "you", icon: "scan-face", h: k("cs.set.s.profile"), sub: ["Your name, role and language", "Je naam, rol en taal"], cards: [
    { id: "profile", h: k("cs.set.s.profile"), see: "all", find: "name role account naam rol" },
    { id: "my-language", h: k("cs.language_mine"), see: "person", row: true, find: "language taal english dutch engels nederlands" },
  ] },
  { key: "reading", group: "you", icon: "scan-face", h: from(READING_WORDS, "h"), sub: ["Light or dark, larger words, more contrast", "Licht of donker, grotere tekst, meer contrast"], cards: [
    { id: "reading", h: from(READING_WORDS, "h"), see: "all", find: "dark light mode theme colours accessibility donker licht thema kleuren toegankelijk" },
    { id: "easy-reading", h: from(EVERYONE_WORDS, "easy"), see: "all", row: true, find: "accessibility large text contrast motion toegankelijk grote letters contrast beweging" },
  ] },
  { key: "signin", group: "you", icon: "link-2", h: k("cs.set.s.signin"), sub: ["Google, Microsoft or GitHub", "Google, Microsoft of GitHub"], cards: [
    { id: "identities", h: k("cs.oidc.title"), see: "account", ask: "identities", find: "google microsoft github login inloggen koppelen" },
  ] },
  { key: "passkeys", group: "you", icon: "key-round", h: k("cs.set.s.passkeys"), sub: ["The keys that approve for you", "De sleutels waarmee jij goedkeurt"], cards: [
    { id: "security-key", h: k("cs.sec.key_h"), see: "approver", find: "passkey yubikey hardware key sleutel" },
    { id: "continuity", h: k("cs.cont.title"), see: "passkey", ask: "continuity", find: "recovery lost phone second passkey herstel telefoon kwijt tweede passkey" },
    { id: "keylog", h: k("cs.kt.title"), see: "engineReal", ask: "logs", find: "passkey key log approvals sleutellogboek goedkeuringen" },
  ] },
  { key: "sessions", group: "you", icon: "clock", h: k("cs.set.s.sessions"), sub: ["Where you are signed in", "Waar je bent ingelogd"], cards: [
    { id: "sessions", h: k("cs.set.s.sessions"), see: "account", find: "devices signed in sign out elsewhere apparaten ingelogd uitloggen" },
  ] },
  { key: "company", group: "company", icon: "landmark", h: k("cs.set.s.company"), sub: ["Name, invoice address and language", "Naam, factuuradres en taal"], cards: [
    { id: "company-details", h: k("cs.set.s.company"), see: "all", find: "name address naam adres" },
    { id: "invoice-address", h: k("cs.inbox"), see: "all", row: true, find: "invoice e-mail address forward factuur e-mailadres doorsturen" },
    { id: "mailbox", h: [MAILBOX_WORDS.en.h, MAILBOX_WORDS.nl.h], see: "ownerReal", find: "outlook gmail icloud redirect omleiden" },
    { id: "company-language", h: k("cs.language_company"), see: "owner", row: true, find: "language taal english dutch engels nederlands" },
  ] },
  { key: "ownbank", group: "company", icon: "wallet", h: from(OWN_BANK_PAGE_WORDS, "set_h"), sub: ["The account a bank file pays from", "De rekening waar een bankbestand van betaalt"], cards: [
    { id: "own-bank", h: from(OWN_BANK_PAGE_WORDS, "set_h"), see: "engine", find: "iban bank file bankbestand rekeningnummer sepa" },
  ] },
  { key: "policy", group: "company", icon: "file-check", h: k("cs.set.s.policy"), sub: ["Which payments need a signature", "Welke betalingen een handtekening vragen"], cards: [
    { id: "policy", h: k("cs.set.s.policy"), see: "all", find: "limit rules agents cards limiet regels kaarten" },
  ] },
  { key: "notify", group: "company", icon: "mail", h: k("cs.set.s.notify"), sub: ["Who hears when a payment waits", "Wie het hoort als een betaling wacht"], cards: [
    { id: "notify", h: from(CO_WORDS, "alerts_h"), see: "ownerHere", find: "alerts sms whatsapp slack teams berichten waarschuwingen" },
  ] },
  { key: "people", group: "company", icon: "users", h: k("cs.set.s.people"), sub: ["Colleagues, roles and API keys", "Collega's, rollen en API-sleutels"], cards: [
    { id: "people", h: k("cs.people"), see: "owner", find: "users invite role approver colleague gebruikers uitnodigen rol goedkeurder collega" },
    { id: "keys", h: k("cs.api_keys"), see: "owner", find: "api key token sleutel" },
    { id: "access", h: from(CO_WORDS, "access_h"), see: "all", find: "claude connector koppeling" },
    { id: "owner-only", h: null, see: "notOwner" },
  ] },
  { key: "menu", group: "company", icon: "layout-dashboard", h: k("cs.set.s.menu"), sub: ["The pages your menu shows", "De pagina's in je menu"], cards: [
    { id: "menu-pages", h: k("cs.set.s.menu"), see: "ownerReal", find: "pages hide show pagina's verbergen tonen" },
  ] },
  { key: "estop", group: "safety", icon: "octagon-x", h: k("cs.set.s.estop"), sub: ["One button; nothing leaves the company", "Eén knop; er gaat niets de deur uit"], cards: [
    { id: "estop", h: k("cs.stop.h"), see: "all", ask: "engine", find: "emergency freeze noodstop bevriezen" },
  ] },
  { key: "security", group: "safety", icon: "shield-check", h: k("cs.set.s.security"), sub: ["Extra checks and security keys", "Extra controles en beveiligingssleutels"], cards: [
    { id: "waiting", h: from(WAIT_WORDS, "h"), see: "decides", find: "second person tomorrow waits confirm stop tweede persoon morgen wacht bevestigen" },
    { id: "laptops", h: from(LAPTOP_WORDS, "h"), see: "laptops", find: "lost stolen lock out laptop device kwijt verloren gestolen buitensluiten apparaat" },
    { id: "security", h: k("cs.sec.step_up"), see: "ownerHere", find: "passkey step-up encryption files own key versleuteling bestanden eigen sleutel" },
    { id: "own-security-key", h: k("cs.sec.key_h"), see: "keyInSecurity", row: true, find: "passkey yubikey hardware key sleutel" },
    { id: "security-settings", h: k("cs.ss.card_h"), see: "engineHere", find: "limit limits four eyes second person cooling-off call-back limiet limieten vier ogen tweede persoon wachttijd terugbellen" },
    { id: "security-events", h: from(EVENTS_CARD_WORDS, "h"), see: "ownerHere", find: "log history told logboek geschiedenis" },
    { id: "encrypted", h: from(ENCRYPTED_WORDS, "h"), see: "ownerHere", find: "encryption encrypted keys readable database versleuteling versleuteld sleutel leesbaar" },
    { id: "security-centre", h: from(SECURITY_WORDS, "card_h"), see: "centre", find: "sentinel score" },
  ] },
  { key: "shadow", group: "safety", icon: "circle-dot", h: k("cs.set.s.shadow"), sub: ["Purser's decisions beside yours", "De beslissingen van Purser naast die van jou"], cards: [
    { id: "shadow-mode", h: from(SHADOW_WORDS, "h"), see: "all", find: "compare vergelijken" },
  ] },
  { key: "beta", group: "advanced", icon: "sparkles", h: ["Beta", "Bèta"], sub: ["The negotiation agent", "De onderhandelagent"], cards: [
    { id: "negotiation-agent", h: ["Negotiation agent", "Onderhandelagent"], see: "all", find: "beta try early betaalkorting discount supplier leverancier onderhandelen" },
  ] },
  { key: "data", group: "advanced", icon: "download", h: k("cs.set.s.data"), sub: ["Download everything Purser keeps", "Download alles wat Purser bewaart"], cards: [
    { id: "data", h: k("cs.your_data"), see: "owner", find: "export download gdpr avg privacy" },
  ] },
  { key: "feedback", group: "advanced", icon: "info", h: k("cs.set.s.feedback"), sub: ["Tell us what should be better", "Vertel ons wat beter moet"], cards: [
    { id: "feedback", h: from(CO_WORDS, "fb_h"), see: "real", find: "contact idea idee" },
  ] },
  { key: "offboarding", group: "advanced", icon: "circle-minus", h: k("cs.set.s.offboarding"), sub: ["Export first, then delete", "Eerst exporteren, dan verwijderen"], cards: [
    { id: "offboarding", h: k("cs.off.title"), see: "leave", find: "delete cancel stop verwijderen opzeggen" },
  ] },
  { key: "danger", group: "advanced", icon: "log-out", h: k("cs.set.s.danger"), sub: ["End your session in this browser", "Je sessie in deze browser stoppen"], cards: [
    { id: "sign-out", h: k("cs.sign_out"), see: "all", find: "log out uitloggen" },
  ] },
];
