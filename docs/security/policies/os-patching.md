# Purser OS: base, updates and patch SLA (P06-001)

- **Base:** stock Fedora kernel and packages, minimal set (`appliance/pins/inputs.env`); no custom kernel.
- **Patch SLA:** a security update for a package in the image ships in a new signed image within 7 days for critical or
  known-exploited, 30 days for high, the next monthly image for the rest. The pin move in `inputs.env` is the change
  that carries it, reviewed like code.
- **How the node learns:** `purser-update-check.timer` compares the running image with the latest signed release daily
  and alerts the owner when it is behind.
- **Rollback:** A/B images; a failed boot health check returns to the previous image.
