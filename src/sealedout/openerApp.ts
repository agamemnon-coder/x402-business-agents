// Purser's opener: one page that opens a sealed export (./seal.ts) and makes an accountant's key (./accountantKey.ts),
// with no server. scripts/sealedExportBuild.ts puts it, with its style, in one HTML file whose policy forbids every
// connection; Purser serves the same page at /open-export, where a passkey can open a file too (a passkey answers only
// on Purser's own address). Text is set as text; nothing in a file ever becomes markup.
import { newAccountantKey, openKeyFile, readPublicFile } from "./accountantKey.js";
import { heard, SealedOutError, spoken, utf8, type SealedOutCode } from "./bytes.js";
import type { OpenedPack } from "./pack.js";
import { askPasskey } from "./passkey.js";
import { MAX_SEALED, openAsAccountant, openOwn, readHeader, type SealedHeader } from "./seal.js";
import { zipOut } from "./zipOut.js";

const NL = /^nl\b/i.test(navigator.language);
const t = (en: string, nl: string) => (NL ? nl : en);
/** The refusals in Dutch, by their code; English is the error's own text. */
const REFUSED_NL: Readonly<Record<SealedOutCode, string>> = {
  not_sealed_export: "Dit is geen verzegelde export van Purser.",
  malformed: "Het eerste deel van het bestand is beschadigd of veranderd. Er is niets geopend.",
  cut_or_longer: "Het bestand is niet compleet, of er is iets aan toegevoegd. Er is niets geopend.",
  wrong_secret: "Dat opent dit bestand niet: de wachtzin of passkey is niet de juiste, of het bestand is veranderd. Er is niets geopend.",
  changed: "Het bestand is veranderd of beschadigd. Er is niets geopend.",
  weak_passphrase: "De wachtzin is te makkelijk te raden: minstens 16 tekens, en niet steeds dezelfde.",
  bad_key: "Deze sleutel is niet bruikbaar.",
  wrong_recipient: "Dit bestand is voor een andere sleutel verzegeld dan de jouwe. Er is niets geopend.",
  wrong_sender: "Dit bestand is niet ondertekend door het bedrijf waarvan je de code typte. Bel het bedrijf op een nummer dat je kent. Er is niets geopend.",
  bad_statement: "Wie dit bestand stuurde klopt niet met wat erin zit. Er is niets geopend.",
  prf_alone: "Een bestand dat alleen met een passkey opengaat maakt Purser niet. Geweigerd.",
  not_this_kind: "Dit bestand gaat op een andere manier open.",
  too_large: "Dit is te groot om in een browser te openen.",
  bad_pack: "De inhoud klopt niet met zijn eigen lijst. Er is niets uitgehaald.",
};
/** A refusal of this page itself, already in the reader's language. */
class Ask extends Error {}
const words = (e: unknown): string => e instanceof Ask ? e.message : e instanceof SealedOutError ? (NL ? REFUSED_NL[e.code] : `${e.message[0]!.toUpperCase()}${e.message.slice(1)}${/[.!?]$/.test(e.message) ? "" : "."}`)
  : e instanceof DOMException && e.name === "NotAllowedError" ? t("The passkey was not used.", "De passkey is niet gebruikt.") : t("This browser could not do it. Nothing was opened.", "Deze browser kon dit niet. Er is niets geopend.");

type Child = Node | string | null;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<Record<"className" | "id" | "type" | "htmlFor" | "accept" | "autocomplete", string>>, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k): k is Node | string => k !== null));
  return e;
}
function field(id: string, label: string, props: Parameters<typeof el>[1]): { box: HTMLElement; input: HTMLInputElement } {
  const input = el("input", { id, ...props });
  input.spellcheck = false;
  return { box: el("div", { className: "field" }, el("label", { htmlFor: id }, label), input), input };
}
function save(content: Uint8Array | string, name: string, mime = "application/octet-stream"): void {
  const url = URL.createObjectURL(new Blob([(typeof content === "string" ? utf8(content) : content) as BlobPart], { type: mime }));
  const a = el("a", {});
  a.href = url; a.download = name;
  document.body.append(a);
  a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
/** Runs one action with its button off, and writes its refusal in `out`. */
const act = (button: HTMLButtonElement, out: HTMLElement, run: () => Promise<void>) => {
  button.addEventListener("click", () => {
    button.disabled = true;
    out.className = "say"; out.replaceChildren(t("One moment…", "Een moment…"));
    // The key derivation is slow on purpose: the words above are painted first.
    setTimeout(() => void run().catch((e: unknown) => { out.className = "say bad"; out.replaceChildren(words(e)); }).finally(() => { button.disabled = false; }), 30);
  });
};
const status = () => { const d = el("div", { className: "say" }); d.setAttribute("role", "status"); return d; };
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

const rpId = document.querySelector<HTMLMetaElement>('meta[name="purser-rp"]')?.content ?? "";
const canPasskey = rpId !== "" && window.isSecureContext && "PublicKeyCredential" in window;

/** What a file holds, after every check: only then is anything shown or offered to save. */
function opened(pack: OpenedPack, signedAt?: string): HTMLElement {
  const zip = el("button", { type: "button", id: "save-all" }, t("Save all as a zip", "Alles opslaan als zip"));
  zip.addEventListener("click", () => save(zipOut(pack.files, pack.index.made_at), `purser-${pack.index.export_id}.zip`, "application/zip"));
  const list = el("ul", { className: "files" });
  for (const [i, f] of pack.files.entries()) {
    const one = el("button", { type: "button", className: "link" }, f.path);
    one.addEventListener("click", () => save(f.content, f.path.split("/").at(-1)!));
    list.append(el("li", {}, one, el("span", {}, size(f.content.byteLength)), el("code", {}, pack.index.files[i]!.sha256)));
  }
  // The name is whatever the file says: before the sentence about who made it only when a signature stands behind it.
  const name = pack.index.company.name;
  const who = signedAt ? [el("h3", {}, name), el("p", { id: "who" }, t(`Signed for the company whose code you typed, on ${signedAt.slice(0, 10)}.`, `Ondertekend voor het bedrijf waarvan je de code typte, op ${signedAt.slice(0, 10)}.`))]
    : [el("p", { id: "who", className: "bad" }, t("This file does not prove who made it. If you did not make it yourself, do not trust what is in it.", "Dit bestand bewijst niet wie het maakte. Heb je het niet zelf gemaakt, vertrouw dan niet wat erin staat.")), el("p", {}, t(`The file says it is from: ${name}`, `Het bestand zegt dat het van dit bedrijf is: ${name}`))];
  return el("div", { id: "opened" }, ...who,
    el("p", { id: "opened-count" }, t(`Export ${pack.index.export_id} of ${pack.index.made_at.slice(0, 10)}. ${pack.files.length} files, each with the SHA-256 it was listed with.`, `Export ${pack.index.export_id} van ${pack.index.made_at.slice(0, 10)}. ${pack.files.length} bestanden, elk met de SHA-256 waarmee het op de lijst staat.`)),
    el("p", { className: "fine" }, t("What you save from here is no longer sealed.", "Wat je hier opslaat is niet meer verzegeld.")), zip, list);
}

function openCard(): HTMLElement {
  const file = field("file", t("The sealed file", "Het verzegelde bestand"), { type: "file" }), ways = el("div", {}), place = el("div", {});
  let turn = 0;
  file.input.addEventListener("change", () => void (async () => {
    const mine = ++turn, f = file.input.files?.[0];
    // Each file has its own place for what is said: an answer about an earlier one is written nowhere.
    const out = status();
    ways.replaceChildren(); place.replaceChildren(out);
    if (!f) return;
    try {
      if (f.size > MAX_SEALED + 32 * 1024 * 1024) throw new SealedOutError("too_large", "this file is too large to open in a browser");
      const bytes = new Uint8Array(await f.arrayBuffer()), { header } = readHeader(bytes);
      if (mine === turn) ways.replaceChildren(...(header.kind === "own" ? ownWays(bytes, header, out) : accountantWays(bytes, out)));
    } catch (e) { if (mine === turn) { out.className = "say bad"; out.replaceChildren(words(e)); } }
  })());
  return el("section", {}, el("h2", {}, t("Open a file", "Een bestand openen")), file.box, ways, place);
}

function ownWays(bytes: Uint8Array, header: SealedHeader, out: HTMLElement): HTMLElement[] {
  const pass = field("passphrase", t("Its passphrase", "De wachtzin"), { type: "password", autocomplete: "off" });
  const go = el("button", { type: "button", id: "open" }, t("Open", "Openen"));
  act(go, out, async () => { const p = await openOwn(bytes, { passphrase: pass.input.value }); pass.input.value = ""; out.replaceChildren(opened(p)); });
  const key = header.ways.find((w) => w.way === "passkey-prf");
  if (!key) return [pass.box, go];
  if (!canPasskey) return [pass.box, go, el("p", { className: "fine" }, t("A passkey opens this file too, on Purser's own page only.", "Een passkey opent dit bestand ook, alleen op de pagina van Purser zelf."))];
  const pk = el("button", { type: "button", id: "open-passkey", className: "second" }, t("Open with the passkey", "Openen met de passkey"));
  act(pk, out, async () => out.replaceChildren(opened(await openOwn(bytes, { passkey: await askPasskey(header.id, rpId, key.credential_id) }))));
  return [pass.box, go, pk];
}

function accountantWays(bytes: Uint8Array, out: HTMLElement): HTMLElement[] {
  const key = field("key-file", t("Your key file", "Je sleutelbestand"), { type: "file" });
  const pass = field("key-passphrase", t("Your key's passphrase", "De wachtzin van je sleutel"), { type: "password", autocomplete: "off" });
  const code = field("sender", t("The company's code, as they read it to you on the phone", "De code van het bedrijf, zoals ze die aan de telefoon voorlazen"), { type: "text", autocomplete: "off" });
  const go = el("button", { type: "button", id: "open" }, t("Open", "Openen"));
  act(go, out, async () => {
    const sender = heard(code.input.value), f = key.input.files?.[0];
    if (!f) throw new Ask(t("Choose your key file first.", "Kies eerst je sleutelbestand."));
    if (!sender) throw new Ask(t("Type the company's whole code: eight groups of four. Ask for it on the phone, not in the mail that brought this file.", "Typ de hele code van het bedrijf: acht groepen van vier. Vraag erom aan de telefoon, niet in de mail waar dit bestand bij zat."));
    const { seed } = await openKeyFile(await f.slice(0, 20_000).text(), pass.input.value);
    try { const p = await openAsAccountant(bytes, seed, sender); pass.input.value = ""; out.replaceChildren(opened(p, p.statement.signed_at)); } finally { seed.fill(0); }
  });
  return [el("p", {}, t("This file was sealed for one accountant's key.", "Dit bestand is voor de sleutel van één accountant verzegeld.")), key.box, pass.box, code.box, go];
}

function codeBlock(fingerprint: string): HTMLElement { return el("code", { className: "code", id: "my-code" }, spoken(fingerprint)); }

function keyCard(): HTMLElement {
  const a = field("new-pass", t("A passphrase for your key, 16 characters or more", "Een wachtzin voor je sleutel, 16 tekens of meer"), { type: "password", autocomplete: "new-password" });
  const b = field("new-pass-2", t("The same once more", "Nog een keer dezelfde"), { type: "password", autocomplete: "new-password" });
  const go = el("button", { type: "button", id: "make-key" }, t("Make my key", "Maak mijn sleutel")), out = status();
  act(go, out, async () => {
    if (a.input.value !== b.input.value) { out.className = "say bad"; out.replaceChildren(t("The two are not the same.", "De twee zijn niet gelijk.")); return; }
    const k = await newAccountantKey(a.input.value);
    a.input.value = b.input.value = "";
    const pub = el("button", { type: "button", id: "save-public" }, t("Save the file for my client", "Bestand voor mijn klant opslaan")), sec = el("button", { type: "button", id: "save-key" }, t("Save my key file", "Mijn sleutelbestand opslaan"));
    const id = k.fingerprint.slice(0, 8);
    pub.addEventListener("click", () => save(k.publicFile, `purser-accountant-${id}.public.json`, "application/json"));
    sec.addEventListener("click", () => save(k.keyFile, `purser-accountant-${id}.key.json`, "application/json"));
    out.replaceChildren(el("p", {}, t("Save both now: they are not kept anywhere. Your key file stays with you. Without it and its passphrase nobody can open what is sealed for you, not Purser either.", "Sla beide nu op: ze worden nergens bewaard. Je sleutelbestand blijft bij jou. Zonder dat bestand en de wachtzin kan niemand openen wat voor jou verzegeld is, ook Purser niet.")), sec, pub,
      el("p", {}, t("When your client calls, read out this code:", "Als je klant belt, lees dan deze code voor:")), codeBlock(k.fingerprint));
  });
  const old = field("show-code", t("Made one before? Choose its public file to see your code again", "Al een sleutel? Kies het publieke bestand om je code weer te zien"), { type: "file" }), shown = status();
  old.input.addEventListener("change", () => void (async () => {
    const f = old.input.files?.[0];
    shown.className = "say"; shown.replaceChildren();
    if (!f) return;
    try { shown.replaceChildren(codeBlock((await readPublicFile(await f.slice(0, 20_000).text())).fingerprint)); } catch (e) { shown.className = "say bad"; shown.replaceChildren(words(e)); }
  })());
  return el("details", {}, el("summary", {}, t("I am an accountant: make my key", "Ik ben accountant: maak mijn sleutel")), a.box, b.box, go, out, old.box, shown);
}

document.documentElement.lang = NL ? "nl" : "en";
document.querySelector("main")!.replaceChildren(
  el("h1", {}, t("Open a sealed Purser export", "Een verzegelde Purser-export openen")),
  el("p", {}, t("Everything happens in this browser. This page sends nothing and works without the internet.", "Alles gebeurt in deze browser. Deze pagina verstuurt niets en werkt zonder internet.")),
  openCard(), keyCard());
