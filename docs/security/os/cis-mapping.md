# Purser OS against the CIS Linux benchmark areas (P06-043)

How the Purser OS appliance image (`appliance/`) meets the areas of the CIS benchmark for RHEL-family distributions
(Fedora is one), where it does it, which test holds it, and where it departs on purpose. This is a mapping by area, not a
certified scan: no CIS-CAT run has been recorded. `test/purser-os-cis.test.ts` checks every row: the file exists, it
holds the setting, and the test named holds the file.

## Mapped settings

| CIS area | Setting | File | Test |
|---|---|---|---|
| Process hardening: ASLR | `kernel.randomize_va_space = 2` | `appliance/mkosi.extra/usr/lib/sysctl.d/90-purser.conf` | `test/purser-os-hardening.test.ts` |
| Process hardening: ptrace | `kernel.yama.ptrace_scope = 2` | `appliance/mkosi.extra/usr/lib/sysctl.d/90-purser.conf` | `test/purser-os-hardening.test.ts` |
| Process hardening: core dumps | `fs.suid_dumpable = 0` | `appliance/mkosi.extra/usr/lib/sysctl.d/90-purser.conf` | `test/purser-os-hardening.test.ts` |
| Process hardening: kernel pointers | `kernel.kptr_restrict = 2` | `appliance/mkosi.extra/usr/lib/sysctl.d/90-purser.conf` | `test/purser-os-hardening.test.ts` |
| Process hardening: dmesg | `kernel.dmesg_restrict = 1` | `appliance/mkosi.extra/usr/lib/sysctl.d/90-purser.conf` | `test/purser-os-hardening.test.ts` |
| Network parameters: IP forwarding | `net.ipv4.ip_forward = 0` | `appliance/mkosi.extra/usr/lib/sysctl.d/90-purser.conf` | `test/purser-os-hardening.test.ts` |
| Network parameters: redirects | `net.ipv4.conf.all.accept_redirects = 0` | `appliance/mkosi.extra/usr/lib/sysctl.d/90-purser.conf` | `test/purser-os-hardening.test.ts` |
| Network parameters: send redirects | `net.ipv4.conf.all.send_redirects = 0` | `appliance/mkosi.extra/usr/lib/sysctl.d/90-purser.conf` | `test/purser-os-hardening.test.ts` |
| Network parameters: source routing | `net.ipv4.conf.all.accept_source_route = 0` | `appliance/mkosi.extra/usr/lib/sysctl.d/90-purser.conf` | `test/purser-os-hardening.test.ts` |
| Network parameters: reverse path filter | `net.ipv4.conf.all.rp_filter = 1` | `appliance/mkosi.extra/usr/lib/sysctl.d/90-purser.conf` | `test/purser-os-hardening.test.ts` |
| Network parameters: martians | `net.ipv4.conf.all.log_martians = 1` | `appliance/mkosi.extra/usr/lib/sysctl.d/90-purser.conf` | `test/purser-os-hardening.test.ts` |
| Network parameters: SYN cookies | `net.ipv4.tcp_syncookies = 1` | `appliance/mkosi.extra/usr/lib/sysctl.d/90-purser.conf` | `test/purser-os-hardening.test.ts` |
| Host firewall | `enable nftables.service` | `appliance/mkosi.extra/usr/lib/systemd/system-preset/10-purser.preset` | `test/purser-os-shell.test.ts` |
| Removable media | `enable usbguard.service` | `appliance/mkosi.extra/usr/lib/systemd/system-preset/10-purser.preset` | `test/purser-os-shell.test.ts` |
| Logging and auditing: config changes | `-w /etc/purser/ -p wa -k purser-config` | `appliance/mkosi.extra/usr/lib/purser/audit/purser.rules` | `test/purser-os-shell.test.ts` |
| Remote access: no SSH server | `disable sshd.service` | `appliance/mkosi.extra/usr/lib/systemd/system-preset/10-purser.preset` | `test/purser-os-shell.test.ts` |
| Time synchronisation | `authselectmode require` | `appliance/mkosi.extra/usr/lib/purser/chrony.conf` | `test/purser-os-shell.test.ts` |
| Software updates: signed packages | `gpgcheck=1` | `appliance/scripts/verify-pins.sh` | `test/purser-os-pins.test.ts` |

## Departures, on purpose

- **Separate partitions for /tmp, /var, /home with nodev, nosuid, noexec:** the image mounts `/usr` read-only from an
  erofs image under dm-verity with a signed root hash; the root is encrypted. Integrity comes from the signed `/usr`
  rather than mount options on each partition.
- **AIDE on the appliance:** dm-verity checks every block of `/usr` on read; AIDE runs on the Workstation only
  (P06-031 tracks a drift alert for the appliance).
- **SSH server settings:** no SSH server is installed or enabled, so the SSH section does not apply.
- **Password ageing and complexity:** sign-in is with a FIDO2 key (pam-u2f), not a password policy.
- **Bootloader password:** Secure Boot with a signed unified kernel image and measured boot replace a boot loader
  password; no boot loader menu is editable.
