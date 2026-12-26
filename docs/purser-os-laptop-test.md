# Purser OS on the real laptop: the test, in order

For the owner, with the ThinkPad on its charger. Everything here was built and tested as code; **none of it has run on
the real laptop yet**, so this list is the first try. Do one part a day if you like. Test money only.

**The way back, before you start.** Purser OS keeps the version before the update. If a start goes wrong: turn the laptop
on again and pick the older line in the boot menu. Have three things on paper: the disk's recovery key, your password,
and the recovery key from Settings, *Your key*. Stop at the first line that shows something else, write it down, and go back.

## Part 1: the first start (20 minutes)

| | Do | Right when | If not |
|---|---|---|---|
| 1 | Make our copy of the base, build and sign the image: [INSTALL.md](../appliance/INSTALL.md#part-w-purser-os-workstation), W1a and W1. The build stops by itself if `pam-u2f` is older than 1.3.2 | The workflow is green | It says which step is missing |
| 2 | In a terminal, before the restart: `usbguard list-devices` | Your keyboard and touchpad say `hardwired` | Enrol them first (INSTALL.md, W7a) |
| 3 | Update (*Updates*, or INSTALL.md, W3) and restart | You can open the disk, sign in, lock with Super and L, and unlock | The older version in the boot menu |
| 4 | `purser status`, `getenforce`, `systemctl --failed` | Green or a reason; `Enforcing`; nothing failed | A service of ours that failed: note its name. `run0 semanage permissive -a <domain>` lets it work until it is repaired |
| 5 | `bootc status` | Signed, and an older version to go back to | Do not go on without the older version |

## Part 2: what guards you (20 minutes)

| | Do | Right when | If not |
|---|---|---|---|
| 6 | `purser-programs list`. Then download a small program and start it | "On". The program does not start, and Guard names it | `run0 purser-programs off`; at the start, `purser.programs=off` in the boot menu |
| 7 | Turn Wi-Fi off and on with Purser's switch, with PIN and key. Then try the switch in GNOME's menu | Only Purser's switch works | Was Wi-Fi off before the update? `run0 nmcli radio wifi on`, once |
| 8 | `run0 systemctl stop firewalld`, wait two minutes, then `run0 systemctl start firewalld` | Status says the protection is off, and every agent is paused. You resume them yourself | Pause the agents yourself in the Agents hub |
| 9 | Look by day and by night | The app icons turn light by day and dark by night | Only how it looks |

## Part 3: your key (15 minutes)

Do the check list in [YOUR-KEY.md](../appliance/workstation/YOUR-KEY.md#check-list-15-minutes-on-the-real-thinkpad), from
its first line to its last. The paper key comes first. A new key is on trial: until you press *Keep it*, a restart brings
back your password alone. Going back to an older version after you replaced a key also brings back the older list of keys:
keep the old key until you are sure, or use the paper key with Ctrl, Alt and F5.

## Part 4: Purser Cloud beside it (15 minutes)

| | Do | Right when | If not |
|---|---|---|---|
| 10 | In Purser Cloud: Connections, Connect your AI, tick *For a Purser laptop*, type the laptop's name, make the key with your passkey. On the laptop: Settings, Purser Cloud, seal it | Settings, Connections says when it last worked, and what it may never do | It says why. A key that can do more than read is refused |
| 11 | File one test invoice above your limit. Open *Approvals* on the laptop, sign on your phone | The laptop shows the same terms as the phone, and stops waiting after you signed. **The laptop never signs** | Trust the phone's screen |
| 12 | In Purser Cloud, open *Laptops* (Settings, Security) on your phone. Look, do not report anything lost | The page fits and reads well, in English and Dutch | A lost report is for good for that name |

## Part 5: only on the appliance (the notary's own machine)

| | Do | Right when | If not |
|---|---|---|---|
| 13 | Settings: loosen one setting | The screen changes to Purser's own secure screen, asks the PIN there, and comes back | On tty2: `run0 /usr/libexec/purser/purser-settingsd --set <setting> <value>` |
| 14 | `run0 /usr/libexec/purser/purser-ram-wipe check` | "the firmware wipes RAM at the next start" | "UNKNOWN": this laptop does not offer it. Good to know, nothing to do |
| 15 | Start once more after an update | The disk stays open after the start screen. A version with an older security number turns itself off | The rescue stick ([purser-os-hardening.md](security/purser-os-hardening.md)) |
| 16 | Enrol the security chip and pin the policy ([purser-os-hardening.md](security/purser-os-hardening.md), section 7) | *Is it safe?* and *Laptops* say when it was last proved unchanged | It says what failed. This laptop's co-signature does not count until it is right again |
| 17 | Last of all, with a signed release: allow security updates by themselves (PIN and key), leave it locked on the charger | It installs once, restarts in your hours, and asks the disk's PIN | It goes back to the version before and says so |

## What to send back

The number of the line, what you saw, and a photo of the screen without a PIN or a recovery key on it. The rest of what
only the laptop can show: [purser-os-workstation.md](security/purser-os-workstation.md#checked-here-and-not) and
[purser-os.md](security/purser-os.md#checked-here-and-not).
