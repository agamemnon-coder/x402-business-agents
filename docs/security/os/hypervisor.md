# Purser OS: hypervisor hardening and passthrough policy (P06-021)

- Research sandboxes run in Firecracker microVMs started by its `jailer` (chroot, seccomp, own uid, cgroup caps):
  `appliance/research-sandbox/`.
- **No device passthrough**: no PCI, USB or GPU device is ever given to a guest; guests get virtio-net through the
  egress proxy and a virtio-block scratch disk only.
- Guest images are pinned by digest; a guest has no access to the TPM, the vault or the host's keys.
- Memory and vCPUs are fixed per VM (1 to 8 vCPUs, 1 to 16 GiB, SMT off; `host/config.ts`): a guest cannot take more.
