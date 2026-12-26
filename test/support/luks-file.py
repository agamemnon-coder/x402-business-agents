# The cryptsetup program for test/purser-os-disk-key.test.ts, on an image file: libcryptsetup itself, with systemd's own
# TPM token plugin. No device mapper and no real disk. `format` makes the image (a LUKS2 header with one passphrase).
import ctypes as C
import os
import sys

L = C.CDLL("libcryptsetup.so.12")
args = sys.argv[1:]
cd = C.c_void_p()
assert L.crypt_init(C.byref(cd), args[-1].encode()) == 0


class Kdf(C.Structure):
    _fields_ = [("type", C.c_char_p), ("hash", C.c_char_p), ("ms", C.c_uint32), ("iterations", C.c_uint32), ("memory", C.c_uint32), ("threads", C.c_uint32), ("flags", C.c_uint32)]


class Tpm(C.Structure):
    _fields_ = [("mask", C.c_uint32), ("device", C.c_char_p), ("signature", C.c_char_p)]


if args[0] == "format":
    fast = Kdf(b"pbkdf2", b"sha256", 0, 1000, 0, 0, 3)
    assert L.crypt_set_pbkdf_type(cd, C.byref(fast)) == 0
    assert L.crypt_format(cd, b"LUKS2", b"aes", b"xts-plain64", None, None, C.c_size_t(64), None) == 0
    first = os.environ["PASSWORD"].encode()
    sys.exit(0 if L.crypt_keyslot_add_by_volume_key(cd, -1, None, C.c_size_t(0), first, C.c_size_t(len(first))) >= 0 else 1)
assert L.crypt_load(cd, b"LUKS2", None) == 0
if args[0] == "luksDump":
    text = C.c_char_p()
    assert L.crypt_dump_json(cd, C.byref(text), 0) == 0
    print(text.value.decode())
elif args[0] == "open" and "--test-passphrase" in args and "--token-only" in args:
    pin = os.environ["PIN"].encode()
    how = Tpm(0xFFFFFFFF, os.environ["PURSER_TPM2_DEVICE"].encode(), os.environ["PCR_SIGNATURE"].encode())
    token = int(args[args.index("--token-id") + 1])
    sys.exit(0 if L.crypt_activate_by_token_pin(cd, None, b"systemd-tpm2", token, pin, C.c_size_t(len(pin)), C.byref(how), 0) >= 0 else 1)
elif args[:2] == ["token", "remove"]:
    sys.exit(0 if L.crypt_token_json_set(cd, int(args[args.index("--token-id") + 1]), None) >= 0 else 1)
else:
    sys.exit(2)
