---
title: Vault
tags: [security, approvals]
---
# Vault

The Purser Vault is a Firecracker microVM on this laptop with the CFO's ML-DSA-65 passkey and notary N2. The desktop
reaches it only through a typed vsock API: `status`, `approval.request`, `approval.result`, `approval.cancel`.

- It hashes the terms itself and signs SHA-256("purser/approve/v1" || terms_sha256).
- Approvals show on its own screen (VT 9) with my three words; then I touch the key.
- If the three words are missing or wrong: refuse, then follow [[Guard incident]].

Separate hardware is still stronger: see [[ADR-007 Vault on the laptop]] and [[purser-os-workstation]].
