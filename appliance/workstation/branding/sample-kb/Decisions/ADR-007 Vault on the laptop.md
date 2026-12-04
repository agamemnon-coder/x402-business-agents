---
title: ADR-007 Vault on the laptop
tags: [decision, security]
status: accepted
---
# ADR-007: the vault on the laptop, behind a VM boundary

**Decision.** Keep N2 and the CFO's passkey in a Firecracker microVM on the workstation, reached only by a typed vsock
API, with the trusted prompt on its own VT and the security key's touch verified inside the vault.

**Why not a user account.** A user boundary shares the kernel, D-Bus, the session and the files' permissions with the
desktop; the VM leaves KVM, virtio-vsock and three byte streams.

**Limit.** Root on the host, or a host kernel exploit, still reaches the vault. Separate hardware is stronger.

See [[Vault]], [[purser-os-workstation]].
