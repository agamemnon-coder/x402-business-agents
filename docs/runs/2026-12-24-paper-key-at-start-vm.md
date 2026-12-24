# The paper key at start, in a virtual machine (24 December 2026)

**What was asked:** the start PIN is forgotten. Does the laptop ever ask for the recovery key on paper?

**Where:** a virtual machine, not a ThinkPad. Fedora Cloud 45 with systemd 262-3.fc45, dracut 111, kernel 7.2.11; QEMU
with a software TPM (swtpm) set to allow 32 wrong PINs, as laptops do. The encrypted disk was a 64 MB file made for this
test, with a password, a start PIN bound to the TPM (`--tpm2-with-pin=yes`, PCR 7) and a recovery key. No real disk, key or
secret was used. The key slot in some rows is made up: a virtual machine has no security key.

**Without our setting** the start PIN was asked again and again. The run was stopped after 9 and 11 wrong answers, and the
paper key had never been asked for.

**With `rd.luks.options=fido2-device=auto,tpm2-device=auto`** a disk without a key slot did not start at all. Not used.

**With our setting** (`rootfs/usr/lib/bootc/kargs.d/20-purser-disk-ways-in.toml`):

| The disk and what was typed | Questions | Result |
|---|---|---|
| Start PIN right at once | 1 | opened |
| Two wrong PINs, then the right one; the disk also has a key slot | 3 | opened |
| PIN forgotten, the paper key typed each time | 6 | opened with the paper key |
| The same, the disk also has a key slot | 6 | opened with the paper key |
| An empty answer, then the paper key (with a key slot) | 2 | opened with the paper key |
| One wrong PIN, two empty answers, then the paper key | 4 | opened with the paper key |
| Five wrong PINs, then the disk password | 6 | opened |
| Five wrong PINs, one wrong paper key, then the right one | 7 | opened |
| A new, empty chip: the PIN can not work | 2 | opened with the paper key |
| No chip at all, a disk that has a start PIN | 1 | opened with the paper key |
| A disk with only a password: one wrong, then right | 2 | opened |
| A disk with a password and a paper key: one wrong, then the paper key | 2 | opened |
| A disk with only a password, no chip | 1 | opened |

The paper key was typed as it is made: small letters, with the 7 dashes. Without the dashes, with spaces, or in capitals the same
kind of slot refused it in a second test on an ordinary file (cryptsetup, no virtual machine): systemd passes on what was typed.

So the shortest way: press Enter with nothing typed, then type the paper key. Only empty answers, one after the other, stopped the
start after three of them at the second question; starting again begins from the front.

**Not shown here:** a real ThinkPad, its own chip, the graphical start screen, and a real security key.
