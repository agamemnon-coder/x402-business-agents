# The Workstation image's signing key (public half)

`image-signing.pub` goes here: the public key of the sigstore key pair the owner makes for the image (appliance/INSTALL.md,
"Purser OS Workstation", step W1). The private key never enters the repository: it is the `WORKSTATION_SIGNING_KEY`
secret of the GitHub environment `workstation-signing` (`main` only), which the `workstation-image` workflow's publish job alone uses, used by `podman push --sign-by-sigstore-private-key`.

Until it is here, images are built but not published or signed, and `/etc/containers/policy.json` refuses every image
for `ghcr.io/agamemnon-coder/purser-os-workstation`: bootc cannot switch to or update from an unsigned image (fail closed).
