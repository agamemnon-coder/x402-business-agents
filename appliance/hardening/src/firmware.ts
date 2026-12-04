// The firmware panel of the Security Center (docs/security/purser-os-hardening.md, 9): what is below Secure Boot,
// read from fwupd's Host Security ID report (https://fwupd.github.io/libfwupdplugin/hsi.html), offline. fwupd reads the
// Intel Boot Guard state from the CPU's MSRs and the ME's state over MEI, the Secure Boot dbx from the UEFI variable,
// and lists the devices it can update; on Purser OS its metadata refresh is off (fwupd-refresh.timer is disabled), so
// metadata and cabinet files come on a stick and fwupd checks their LVFS signatures (jcat) itself.
//
//   fwupdmgr security --json --force   the HSI attributes (one per check: AppstreamId, HsiResult, Flags)
//   fwupdmgr get-devices --json        the devices, versions, and whether each can be updated
import { z } from "zod";

const Attr = z.object({ AppstreamId: z.string().max(120), HsiLevel: z.number().int().optional(), HsiResult: z.string().max(60).optional(), Flags: z.array(z.string().max(60)).max(40).optional(), Name: z.string().max(200).optional() }).passthrough();
export const SecurityReport = z.object({ HostSecurityId: z.string().max(80).optional(), SecurityAttributes: z.array(Attr).max(200) }).passthrough();
const Device = z.object({ Name: z.string().max(200), Plugin: z.string().max(60).optional(), Version: z.string().max(80).optional(), VersionLowest: z.string().max(80).optional(), Flags: z.array(z.string().max(60)).max(60).optional(), Guid: z.array(z.string().max(60)).max(40).optional() }).passthrough();
export const DeviceList = z.object({ Devices: z.array(Device).max(200) }).passthrough();

export type State = "ok" | "warn" | "bad" | "unknown";
export interface Row { id: string; label: string; state: State; value: string; source: string }
export interface Panel { hsi: string; rows: Row[]; updatable: { name: string; version: string }[] }

const attr = (r: z.infer<typeof SecurityReport>, id: string) => r.SecurityAttributes.find((a) => a.AppstreamId === id);
/** fwupd marks an attribute that holds with the "success" flag; its HsiResult says what it found. */
const row = (r: z.infer<typeof SecurityReport>, id: string, label: string): Row => {
  const a = attr(r, id);
  if (!a) return { id, label, state: "unknown", value: "not reported by fwupd", source: id };
  const ok = (a.Flags ?? []).includes("success");
  return { id, label, state: ok ? "ok" : "bad", value: a.HsiResult ?? (ok ? "holds" : "does not hold"), source: id };
};

/** dbx versions that fwupd shows as a date (YYYYMMDD) give an age; older than this is flagged. */
export const DBX_MAX_AGE_DAYS = 365;

export function panel(securityJson: string, devicesJson: string, now: Date): Panel {
  let r: z.infer<typeof SecurityReport> = { SecurityAttributes: [] };
  let d: z.infer<typeof DeviceList> = { Devices: [] };
  try { r = SecurityReport.parse(JSON.parse(securityJson)); } catch { /* shown as unknown */ }
  try { d = DeviceList.parse(JSON.parse(devicesJson)); } catch { /* shown as unknown */ }
  const rows: Row[] = [
    row(r, "org.fwupd.hsi.IntelBootguard.Enabled", "Intel Boot Guard enabled"),
    row(r, "org.fwupd.hsi.IntelBootguard.Verified", "Boot Guard verified boot"),
    row(r, "org.fwupd.hsi.IntelBootguard.Acm", "Boot Guard ACM protected"),
    row(r, "org.fwupd.hsi.IntelBootguard.Policy", "Boot Guard error policy"),
    row(r, "org.fwupd.hsi.IntelBootguard.Otp", "Boot Guard OTP fused"),
    row(r, "org.fwupd.hsi.Mei.ManufacturingMode", "ME manufacturing mode off"),
    row(r, "org.fwupd.hsi.Mei.OverrideStrap", "ME override strap off"),
    row(r, "org.fwupd.hsi.Mei.Version", "ME version not vulnerable"),
    row(r, "org.fwupd.hsi.SpiBios", "SPI flash write-protected"),
    row(r, "org.fwupd.hsi.Uefi.SecureBoot", "UEFI Secure Boot"),
    row(r, "org.fwupd.hsi.Tpm.Version20", "TPM 2.0"),
    row(r, "org.fwupd.hsi.Iommu", "IOMMU"),
  ];
  const me = d.Devices.find((x) => /management engine|\bCSME\b|\bME\b/i.test(x.Name));
  rows.push({ id: "me.version", label: "Intel ME version", state: me?.Version ? "ok" : "unknown", value: me?.Version ?? "not reported", source: "fwupdmgr get-devices" });
  const dbx = d.Devices.find((x) => x.Plugin === "uefi_dbx" || /dbx/i.test(x.Name));
  if (!dbx?.Version) rows.push({ id: "dbx", label: "Secure Boot dbx", state: "unknown", value: "not reported", source: "fwupdmgr get-devices" });
  else {
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(dbx.Version);
    const age = m ? Math.floor((now.getTime() - Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) / 86400_000) : null;
    rows.push({ id: "dbx", label: "Secure Boot dbx", state: age === null ? "ok" : age > DBX_MAX_AGE_DAYS ? "warn" : "ok", value: age === null ? `version ${dbx.Version}` : `${dbx.Version} (${age} days old)`, source: "fwupdmgr get-devices (uefi_dbx)" });
  }
  const updatable = d.Devices.filter((x) => (x.Flags ?? []).includes("updatable")).map((x) => ({ name: x.Name.slice(0, 80), version: (x.Version ?? "").slice(0, 40) }));
  return { hsi: r.HostSecurityId ?? "unknown", rows, updatable };
}

/** A cabinet file on the firmware stick, by name only (fwupd checks its signature). */
export const CAB = /^[A-Za-z0-9._-]{1,120}\.cab$/;
export const FIRMWARE_STICK = "/run/purser-firmware";
