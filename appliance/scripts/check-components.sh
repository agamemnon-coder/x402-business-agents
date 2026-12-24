#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Is every component the image needs present in this checkout, in the shape appliance/CONTRACT.md defines?
# Prints one line per missing piece, with the contract section that defines it, and exits 1 if anything is missing.
#
#   appliance/scripts/check-components.sh [profile ...]
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

missing=0
want() { # want <path> <contract section> <what>
    if [ ! -e "$REPO_DIR/$1" ]; then
        printf 'MISSING %-48s %s (appliance/CONTRACT.md %s)\n' "$1" "$3" "$2" >&2
        missing=1
    fi
}
want_script() { # want_script <package.json> <script name> <contract section>
    if [ -f "$REPO_DIR/$1" ] && ! jq -e --arg s "$2" '.scripts[$s]' "$REPO_DIR/$1" >/dev/null 2>&1; then
        printf 'MISSING %-48s npm script "%s" (appliance/CONTRACT.md %s)\n' "$1" "$2" "$3" >&2
        missing=1
    fi
}

want node-linux/install.sh                 "§1" "the installer the image build calls with --destdir"
want node-linux/check.sh                   "§6" "the on-device security checks (purser-boot-check runs it)"
want node-linux/pq-key-host/Cargo.toml     "§2" "the Rust TPM ML-DSA key host"
want node-linux/pq-key-host/Cargo.lock     "§2" "its lock file (cargo build --locked)"
want node-linux/systemd/purser-notary-n2.service "§3" "notary N2's unit"
want node-linux/systemd/purser-witness.service   "§3" "the witness unit"
want pq-authenticator/package.json         "§4" "the Purser PQ authenticator extension"
want_script pq-authenticator/package.json build "§4"
want_script pq-authenticator/package.json pack  "§4"

# §9: Purser OS itself (this tree): the shell and its settings, the boot splash, the defences the image and
# purser-status rely on. Each named when it is missing.
E=appliance/mkosi.extra
T=$E/usr/share/plymouth/themes/purser
want appliance/shell/src/server.ts               "§9" "the Purser OS shell (home screen, 127.0.0.1:8450)"
want appliance/shell/src/settingsd.ts            "§9" "the settings daemon (PIN + security key to loosen)"
want appliance/shell/src/settings.ts             "§9" "the settings and the configuration each writes"
want appliance/shell/src/egress.ts               "§9" "the kiosk's egress proxy (Purser Cloud's host only)"
want appliance/shell/src/update-check.ts         "§9" "the update check (signed metadata only)"
want appliance/shell/src/firewall.ts             "§9" "the firewall's read-only view"
for f in index.html app.js app.css; do want "appliance/shell/ui/$f" "§9" "the shell's UI"; done
want "$T/purser.plymouth"                        "§9" "the Plymouth theme purser"
want "$T/purser.script"                          "§9" "the Plymouth theme's script"
for f in backdrop.png grid.png mark.png glow.png halo.png ring.png comet.png trail.png wordmark.png bullet.png panel-pin.png panel-retry.png panel-recovery.png panel-token.png panel-generic.png panel-passphrase.png panel-either.png \
    msg-tpm-unseal.png msg-tpm-ok.png msg-integrity-ok.png msg-integrity-fail.png msg-update-trial.png msg-update-fallback.png msg-update-blessed.png msg-shutdown.png msg-reboot.png; do
    want "$T/$f" "§9" "a boot splash picture (npx tsx appliance/branding/render.ts --assets)"
done
want $E/usr/share/plymouth/plymouthd.defaults    "§9" "Plymouth's default theme (purser)"
want appliance/mkosi.initrd.conf/mkosi.conf      "§9" "the initrd's Plymouth (the disk PIN prompt)"
want $E/usr/lib/purser/usbguard/rules.conf       "§9" "USBGuard's policy (block new devices)"
want $E/usr/lib/purser/usbguard/usbguard-daemon.conf "§9" "USBGuard's daemon configuration"
want $E/usr/lib/sysctl.d/90-purser.conf          "§9" "the sysctl hardening set"
want $E/usr/lib/purser/nftables.conf             "§9" "the firewall (default deny, per-service allowlists)"
want $E/usr/libexec/purser/purser-egress-sets    "§9" "the firewall's per-service address sets"
want $E/usr/lib/systemd/resolved.conf.d/50-purser.conf "§9" "the local resolver (DNSSEC, DNS over TLS)"
want $E/usr/lib/purser/chrony.conf               "§9" "time with NTS (chrony)"
want $E/usr/lib/purser/iwd/main.conf             "§9" "Wi-Fi MAC address randomisation (iwd)"
want $E/usr/lib/purser/audit/purser.rules        "§9" "the audit rules (keys, notary, settings)"
want $E/usr/lib/systemd/logind.conf.d/50-purser.conf "§9" "auto-lock for text sessions"
want $E/usr/lib/udev/rules.d/90-purser-key-removal.rules "§9" "lock when the security key is removed"
want $E/usr/lib/modprobe.d/purser-microphone.conf "§9" "the microphone off"
want $E/usr/libexec/purser/purser-boot-splash    "§9" "the boot's states on the splash"
if [ -f "$REPO_DIR/appliance/mkosi.conf" ]; then
    for opt in lockdown=confidentiality module.sig_enforce=1 init_on_alloc=1 init_on_free=1 slab_nomerge page_alloc.shuffle=1 \
        randomize_kstack_offset=on vsyscall=none ia32_emulation=0 splash; do
        grep -Eq "^[[:space:]]+$opt\$" "$REPO_DIR/appliance/mkosi.conf" ||
            { printf 'MISSING %-48s kernel command line option %s (appliance/CONTRACT.md §9)\n' appliance/mkosi.conf "$opt" >&2; missing=1; }
    done
    if sed -n '/^Packages=/,/^[A-Z]/p' "$REPO_DIR/appliance/mkosi.conf" | grep -Eq '^[[:space:]]+openssh-server$'; then
        printf 'REFUSED %-48s the base image carries an SSH server (only the remote-admin profile may; appliance/CONTRACT.md §9)\n' appliance/mkosi.conf >&2
        missing=1
    fi
fi

# The same checks as purser-status --self-test, on the image's configuration (so a build cannot drop one silently).
need_line() { # need_line <file under the repo> <extended regex> <what>
    if [ -f "$REPO_DIR/$1" ] && ! grep -Eq -- "$2" "$REPO_DIR/$1"; then
        printf 'MISSING %-48s %s (appliance/CONTRACT.md §9)\n' "$1" "$3" >&2
        missing=1
    fi
}
P=appliance/chromium/purser-policy.json.in
for kv in '"DeveloperToolsAvailability": 2' '"DownloadRestrictions": 3' '"PrintingEnabled": false' '"AllowFileSelectionDialogs": false' \
    '"URLBlocklist": \["\*"\]' '"IncognitoModeAvailability": 1' '"ExtensionInstallBlocklist": \["\*"\]' '"DefaultPopupsSetting": 2' \
    '"DefaultClipboardSetting": 2' '"ScreenCaptureAllowed": false' '"WebRtcIPHandling": "disable_non_proxied_udp"' '"ProxyServer": "127.0.0.1:8451"'; do
    need_line "$P" "$kv" "kiosk policy ${kv%%:*}"
done
N=$E/usr/lib/purser/nftables.conf
for c in input forward output; do need_line "$N" "type filter hook $c priority filter; policy drop;" "firewall: $c policy drop"; done
need_line $E/usr/lib/purser/usbguard/usbguard-daemon.conf '^ImplicitPolicyTarget=block$' "USBGuard blocks what no rule names"
need_line $E/usr/lib/sysctl.d/90-purser.conf '^kernel\.kptr_restrict = 2$' "the sysctl set (kptr_restrict)"
need_line $E/usr/lib/purser/chrony.conf '^authselectmode require$' "time from authenticated (NTS) sources only"
need_line $E/usr/lib/purser/greetd/config.toml 'cage -d --' "the kiosk without VT switching (cage without -s)"
need_line $E/efi/loader/loader.conf '^editor no$' "no boot menu editor"

for p in "$@"; do
    case "$p" in
        ai-reader) want node-linux/ai-reader "§5" "the optional local AI reader (Intel NPU)" ;;
        research-sandbox) want appliance/research-sandbox/host/proxy.ts "§7" "the research sandbox's host tools" ;;
        remote-admin | npu-triage | platform-passkeys | phone-passkey) ;;
        *) die "unknown profile $p" ;;
    esac
done

if [ "$missing" = 1 ]; then
    exit 1
fi
note "all components present"
