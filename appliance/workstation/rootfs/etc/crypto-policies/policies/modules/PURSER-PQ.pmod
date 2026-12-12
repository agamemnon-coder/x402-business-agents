# SPDX-License-Identifier: MIT
# Purser OS Workstation: a subpolicy of Fedora's system crypto policy (crypto-policies(7)), set in the image with
# `update-crypto-policies --no-reload --set DEFAULT:PURSER-PQ` (Containerfile). It changes ORDER, and adds one thing:
# the SNTRUP key exchange (OpenSSH's sntrup761x25519-sha512, a post-quantum hybrid), which DEFAULT does not list. The post-quantum
# hybrid groups come first in every library that follows the policy (OpenSSL, GnuTLS, NSS, libssh, OpenSSH), so a TLS
# client on this machine offers X25519MLKEM768 (MLKEM768-X25519 here) first with its key share. Classical groups stay
# after them: a server without ML-KEM still answers with X25519 (refusing it would cut the machine off most of the web).
# Fedora's DEFAULT already lists the hybrids first today; this pins it so a change of the base policy cannot move them.
# One value per line: "+X" prepends X, "-X" removes it, so the last "+" line ends up first.
group = -MLKEM1024-X448
group = -P384-MLKEM1024
group = -P256-MLKEM768
group = -MLKEM768-X25519
group = +MLKEM1024-X448
group = +P384-MLKEM1024
group = +P256-MLKEM768
group = +MLKEM768-X25519
# The hybrid key-exchange method (KEM-ECDH) first, then SNTRUP so OpenSSH's sntrup761x25519 is allowed after ML-KEM.
key_exchange = -KEM-ECDH
key_exchange = +SNTRUP
key_exchange = +KEM-ECDH
