#!/bin/bash
# The PQ key host's second factor over a FIDO2 security key's hmac-secret extension (a YubiKey 5), with libfido2's
# tools (Fedora: package fido2-tools). Speaks purser.second-factor/v1 (node-linux/pq-key-host/src/second_factor.rs):
# one JSON line in, one out. The key's touch is required for every derive (user presence); the secret is the
# authenticator's HMAC over the salt, which never leaves the key in any other form.
#
#   enrol:  fido2-cred -M -h  makes a non-resident credential with hmac-secret, rp "purser-pq-key-host"; its credential
#           id is the handle; then one assertion gives the secret.
#   derive: fido2-assert -G -h with that credential id and the stored salt; the hmac secret is output line 5
#           (fido2-assert(1): client data hash, rp id, authenticator data, signature, hmac secret).
# Inputs are the host's own, already checked (base64url and a domain name); they are matched again here and never
# reach a shell as code. Not run against a YubiKey in this repository's tests (a fake program stands in).
set -euo pipefail
umask 077
IFS= read -r -n 4096 line
field() { printf '%s' "$line" | sed -n "s/.*\"$1\":\"\([A-Za-z0-9._-]*\)\".*/\1/p"; }
op=$(field op); salt=$(field salt); handle=$(field handle)
case "$line" in *'"protocol":"purser.second-factor/v1"'*) ;; *) exit 2 ;; esac
b64std() { local s="${1//-/+}"; s="${s//_//}"; while [ $(( ${#s} % 4 )) -ne 0 ]; do s="$s="; done; printf '%s' "$s"; }
b64url() { tr '+/' '-_' | tr -d '=\n'; }
device=$(fido2-token -L | head -n1 | cut -d: -f1)
[ -n "$device" ] || { echo "no FIDO2 key" >&2; exit 1; }
rp="purser-pq-key-host"
cdh=$(head -c 32 /dev/urandom | base64 -w0)

assert() { # $1 credential id (std base64)
  printf '%s\n%s\n%s\n%s\n' "$cdh" "$rp" "$1" "$(b64std "$salt")" | fido2-assert -G -h -t up=true "$device" | sed -n 5p
}

case "$op" in
  enrol)
    uid=$(head -c 16 /dev/urandom | base64 -w0)
    cred=$(printf '%s\n%s\n%s\n%s\n' "$cdh" "$rp" "purser" "$uid" | fido2-cred -M -h "$device" | sed -n 5p)
    [ -n "$cred" ] || exit 1
    secret=$(assert "$cred")
    [ -n "$secret" ] || exit 1
    printf '{"handle":"%s","secret":"%s"}\n' "$(printf '%s' "$cred" | b64url)" "$(printf '%s' "$secret" | b64url)"
    ;;
  derive)
    [ -n "$handle" ] || exit 2
    secret=$(assert "$(b64std "$handle")")
    [ -n "$secret" ] || exit 1
    printf '{"secret":"%s"}\n' "$(printf '%s' "$secret" | b64url)"
    ;;
  *) exit 2 ;;
esac
