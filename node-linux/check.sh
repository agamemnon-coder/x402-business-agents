#!/bin/bash
# Purser Security Node: read-only checks of this Linux machine (docs/security/linux-node.md). It changes nothing: it
# only reads files under /sys, /proc, /etc and /run and runs query commands (no write, no start/stop, no enrolment).
#
#   sudo node-linux/check.sh          one line per check: PASS, FAIL, WARN (a choice to look at) or SKIP (cannot tell)
#   sudo node-linux/check.sh --json   the same as a JSON array of {id, status, detail} (strings only), for the AI reader
#
# Exit code: 0 when nothing FAILs, 1 otherwise. Run as root: some facts (the LUKS header, the firewall, sshd's effective
# configuration) are readable by root only; without root those checks say SKIP.
#
# First, and not something a script can check: this must be the owner's own machine, never an employer's laptop
# (company IT policy and intellectual property). The ThinkPad X1 Carbon Gen 12 here is the owner's, wiped, and used for
# nothing else.
set -uo pipefail
export LC_ALL=C
JSON=0
[ "${1:-}" = "--json" ] && JSON=1
FAILS=0
FIRST=1
[ $JSON -eq 1 ] && printf '['

have() { command -v "$1" >/dev/null 2>&1; }
esc() { printf '%s' "$1" | tr -d '\000-\010\013-\037' | tr '\n\t' '  ' | sed 's/\\/\\\\/g; s/"/\\"/g' | cut -c1-400; }
report() { # id status detail
  [ "$2" = FAIL ] && FAILS=$((FAILS + 1))
  if [ $JSON -eq 1 ]; then
    [ $FIRST -eq 1 ] || printf ','
    FIRST=0
    printf '\n{"id":"%s","status":"%s","detail":"%s"}' "$1" "$2" "$(esc "$3")"
  else
    printf '%-5s %-28s %s\n' "$2" "$1" "$3"
  fi
}
ROOT=0
[ "$(id -u)" -eq 0 ] && ROOT=1
# On Purser OS (the appliance image, appliance/) the same checks run with the appliance's layout: nothing listens but
# loopback (N2 dials out), updates are image-based (purser-update), the key host is in /usr/libexec/purser.
APPLIANCE=0
grep -qx 'VARIANT_ID=purser-appliance' "${PURSER_OS_RELEASE:-/usr/lib/os-release}" 2>/dev/null && APPLIANCE=1
efivar() { # name-guid: the variable's last data byte as a number, or empty
  local f="/sys/firmware/efi/efivars/$1"
  [ -r "$f" ] && od -An -t u1 -j 4 -N 1 "$f" 2>/dev/null | tr -d ' '
}
GLOBAL=8be4df61-93ca-11d2-aa0d-00e098032b8c

# --- Firmware and boot -----------------------------------------------------------------------------------------------
if [ ! -d /sys/firmware/efi ]; then
  report secure-boot FAIL "not booted in UEFI mode"
else
  sb=$(efivar "SecureBoot-$GLOBAL"); setup=$(efivar "SetupMode-$GLOBAL"); deployed=$(efivar "DeployedMode-$GLOBAL")
  if [ "$sb" = "1" ] && [ "$setup" = "0" ]; then report secure-boot PASS "Secure Boot on, firmware in user mode"; else report secure-boot FAIL "SecureBoot=${sb:-?} SetupMode=${setup:-?}"; fi
  if [ "$deployed" = "1" ]; then report secure-boot-deployed PASS "DeployedMode=1"; else report secure-boot-deployed WARN "DeployedMode=${deployed:-absent}: set Secure Boot to deployed mode if the firmware offers it"; fi
fi
if [ -r /sys/kernel/security/lockdown ]; then
  lock=$(cat /sys/kernel/security/lockdown)
  case "$lock" in *"[integrity]"*|*"[confidentiality]"*) report kernel-lockdown PASS "$lock" ;; *) report kernel-lockdown FAIL "$lock" ;; esac
else
  report kernel-lockdown SKIP "/sys/kernel/security/lockdown not readable"
fi

# --- TPM ---------------------------------------------------------------------------------------------------------------
if [ -e /dev/tpmrm0 ]; then
  report tpm-present PASS "/dev/tpmrm0"
  if have tpm2_getcap; then
    caps=$(TPM2TOOLS_TCTI=device:/dev/tpmrm0 tpm2_getcap properties-fixed 2>/dev/null)
    mfr=$(printf '%s\n' "$caps" | awk '/TPM2_PT_MANUFACTURER:/{f=1} f&&/value:/{print $2; exit}' | tr -d '"')
    case "$mfr" in
      INTC) report tpm-discrete WARN "manufacturer INTC: Intel PTT (firmware TPM). The X1 Carbon Gen 12 has a discrete TPM (PSREF): select it in the BIOS Security Chip setting" ;;
      "") report tpm-discrete SKIP "manufacturer not readable" ;;
      *) report tpm-discrete PASS "manufacturer $mfr (not Intel PTT)" ;;
    esac
    var=$(TPM2TOOLS_TCTI=device:/dev/tpmrm0 tpm2_getcap properties-variable 2>/dev/null)
    maxt=$(printf '%s\n' "$var" | sed -n 's/.*TPM2_PT_MAX_AUTH_FAIL: *0x\([0-9A-Fa-f]*\).*/\1/p')
    cnt=$(printf '%s\n' "$var" | sed -n 's/.*TPM2_PT_LOCKOUT_COUNTER: *0x\([0-9A-Fa-f]*\).*/\1/p')
    lauth=$(printf '%s\n' "$var" | sed -n 's/.*lockoutAuthSet: *\([01]\).*/\1/p')
    if [ -n "$maxt" ]; then
      maxd=$((16#$maxt)); cntd=$((16#${cnt:-0}))
      if [ "$maxd" -le 32 ] && [ "$maxd" -gt 0 ]; then report tpm-lockout PASS "max tries $maxd, failed so far $cntd"; else report tpm-lockout WARN "max tries $maxd: the PIN's guess limit is the TPM's; 32 or fewer is advised"; fi
      [ "$lauth" = "1" ] && report tpm-lockout-auth PASS "lockout authorization set" || report tpm-lockout-auth WARN "no lockout authorization: anyone with root can reset the dictionary-attack counter"
    else
      report tpm-lockout SKIP "tpm2_getcap gave no lockout state (are you in group tss or root?)"
    fi
  else
    report tpm-lockout SKIP "tpm2-tools not installed"
  fi
else
  report tpm-present FAIL "no /dev/tpmrm0: enable the Security Chip in the BIOS"
fi

# --- Disk: LUKS2 with TPM2 + PIN ---------------------------------------------------------------------------------------
if [ $ROOT -eq 1 ] && have cryptsetup && have lsblk; then
  luks=$(lsblk -nrpo NAME,FSTYPE | awk '$2=="crypto_LUKS"{print $1}')
  if [ -z "$luks" ]; then
    report luks FAIL "no LUKS volume found"
  else
    for dev in $luks; do
      dump=$(cryptsetup luksDump "$dev" 2>/dev/null)
      ver=$(printf '%s\n' "$dump" | sed -n 's/^Version:[[:space:]]*\([0-9]\).*/\1/p')
      [ "$ver" = "2" ] && report "luks2:$dev" PASS "LUKS2" || report "luks2:$dev" FAIL "LUKS version ${ver:-?}"
      if printf '%s\n' "$dump" | grep -q "systemd-tpm2"; then
        pin=$(printf '%s\n' "$dump" | sed -n 's/.*tpm2-pin:[[:space:]]*\(.*\)/\1/p' | head -n1)
        pcrs=$(printf '%s\n' "$dump" | sed -n 's/.*tpm2-hash-pcrs:[[:space:]]*\(.*\)/\1/p' | head -n1)
        pkp=$(printf '%s\n' "$dump" | sed -n 's/.*tpm2-pubkey-pcrs:[[:space:]]*\(.*\)/\1/p' | head -n1)
        [ "$pin" = "true" ] && report "luks-tpm2-pin:$dev" PASS "TPM2 token needs a PIN" || report "luks-tpm2-pin:$dev" FAIL "TPM2 token without PIN (systemd-cryptenroll --tpm2-with-pin=yes)"
        case "+$pcrs+" in *+7+*) report "luks-pcr7:$dev" PASS "literal PCRs: $pcrs" ;; *) report "luks-pcr7:$dev" FAIL "PCR 7 not in the literal PCRs ($pcrs)" ;; esac
        case "+$pkp+" in *+11+*) report "luks-signed-pcr11:$dev" PASS "signed policy over PCR $pkp" ;; *) report "luks-signed-pcr11:$dev" WARN "no signed PCR 11 policy (UKI with ukify-signed PCR policy advised); literal PCRs: $pcrs" ;; esac
      else
        report "luks-tpm2:$dev" FAIL "no systemd-tpm2 token: systemd-cryptenroll --tpm2-device=auto --tpm2-with-pin=yes ..."
      fi
      printf '%s\n' "$dump" | grep -q "systemd-fido2" && report "luks-fido2:$dev" PASS "a FIDO2 (YubiKey) token is enrolled too" || report "luks-fido2:$dev" WARN "no FIDO2 token (optional: systemd-cryptenroll --fido2-device=auto)"
    done
  fi
else
  report luks SKIP "needs root, cryptsetup and lsblk"
fi

# --- Boot policy for the PQ key host and credentials ------------------------------------------------------------------
pk=""
for d in /etc/systemd /run/systemd /usr/lib/systemd; do [ -f "$d/tpm2-pcr-public-key.pem" ] && pk="$d/tpm2-pcr-public-key.pem" && break; done
if [ -n "$pk" ] && [ -f /run/systemd/tpm2-pcr-signature.json ]; then report pcr-signed-policy PASS "UKI boot with a signed PCR 11 policy ($pk)"; else report pcr-signed-policy WARN "no signed PCR 11 policy for this boot: literal PCRs (0, 2, 4, 7, 9) are used and every kernel update needs a re-seal"; fi

# --- Swap and hibernation -----------------------------------------------------------------------------------------------
if have swapon; then
  swaps=$(swapon --noheadings --show=NAME 2>/dev/null)
  if [ -z "$swaps" ]; then report swap PASS "no swap"
  else
    bad=""
    for s in $swaps; do
      case "$s" in /dev/zram*) ;; *)
        if have lsblk && lsblk -nrso TYPE "$s" 2>/dev/null | grep -qx crypt; then :; else bad="$bad $s"; fi ;;
      esac
    done
    [ -z "$bad" ] && report swap PASS "swap is zram or on dm-crypt: $(echo $swaps)" || report swap FAIL "unencrypted swap:$bad"
  fi
else
  report swap SKIP "swapon not found"
fi
if [ ! -r /sys/power/disk ]; then report hibernation SKIP "/sys/power/disk not readable"; elif grep -q "\[disabled\]" /sys/power/disk; then report hibernation PASS "disabled"; else report hibernation WARN "hibernation not disabled ($(cat /sys/power/disk))"; fi

# --- DMA: IOMMU and Thunderbolt -------------------------------------------------------------------------------------------
if [ -d /sys/kernel/iommu_groups ] && [ -n "$(ls -A /sys/kernel/iommu_groups 2>/dev/null)" ]; then report iommu PASS "$(ls /sys/kernel/iommu_groups | wc -l) IOMMU groups"; else report iommu FAIL "no IOMMU groups: enable VT-d / Kernel DMA Protection in the BIOS"; fi
tb_seen=0
for d in /sys/bus/thunderbolt/devices/domain*; do
  [ -d "$d" ] || continue
  tb_seen=1
  dp=$(cat "$d/iommu_dma_protection" 2>/dev/null); lvl=$(cat "$d/security" 2>/dev/null)
  [ "$dp" = "1" ] && report "thunderbolt-dma:$(basename "$d")" PASS "iommu_dma_protection=1" || report "thunderbolt-dma:$(basename "$d")" FAIL "iommu_dma_protection=${dp:-?}"
  case "$lvl" in user|secure|dponly|usbonly|nopcie) report "thunderbolt-level:$(basename "$d")" PASS "security level $lvl" ;; *) report "thunderbolt-level:$(basename "$d")" FAIL "security level ${lvl:-?}" ;; esac
done
[ $tb_seen -eq 0 ] && report thunderbolt SKIP "no Thunderbolt domain visible"

# --- Memory encryption (Intel TME) ------------------------------------------------------------------------------------------
if grep -qw tme /proc/cpuinfo 2>/dev/null; then
  if [ $ROOT -eq 1 ] && have dmesg && dmesg 2>/dev/null | grep -qi "tme.*enabled"; then report tme PASS "TME reported enabled by the firmware"; else report tme WARN "the CPU reports TME; enable Total Memory Encryption in the BIOS if offered"; fi
else
  report tme WARN "the CPU does not report TME (Intel ARK lists TME-MK as No for the Core Ultra 5 125U): cold-boot protection rests on the disk lock and power-off"
fi

# --- Radios ---------------------------------------------------------------------------------------------------------------------
if have rfkill; then
  for t in bluetooth wwan; do
    st=$(rfkill -rn -o TYPE,SOFT,HARD 2>/dev/null | awk -v t="$t" '$1==t{print $2"/"$3}' | head -n1)
    [ -z "$st" ] && { report "radio-$t" PASS "no $t device"; continue; }
    case "$st" in blocked/*|*/blocked) report "radio-$t" PASS "$t blocked" ;; *) report "radio-$t" WARN "$t not blocked (disable it in the BIOS, or rfkill block $t)" ;; esac
  done
else
  report radios SKIP "rfkill not found"
fi

# --- Firewall: default deny ------------------------------------------------------------------------------------------------------
if [ $ROOT -eq 1 ] && have nft; then
  rs=$(nft list ruleset 2>/dev/null)
  in_drop=$(printf '%s\n' "$rs" | grep -c "hook input priority .*policy drop")
  out_drop=$(printf '%s\n' "$rs" | grep -c "hook output priority .*policy drop")
  [ "$in_drop" -ge 1 ] && report firewall-input PASS "input policy drop" || report firewall-input FAIL "no input chain with policy drop"
  [ "$out_drop" -ge 1 ] && report firewall-output PASS "output policy drop" || report firewall-output WARN "no output chain with policy drop"
else
  report firewall SKIP "needs root and nft"
fi

# --- Listening sockets: loopback and the WireGuard address only --------------------------------------------------------------------
if have ss; then
  allowed='^(127\.|\[::1\]|::1|10\.77\.0\.2:)'; where="loopback and 10.77.0.2 only"
  [ $APPLIANCE -eq 1 ] && { allowed='^(127\.|\[::1\]|::1)'; where="loopback only (notary N2 dials out)"; }
  open=$(ss -Htlnu 2>/dev/null | awk '{print $5}' | grep -vE "$allowed" | sort -u | tr '\n' ' ')
  [ -z "$open" ] && report listeners PASS "$where" || report listeners FAIL "listening elsewhere: $open"
else
  report listeners SKIP "ss not found"
fi
if [ $APPLIANCE -eq 1 ]; then
  report wireguard SKIP "Purser OS: notary N2 uses its outbound link (TLS 1.3, X25519MLKEM768), not wg-purser"
elif have wg && [ $ROOT -eq 1 ]; then
  if wg show wg-purser >/dev/null 2>&1; then
    report wireguard PASS "wg-purser up"
    psk=$(wg show wg-purser preshared-keys 2>/dev/null | awk '{print $2}' | sort -u)
    case "$psk" in ""|"(none)") report wireguard-psk WARN "no PresharedKey: the tunnel's own keys rest on X25519 alone (mTLS inside stays post-quantum)" ;; *) report wireguard-psk PASS "PresharedKey set on every peer" ;; esac
  else
    report wireguard WARN "wg-purser not up"
  fi
else
  report wireguard SKIP "needs root and wg"
fi

# --- Post-quantum links: Caddy's mutual TLS and the SSH client --------------------------------------------------------------
if [ -x /usr/local/bin/caddy-2.11.9 ]; then
  report caddy-version PASS "$(/usr/local/bin/caddy-2.11.9 version 2>/dev/null | cut -d' ' -f1)"
  cf=/etc/purser/caddy/Caddyfile
  if [ -r "$cf" ]; then
    grep -Eq '^[[:space:]]*curves[[:space:]]+x25519mlkem768' "$cf" && report caddy-pq-kex PASS "curves start with x25519mlkem768" || report caddy-pq-kex FAIL "$cf does not put x25519mlkem768 first"
    grep -Eq 'mode[[:space:]]+require_and_verify' "$cf" && report caddy-mtls PASS "client certificates required and verified" || report caddy-mtls FAIL "client_auth require_and_verify missing"
  else
    report caddy-config SKIP "$cf not readable"
  fi
else
  report caddy-version SKIP "Caddy 2.11.9 not installed at /usr/local/bin/caddy-2.11.9"
fi
if have ssh; then
  ckex=$(ssh -G 10.77.0.1 2>/dev/null | sed -n 's/^kexalgorithms //p')
  case "$ckex" in mlkem768x25519-sha256*|sntrup761x25519-sha512*) report ssh-client-pq-kex PASS "client offers ${ckex%%,*} first" ;; *) report ssh-client-pq-kex WARN "the SSH client's first key exchange is ${ckex%%,*}" ;; esac
fi

# --- Services: sandboxed -----------------------------------------------------------------------------------------------------------------
if have systemd-analyze && have systemctl; then
  units="purser-notary purser-witness purser-caddy purser-llm purser-ai-reader"
  [ $APPLIANCE -eq 1 ] && units="purser-notary-n2 purser-witness"
  for u in $units; do
    systemctl cat "$u.service" >/dev/null 2>&1 || { report "sandbox:$u" SKIP "not installed"; continue; }
    line=$(systemd-analyze security --no-pager "$u.service" 2>/dev/null | grep "Overall exposure level")
    score=$(printf '%s' "$line" | sed -n 's/.*: *\([0-9.]*\) .*/\1/p')
    if [ -n "$score" ] && awk -v s="$score" 'BEGIN{exit !(s<=2.0)}'; then report "sandbox:$u" PASS "$line"; else report "sandbox:$u" FAIL "${line:-no score}"; fi
  done
  if [ $APPLIANCE -eq 1 ]; then
    report auto-updates PASS "Purser OS: image updates through purser-update (SLH-DSA-signed, A/B, no downgrade)"
  else
    systemctl is-enabled dnf5-automatic.timer >/dev/null 2>&1 && report auto-updates PASS "dnf5-automatic.timer enabled" || report auto-updates FAIL "dnf5-automatic.timer not enabled"
  fi
else
  report sandbox SKIP "systemd-analyze not found"
fi
if have dnf; then
  dnf needs-restarting -r >/dev/null 2>&1 && report reboot-pending PASS "no reboot pending" || report reboot-pending FAIL "a reboot is pending (new kernel, systemd or firmware)"
fi

# --- SSH: post-quantum key exchange only ----------------------------------------------------------------------------------------------------
if have sshd && [ $ROOT -eq 1 ]; then
  kex=$(sshd -T 2>/dev/null | sed -n 's/^kexalgorithms //p')
  other=$(printf '%s' "$kex" | tr ',' '\n' | grep -vE '^(mlkem768x25519-sha256|sntrup761x25519-sha512(@openssh.com)?)$' | tr '\n' ' ')
  [ -n "$kex" ] && [ -z "$other" ] && report ssh-pq-kex PASS "$kex" || report ssh-pq-kex FAIL "classical key exchange offered: ${other:-unknown}"
  ver=$(ssh -V 2>&1 | sed -n 's/^OpenSSH_\([0-9]*\)\..*/\1/p')
  [ -n "$ver" ] && [ "$ver" -ge 10 ] && report openssh-version PASS "OpenSSH $ver.x" || report openssh-version FAIL "OpenSSH ${ver:-?} (10 or later needed)"
else
  report ssh SKIP "needs root and sshd"
fi

# --- The PQ key host --------------------------------------------------------------------------------------------------------------------------
KEYHOST=/usr/local/lib/purser/purser-pq-key-host
[ $APPLIANCE -eq 1 ] && KEYHOST=/usr/libexec/purser/pq-key-host
if [ -x "$KEYHOST" ]; then
  report pq-key-host PASS "$("$KEYHOST" --version 2>/dev/null)"
  cfg=/etc/purser/pq-key-host.json
  if [ -f "$cfg" ]; then
    perm=$(stat -c '%U %a' "$cfg")
    [ "$perm" = "root 644" ] && report pq-key-host-config PASS "$cfg root 0644" || report pq-key-host-config FAIL "$cfg is $perm (root 644 expected)"
    grep -q PLACEHOLDER "$cfg" && report pq-key-host-origin FAIL "the extension id is still the placeholder"
  else
    report pq-key-host-config FAIL "no $cfg"
  fi
else
  report pq-key-host SKIP "not installed"
fi

# --- One machine, one purpose ----------------------------------------------------------------------------------------------------------------
humans=$(awk -F: '$3>=1000 && $3<60000 {print $1}' /etc/passwd | tr '\n' ' ')
n=$(printf '%s' "$humans" | wc -w)
[ "$n" -le 2 ] && report accounts PASS "human accounts: ${humans:-none}" || report accounts WARN "more human accounts than the owner and purser-admin: $humans"

if [ $JSON -eq 1 ]; then printf '\n]\n'; fi
[ $FAILS -eq 0 ]
