// Approver continuity (2 Dec 2026, docs/security/approver-continuity.md): can this company's approvals survive the loss
// of one passkey and of one person? Three checks, read from the people who may approve (docs/security/roles.md: the CFO,
// or every owner of a company with no CFO who can sign in) and the engine's active approval keys:
//   (a) two_approvers   at least two people who may approve hold an approval key past its cooling-off;
//   (b) two_keys_each   every person who may approve holds at least two such keys (a phone and a security key kept in
//                       the company safe, say), so one broken or lost device stops nothing;
//   (c) no_cooling_only nobody's only approval key is still in its cooling-off.
// A key of a model the FIDO Alliance reports unsafe (src/passkey/modelStatus.ts, 26 Dec 2026) approves nothing, so it is
// not counted as one that does; the check names it, and the way back for whoever holds no other (stoppedWay below).
// It warns with plain advice (GET /v1/engine continuity; the console's Settings card, ./continuityView.ts); it never
// blocks anything: approving works as before whatever it says. There are no recovery codes to recommend (they would be
// a bearer secret that signs nothing): the advice is a second passkey, and a deputy approver.

/** An active approval key as the engine lists it (GET /v1/engine passkeys). */
export interface ContinuityKey { credential_id: string; label: string; person: string | null; cooling_until: string | null; model_stopped?: { model: string; status: string } }
/** A person of the company as the users table has them. */
export interface ContinuityPerson { id: string; display_name: string; role: string }
export type ContinuityCode = "cfo_gone" | "no_approver" | "one_approver" | "no_key" | "one_key" | "cooling_only" | StoppedCode;
/** A key whose model is reported unsafe, by what its person does now. */
export type StoppedCode = "stopped_other" | "stopped_leaves" | "stopped_waits" | "stopped_cfo_soon" | "stopped_cfo_asks" | "stopped_cfo_alone" | "stopped_cfo_each" | "stopped_asks" | "stopped_alone" | "stopped_unused" | "stopped_second";
/** A line for the first part of the Security page (./consoleSecurity.ts), in both languages: `k` names the button ("Add a key"), `href` where the way back is said. */
export interface TopLine { k: "p_one"; h: string; p: string; href: string }
export interface ContinuityWarning { code: ContinuityCode; person?: string; name?: string; until?: string; /** The stopped key's name and its maker's model. */ key?: string; model?: string; message: string }
export interface Continuity {
  ready: boolean;
  /** Always false: the check warns, it never blocks an approval. */
  blocks: false;
  checks: { two_approvers: boolean; two_keys_each: boolean; no_cooling_only: boolean };
  approvers: { person: string; name: string; role: string; ready_keys: number; cooling_keys: number; cooling_until: string | null }[];
  warnings: ContinuityWarning[];
  /** The keys of a kind reported unsafe, for the Security page's first lines; absent when there is none. */
  top?: Record<"en" | "nl", TopLine[]>;
  note: string;
}

export const CONTINUITY_NOTE = "A check, not a rule: it warns and never blocks an approval. Purser has no recovery codes (a code is a bearer secret that cannot sign the exact terms); the stand-in is a second passkey per approver, and a deputy approver.";

const stamp = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

/** Who may stop another person's key in its cooling-off, or cancel a recovery, as a caller of the cloud. */
export interface VetoCaller { kind: "key" | "session"; user: string | null; role?: string | undefined; via?: string | undefined; scopes: ReadonlySet<string> }

/**
 * Why this caller may not stop another person's approval key in its cooling-off or cancel a recovery request, or null
 * when they may: a person signed in with their passkey (never a key, never a Google, Microsoft, GitHub or Apple sign-in) who is
 * an owner, or who may approve and holds an approval key of their own past its cooling-off (a key still cooling off
 * stops nothing: a sock puppet cannot veto the real approver). One of a kind reported unsafe since still shows who has
 * been an approver here, and a no only ever stops, so its person keeps it. The route asks for a fresh passkey assertion too.
 */
export function vetoRefusal(c: VetoCaller, keys: readonly ContinuityKey[]): string | null {
  if (c.kind !== "session" || !c.user || c.via) return "only a person signed in with their passkey stops a key or a recovery; a key or a Google, Microsoft, GitHub or Apple sign-in cannot";
  if (c.role === "owner") return null;
  if (c.scopes.has("approve") && keys.some((k) => k.person === c.user && !k.cooling_until)) return null;
  return "only an owner, or an approver whose own approval key is past its cooling-off, stops a key in its cooling-off or a recovery";
}

const STOPPED_WAY: Record<StoppedCode, (name: string, until: string) => string> = {
  stopped_other: () => "Use the other key. Remove this one here once what it signed is paid: what is not paid yet goes back to be signed again.",
  stopped_leaves: (n, until) => `${n} is removed as CFO at ${until}. Is that not right? Then first stop it (Settings, Security). After that this page says how ${n} gets a new key.`,
  stopped_waits: (_, until) => `The new key approves from ${until}. Then remove this one.`,
  stopped_cfo_soon: (n, until) => `${n}'s new key approves from ${until}. After that make a new key here, and ${n} confirms it with that key. Yours then approves after 72 hours.`,
  stopped_cfo_asks: () => "Make a new key here. Another CFO confirms it with their own approval key. It approves after 72 hours; then remove this one.",
  stopped_cfo_alone: (n) => `An owner deactivates ${n} and then reactivates them (Settings, People). After that ${n} makes a new key and the owner confirms it. It approves after 72 hours.`,
  stopped_cfo_each: () => "More than one CFO has such a key. An owner deactivates every CFO whose key stopped and then reactivates them (Settings, People). After that each of them makes a new key and the owner confirms it. It approves after 72 hours.",
  stopped_asks: () => "Make a new key here. Another owner confirms it on your device with their own passkey. It approves after 72 hours; then remove this one.",
  stopped_alone: () => "Nobody else can confirm a new key yet. First invite a second owner (Settings, People). When they have signed in, make a new key here, and they confirm it on your device with their own passkey. It approves after 72 hours.",
  stopped_unused: (n) => `${n} does not approve payments now: the CFO does. If the company has no CFO any more, ${n} makes a new key first, and it approves after 72 hours.`,
  stopped_second: () => "It no longer counts as the second key for high-risk payments. Remove it here and add another security key.",
};
/** The way back of someone whose approval key's model is reported unsafe, by the rules of who confirms a new key (./keyVouch.ts). */
function stoppedWay(a: { hasCfo: boolean; ready: boolean; /** Their own removal as CFO waits (./cfoGone.ts). */ leaves: boolean; waits: boolean; mayAsk: boolean; /** Another CFO's new key waits: until it is over no owner confirms one, and after it that CFO does. */ soon: boolean; /** Another CFO's only keys stopped too: they go on counting as a CFO's until that CFO was deactivated as well. */ more: boolean; confirm: "yes" | "again" | "nobody" | undefined }): StoppedCode {
  if (a.ready) return "stopped_other";
  if (a.leaves) return "stopped_leaves";
  if (a.waits) return "stopped_waits";
  if (a.hasCfo) return a.mayAsk ? "stopped_cfo_asks" : a.soon ? "stopped_cfo_soon" : a.more ? "stopped_cfo_each" : "stopped_cfo_alone";
  // The only other owner added or invited this person: the same way as for a company's only CFO.
  if (a.confirm) return a.confirm === "yes" ? "stopped_asks" : a.confirm === "again" ? "stopped_cfo_alone" : "stopped_alone";
  return a.mayAsk ? "stopped_asks" : "stopped_alone";
}

type ContinuityKeyLess = Omit<ContinuityKey, "cooling_until">;
const TOP = { k: "p_one", href: "#/settings?at=continuity" } as const;
/** Each key of a kind reported unsafe, by its name: that it signs nothing, and where the way back is said. */
const topOf = (keys: readonly ContinuityKeyLess[]): Record<"en" | "nl", TopLine[]> => ({
  en: keys.map((k) => ({ ...TOP, h: `The key “${k.label}” is no longer safe`, p: "Its kind is on the FIDO Alliance's list of unsafe keys. It signs nothing any more. Settings says what to do." })),
  nl: keys.map((k) => ({ ...TOP, h: `De sleutel “${k.label}” is niet meer veilig`, p: "De soort staat op de lijst van onveilige sleutels van de FIDO Alliance. Hij tekent niets meer. Bij Instellingen staat wat je doet." })),
});
const stopped = (code: StoppedCode, p: { person: string; name: string; until?: string | null }, k: ContinuityKeyLess): ContinuityWarning => ({
  code, person: p.person, name: p.name, ...(p.until ? { until: p.until } : {}), key: k.label, model: k.model_stopped!.model,
  message: `The key "${k.label}" approves nothing any more: the FIDO Alliance reports its kind (${k.model_stopped!.model}) as unsafe. What it signed before stands. ${STOPPED_WAY[code](p.name, p.until ? stamp(p.until) : "")}`,
});

/**
 * The check, from the people of the company (erased ones left out by the caller) and the engine's active keys.
 * `hasCfo`: a CFO who can sign in (cloud/src/auth.ts companyHasCfo); then the CFOs approve, otherwise the owners.
 * `second`: the active security keys, the second key of high-risk payments (only a stopped one is said).
 * `confirm`: without a CFO, for someone whose key stopped, whether another owner may confirm a new one (./keyVouch.ts ownerMayConfirm).
 * `leaving`: the CFOs whose removal waits, and until when (./cfoGone.ts openLeaves).
 * `waitsUntil`: the last CFO was erased, and nobody's approval counts before then (./cfoGone.ts), whatever key they hold.
 */
export function continuityOf(people: ContinuityPerson[], keys: ContinuityKey[], o: { hasCfo: boolean; waitsUntil?: string | null; leaving?: ReadonlyMap<string, string>; second?: ContinuityKeyLess[]; confirm?: ReadonlyMap<string, "yes" | "again" | "nobody"> }): Continuity {
  const may = people.filter((p) => (o.hasCfo ? p.role === "cfo" : p.role === "owner"));
  const approvers = may.map((p) => {
    const mine = keys.filter((k) => k.person === p.id);
    const works = mine.filter((k) => !k.model_stopped);
    const cooling = works.filter((k) => k.cooling_until).map((k) => k.cooling_until!).sort();
    return { person: p.id, name: p.display_name, role: p.role, ready_keys: works.length - cooling.length, cooling_keys: cooling.length, cooling_until: cooling[0] ?? null };
  });
  const ready = o.waitsUntil ? [] : approvers.filter((a) => a.ready_keys > 0);
  const warnings: ContinuityWarning[] = [], named: ContinuityKeyLess[] = [];
  const who = o.hasCfo ? "a second CFO" : "a second owner";
  if (o.waitsUntil) warnings.push({ code: "cfo_gone", until: o.waitsUntil, message: `Nobody can approve payments until ${stamp(o.waitsUntil)}: the company's last CFO was removed.` });
  else if (ready.length === 0) warnings.push({ code: "no_approver", message: "Nobody can approve payments right now: no one who may approve holds an approval key past its cooling-off." });
  else if (ready.length === 1) warnings.push({ code: "one_approver", person: ready[0]!.person, name: ready[0]!.name,
    message: `Only ${ready[0]!.name} can approve payments. If their passkey breaks, or they leave or cannot be reached, nothing is approved until someone else has an approval key, which takes days. If ${ready[0]!.name} is also the only owner, Purser cannot restore access today: that needs two Purser admins, and there is one. Add a deputy approver: ${who} with an approval passkey of their own.` });
  for (const a of approvers) {
    const off = keys.filter((k) => k.person === a.person && k.model_stopped);
    const leaves = o.leaving?.get(a.person), soon = o.hasCfo ? approvers.filter((r) => r.person !== a.person && r.cooling_until).sort((x, y) => (x.cooling_until! < y.cooling_until! ? -1 : 1))[0] : undefined;
    const code = stoppedWay({ hasCfo: o.hasCfo, ready: a.ready_keys > 0, leaves: leaves !== undefined, waits: a.cooling_keys > 0, soon: soon !== undefined, mayAsk: o.hasCfo ? ready.some((r) => r.person !== a.person) : approvers.some((r) => r.person !== a.person),
      more: keys.some((k) => k.person !== a.person && k.model_stopped && approvers.some((r) => r.person === k.person)), confirm: o.confirm?.get(a.person) });
    // Whose name and which time the way names: the other CFO's, or the end of the wait that comes first.
    const name = code === "stopped_cfo_soon" ? soon!.name : a.name, until = code === "stopped_cfo_soon" ? soon!.cooling_until : code === "stopped_leaves" ? leaves! : a.cooling_until;
    for (const k of off) { named.push(k); warnings.push(stopped(code, { person: a.person, name, until }, k)); }
    if (off.length && a.ready_keys === 0) { /* said above, with what to do */ }
    else if (a.ready_keys === 0 && a.cooling_keys === 0) warnings.push({ code: "no_key", person: a.person, name: a.name, message: `${a.name} may approve but holds no approval key yet.` });
    else if (a.ready_keys === 0) warnings.push({ code: "cooling_only", person: a.person, name: a.name, until: a.cooling_until!, message: `${a.name}'s only approval key is in its cooling-off until ${stamp(a.cooling_until!)}: they approve nothing before then.` });
    else if (a.ready_keys === 1) warnings.push({ code: "one_key", person: a.person, name: a.name,
      message: `${a.name} holds one approval key. Add a second passkey: a security key (a YubiKey, say) kept in the company safe, or a second device. It signs the same exact terms, so a broken or lost phone stops nothing.` });
  }
  // An owner who does not approve while there is a CFO: nothing to do now, and to know before the CFO goes.
  const unused = o.hasCfo ? people.filter((p) => p.role === "owner").flatMap((p) => { const mine = keys.filter((k) => k.person === p.id), off = mine.filter((k) => k.model_stopped); return off.length === mine.length ? off.map((k) => stopped("stopped_unused", { person: p.id, name: p.display_name }, k)) : []; }) : [];
  warnings.push(...unused);
  for (const k of (o.second ?? []).filter((x) => x.model_stopped)) {
    const p = people.find((x) => x.id === k.person);
    named.push(k);
    warnings.push(stopped("stopped_second", { person: k.person ?? "", name: p?.display_name ?? k.label }, k));
  }
  const checks = {
    two_approvers: ready.length >= 2,
    two_keys_each: approvers.length > 0 && approvers.every((a) => a.ready_keys >= 2),
    no_cooling_only: approvers.every((a) => !(a.ready_keys === 0 && a.cooling_keys > 0)),
  };
  return { ready: checks.two_approvers && checks.two_keys_each && checks.no_cooling_only && !named.length && !unused.length, blocks: false, checks, approvers, warnings, ...(named.length ? { top: topOf(named) } : {}), note: CONTINUITY_NOTE };
}
