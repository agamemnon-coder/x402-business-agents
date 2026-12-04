// Platform passkeys on Purser OS (docs/security/purser-os-hardening.md, 12): web logins on the desktop become
// phishing-proof without a USB key. What exists on Linux, as of December 2026:
//   - passkeyd (https://github.com/bjn7/passkeyd, GPL-3.0, Rust, v1.9.3 of 13 November 2026, maintained): a CTAP2
//     authenticator that the browser sees as a USB HID device (uhid), keys made and kept in the TPM 2.0 (its option
//     USE_TPM_CRYPTOGRAPHY=yes; its PCR 7 policy), user verification by the account password, a fingerprint, or a PAM
//     stack. Not packaged in Fedora (AUR, its own apt repository): Purser OS builds it from the pinned tag.
//   - tpm-fido (https://github.com/psanford/tpm-fido): the same uhid idea, U2F/CTAP1 only, last changed June 2023;
//     linux-id (https://github.com/matejsmycka/linux-id) is its maintained fork. Neither does user verification by PIN.
//   - credentialsd (https://github.com/linux-credentials/credentialsd): a proposed xdg portal / D-Bus API for web
//     credentials with an experimental browser extension; it mediates authenticators, its TPM authenticator is not
//     there yet. The right long-term place; not a platform authenticator today.
// Purser OS uses passkeyd (profile platform-passkeys), configured here, never in its weakest modes: TPM only (no
// software keys), user verification always (no NO_PASS), by PAM: the account PIN, or a fingerprint when the laptop
// has a reader and the person enrolled one (fprintd). Purser's own origin keeps its stronger path: the PQ key host
// (node-linux/pq-key-host, through the pq-authenticator extension's native messaging) adds the ML-DSA-65 leg to the
// CFO's passkey (src/passkey/pqLeg.ts). A passkeyd credential could be offered to Purser Cloud's origin by the browser,
// but approvals verify only against the company's pinned approval passkeys, so such a credential approves nothing
// (isPurserOrigin lets the Security Center tell the person to use the PQ key host there).
export const PASSKEYD = { version: "v1.9.3", commit: "7863591821eb5ea730fbbe3c8fabf52bd98e5127", conf: "/etc/passkeyd.conf", pam: "/etc/pam.d/passkeyd" } as const;

export interface PasskeydOptions { guiUid: number; fingerprintReader: boolean; fingerprintEnrolled: boolean }

/** passkeyd.conf (its own KEY=VALUE format, https://github.com/bjn7/passkeyd/blob/main/passkeyd.conf). */
export function passkeydConf(o: PasskeydOptions): string {
  if (!Number.isInteger(o.guiUid) || o.guiUid < 1000 || o.guiUid > 60000) throw new Error("GUI_UID is a person's uid (1000-60000)");
  return [
    "# Written by Purser OS (appliance/hardening/src/platformPasskey.ts). TPM keys only; user verification always.",
    `GUI_UID=${o.guiUid}`,
    "RUST_LOG=warn",
    "USE_TPM_CRYPTOGRAPHY=yes",
    // PAM: the account PIN, or the fingerprint first when there is a reader and an enrolled finger (the stack below).
    "AUTH=pam",
    "",
  ].join("\n");
}

/** /etc/pam.d/passkeyd: the fingerprint (if a reader and a finger are there), else the account PIN. Never empty. */
export function passkeydPam(o: PasskeydOptions): string {
  const finger = o.fingerprintReader && o.fingerprintEnrolled;
  return [
    "#%PAM-1.0",
    "# passkeyd's user verification on Purser OS (appliance/hardening/src/platformPasskey.ts).",
    "auth       required     pam_faillock.so preauth deny=5 unlock_time=900",
    ...(finger ? ["auth       sufficient   pam_fprintd.so max-tries=3 timeout=20"] : []),
    "auth       [success=1 default=bad] pam_unix.so",
    "auth       [default=die] pam_faillock.so authfail deny=5 unlock_time=900",
    "auth       required     pam_faillock.so authsucc deny=5 unlock_time=900",
    "account    required     pam_unix.so",
    "",
  ].join("\n");
}

/** Refuse any configuration that weakens it, whoever wrote it (the self-test reads the live file with this). */
export function checkPasskeydConf(text: string): string[] {
  const kv = new Map(text.split("\n").map((l) => /^\s*([A-Z_]+)\s*=\s*(\S*)/.exec(l)).filter((m): m is RegExpExecArray => !!m).map((m) => [m[1]!, m[2]!] as const));
  const bad: string[] = [];
  if (kv.get("USE_TPM_CRYPTOGRAPHY") !== "yes") bad.push("keys are not in the TPM (USE_TPM_CRYPTOGRAPHY must be yes)");
  if (kv.has("NO_PASS")) bad.push("NO_PASS skips user verification");
  if (!["pam", "password", "fingerprint"].includes(kv.get("AUTH") ?? "")) bad.push("no user verification method");
  return bad;
}

/** The origins passkeyd must never serve: Purser's own, which always goes through the PQ key host (hybrid leg). */
export function isPurserOrigin(rpId: string, purserRpIds: readonly string[]): boolean {
  const id = rpId.toLowerCase();
  return purserRpIds.some((p) => id === p || id.endsWith(`.${p}`));
}
