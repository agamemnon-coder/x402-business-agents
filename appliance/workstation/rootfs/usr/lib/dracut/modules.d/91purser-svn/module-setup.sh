#!/bin/bash
# SPDX-License-Identifier: MIT
# P07-008 on the workstation: the same gate as the appliance's, in this image's own initrd. Before the disk is opened,
# `purser-svn gate` asks the TPM for the highest security version that was ever healthy on this machine; an image below it
# says so on the splash and turns the machine off, the disk shut. Added by name in the Containerfile (dracut --add).
# The unit and its drop-in are the appliance's own files (hardening/mkosi.initrd.extra), copied next to this one.
check() { return 255; }

depends() { echo bash crypt tpm2-tss; }

# shellcheck disable=SC2154 # moddir and initdir are dracut's.
install() {
    local f u=/usr/lib/systemd/system
    # Every file is needed: a gate that lacks one would stop the disk of a good image, or none at all. dracut goes on
    # after a failed install, so each one is asked for here and the build stops (the Containerfile reads the result too).
    inst_multiple bash od tr sed tail sleep plymouth tpm2_nvreadpublic tpm2_nvread || exit 1
    inst_libdir_file "libtss2-tcti-device.so*" || exit 1
    inst_script /usr/libexec/purser/purser-svn /usr/libexec/purser/purser-svn || exit 1
    inst_simple /usr/share/purser/workstation/security-version /usr/share/purser/security-version || exit 1
    for f in purser-svn-gate.service systemd-cryptsetup@.service.d/50-purser-svn.conf; do
        inst_simple "$moddir/$f" "$u/$f" || exit 1
    done
    mkdir -p "$initdir$u/cryptsetup-pre.target.wants"
    ln -sfn ../purser-svn-gate.service "$initdir$u/cryptsetup-pre.target.wants/purser-svn-gate.service"
}
