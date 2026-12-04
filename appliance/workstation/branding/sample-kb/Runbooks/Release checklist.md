---
title: Release checklist
tags: [runbook, release]
---
# Release checklist

1. Release centre: run the local dry run for the tag.
2. Read the notes drafted from the merged pull requests.
3. Start `release.yml` by workflow dispatch: PIN and key on the secure screen.
4. Check the attestation and the image signature; record it in [[2026-12-04]].

The token can only dispatch workflows: [[ADR-007 Vault on the laptop]] explains why tokens stay in purser-gated.
