# Purser OS: hardware notes, disposal and residual risks (P02-005, P05-030, P05-038, P06-038, P07-014, P07-025)

**Disk encryption (P02-005).** LUKS2 uses AES-XTS: confidentiality only, no integrity. An attacker who can write to
the disk can flip ciphertext blocks undetected. Integrity comes from dm-verity on the signed `/usr`; the writable
data partition has none, so the money-path state there is protected by its own signatures (audit chain, anchors), not
by the disk.

**Speculative execution (P05-030).** The image boots with `mitigations=auto,nosmt` and `spectre_v2=on`
(`appliance/mkosi.conf`, `mkosi.conf.d/50-hardening.conf`): SMT off, kernel defaults for every known
microarchitectural flaw. Residual risk: new flaws before a kernel update (patch SLA: [os-patching](../policies/os-patching.md));
the node runs only Purser's own workloads, so cross-tenant leakage on the CPU is not a case.

**Supported hardware (P07-014).** Tested: the one target laptop described in [linux-node](../linux-node.md) and the
appliance VM images. Anything else is unsupported until it passes the boot, attestation and wipe checks there; the
matrix grows with each tested model (model, firmware version, OS image digest, date).

**Temporary files and SSD limits (P06-038).** Secrets live in tmpfs or TPM-sealed blobs, never on plain disk. On an
SSD, overwriting a file does not erase it (wear levelling, spare blocks): Purser never relies on shredding files;
erasure is cryptographic (TPM clear makes the LUKS key unrecoverable).

**Disposal and recycling (P05-038, P07-025).**
1. Revoke the node's keys and certificates (key log; notary device revocation).
2. Run the retire wipe (`purser-lost-wipe`: TPM clear, the LUKS header destroyed): the data is cryptographically gone.
3. Record it: date, device serial, who, the wipe's output hash, in the owner's asset register.
4. Physical destruction only for a disk that cannot be wiped (failed TPM or controller): shred or a certified recycler,
   with a certificate kept.
