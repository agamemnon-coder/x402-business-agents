// The ThinkPad's own BIOS security settings, read (never written) through the kernel's think-lmi driver
// (/sys/class/firmware-attributes/thinklmi, Documentation/ABI/testing/sysfs-class-firmware-attributes): the rest of
// purser-os-next.md #8. Secure Boot, the TPM quote and the tamper seal all start at the firmware; someone at the
// keyboard with no supervisor password can turn Secure Boot off, change the boot order to a stick, or clear the TPM, and
// every later check then measures a machine that is no longer the one it was. What this reads:
//
//   authentication/Admin/is_enabled          the supervisor password is set ("1")
//   attributes/BootOrderLock/current_value   the boot order cannot be changed without it ("Enable")
//   attributes/SecureRollBackPrevention/…    older, vulnerable BIOS versions cannot be flashed back ("Enable")
//   attributes/*Tamper*/current_value        the bottom-cover tamper switch is armed ("Enable")
//
// Attribute names differ a little between models and BIOS versions, so names are matched loosely and a setting this
// BIOS does not offer is "not offered" (grey), never good. Without think-lmi (another maker, or the driver not loaded)
// nothing is reported. Pure: the caller passes list and read (purser-boot-health, as root, gives the machine's).
import type { z } from "zod";
import { BiosReport, type BiosRow } from "../../../src/attest/biosEvidence.js";

export const THINK_LMI = "/sys/class/firmware-attributes/thinklmi";
export { BiosReport };
export type BiosLevel = "ok" | "warn" | "bad" | "off";

const NOT_REPORTED = "Not reported", NOT_OFFERED = "Not offered";
const NAME = /^[A-Za-z0-9_-]{1,80}$/;
/** "Enable", "Enabled", "Enable;[Status:ShowOnly]" are on; "Disable…" is off; anything else is not a value. */
export const onOff = (v: string | null): boolean | null => (v === null ? null : /^\s*enabled?\b/i.test(v) ? true : /^\s*disabled?\b/i.test(v) ? false : null);

export function biosSettings(list: (dir: string) => string[] | null, read: (path: string) => string | null): BiosReport | null {
  const names = list(`${THINK_LMI}/attributes`);
  const auths = list(`${THINK_LMI}/authentication`);
  if (names === null && auths === null) return null;
  const attrs = (names ?? []).filter((n) => NAME.test(n));
  const value = (re: RegExp) => { const n = attrs.find((a) => re.test(a)); return n ? { name: n, on: onOff(read(`${THINK_LMI}/attributes/${n}/current_value`)) } : null; };
  const rows: z.infer<typeof BiosRow>[] = [];
  const admin = (auths ?? []).includes("Admin") ? (read(`${THINK_LMI}/authentication/Admin/is_enabled`) ?? "").trim() : null;
  rows.push({ id: "supervisor", label: "Supervisor password", value: admin === "1" ? "Set" : admin === "0" ? "NOT set" : NOT_REPORTED, level: admin === "1" ? "ok" : admin === "0" ? "bad" : "off" });
  const setting = (id: "boot_order_lock" | "rollback_prevention" | "tamper", label: string, re: RegExp) => {
    const v = value(re);
    rows.push({ id, label, value: !v ? NOT_OFFERED : v.on === true ? "On" : v.on === false ? "Off" : NOT_REPORTED, level: !v || v.on === null ? "off" : v.on ? "ok" : "warn" });
  };
  setting("boot_order_lock", "Boot order lock", /^BootOrderLock$/i);
  setting("rollback_prevention", "BIOS rollback prevention", /^SecureRollBackPrevention$/i);
  setting("tamper", "Bottom cover tamper switch", /tamper/i);
  const bad = rows.some((r) => r.level === "bad"), warn = rows.some((r) => r.level === "warn");
  // Never "ok" with an answer missing: the supervisor password is what makes the other settings mean anything.
  const level: BiosLevel = rows.every((r) => r.level === "off") ? "off" : bad ? "bad" : warn || rows.some((r) => r.value === NOT_REPORTED) ? "warn" : "ok";
  const summary = admin === "0"
    ? "no supervisor password: anyone at the keyboard can turn Secure Boot off or boot from a stick (set it in the BIOS, F1 at start)"
    : rows.filter((r) => r.level !== "off").map((r) => `${r.label.toLowerCase()} ${r.value.toLowerCase()}`).join("; ") || "think-lmi offers none of these settings";
  return BiosReport.parse({ level, rows, summary: summary.slice(0, 300) });
}

/** What a report comes to, judged by its rows (never by `level` alone): open without a supervisor password; unread when
 *  the password or any setting the BIOS offers gave no answer; partly when one is off; locked otherwise. */
export interface BiosVerdict { state: "locked" | "open" | "partly" | "unread"; on: string[]; off: string[]; unread: string[]; notOffered: string[] }
export function biosVerdict(f: BiosReport): BiosVerdict {
  const name = (r: { label: string }) => (/^BIOS/.test(r.label) ? r.label : `${r.label[0]!.toLowerCase()}${r.label.slice(1)}`);
  const pick = (is: (r: z.infer<typeof BiosRow>) => boolean) => f.rows.filter(is).map(name);
  const admin = f.rows.find((r) => r.id === "supervisor"), notOffered = pick((r) => r.level === "off" && r.value === NOT_OFFERED);
  const unread = [...(admin ? [] : ["supervisor password"]), ...pick((r) => r.level === "off" && r.value !== NOT_OFFERED)], off = pick((r) => r.level === "bad" || r.level === "warn");
  return { state: admin?.level === "bad" ? "open" : unread.length ? "unread" : off.length ? "partly" : "locked", on: pick((r) => r.level === "ok"), off, unread, notOffered };
}
