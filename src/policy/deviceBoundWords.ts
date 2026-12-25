// The allowlist of approval-key models (approval.aaguids, src/policy/deviceBound.ts) as text: read, checked and compared.
// Pure (no database, no Node modules), so the rules and the loosening check (src/policy/loosens.ts) share it.

/** The words of a refused switch of approval.device_bound to on: no approval key may sign after it. */
export const NO_DEVICE_BOUND_KEY = {
  en: "none of your company's approval keys is device-bound and past its cooling-off, so nobody could approve anything after this: first add an approval key that stays on its device, such as a security key, wait until its cooling-off is over, then switch this on",
  nl: "geen van de goedkeuringssleutels van je bedrijf blijft op zijn eigen apparaat en is voorbij zijn wachttijd, dus hierna zou niemand nog iets kunnen goedkeuren: voeg eerst een goedkeuringssleutel toe die op zijn apparaat blijft, zoals een beveiligingssleutel, wacht tot zijn wachttijd voorbij is, en zet dit dan aan",
} as const;
/** The words of a refused removal: the last approval key that may still sign while device-bound keys are required. */
export const LAST_DEVICE_BOUND_KEY = {
  en: "this is your last approval key that may still approve: your company asks for keys that stay on their own device, and none of your others does so and is past its cooling-off. Add another such key first, a security key for the company safe, say; nothing changed",
  nl: "dit is je laatste goedkeuringssleutel die nog mag goedkeuren: je bedrijf vraagt sleutels die op hun eigen apparaat blijven, en geen van je andere doet dat en is voorbij zijn wachttijd. Voeg eerst nog zo'n sleutel toe, bijvoorbeeld een beveiligingssleutel voor in de kluis; er is niets veranderd",
} as const;
/** The words of a refused endorsement: a synced key vouches for no new key where device-bound keys are required. */
export const SYNCED_VOUCHES_NOT = "The key that signed for the new one is a synced passkey, and this company requires device-bound approval keys: sign with a device-bound approval key, or let a second owner confirm the new one";

const AAGUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The allowlist, lowercased; empty: any model. */
export function aaguidList(v: string): string[] {
  return v.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
}

/** Why a value cannot be the allowlist, or null. */
export function aaguidListProblem(v: string): string | null {
  const bad = aaguidList(v).filter((x) => !AAGUID.test(x));
  return bad.length ? `not an AAGUID (8-4-4-4-12 hex digits): ${bad.slice(0, 3).join(", ")}` : null;
}

/** Whether changing the allowlist loosens it: emptied (any model), or a model added. */
export function aaguidsLoosen(from: string, to: string): boolean {
  const [a, b] = [aaguidList(from), aaguidList(to)];
  if (a.length === 0) return false;
  return b.length === 0 || b.some((x) => !a.includes(x));
}
