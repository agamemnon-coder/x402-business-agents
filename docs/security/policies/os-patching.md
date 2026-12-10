# Purser OS: base, updates and patch SLA (P06-001)

- **Base:** stock Fedora kernel and packages, minimal set (`appliance/pins/inputs.env`); no custom kernel.
- **Patch SLA:** a security update for a package in the image ships in a new signed image within 7 days for critical or
  known-exploited, 30 days for high, the next monthly image for the rest. The pin move in `inputs.env` is the change
  that carries it, reviewed like code.
- **How the node learns:** `purser-update-check.timer` (10 minutes after boot, then daily) fetches only the latest
  release's signed metadata, verifies it and tells the operator; installing needs the operator.
- **Not yet:** A/B partitions with automatic rollback (P07-007, open).
