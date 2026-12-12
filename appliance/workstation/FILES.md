# Purser Files

A place to keep files on the Workstation, in `~/Purser/Files` inside the TPM-sealed home, each file sealed on its own.

| What | How | Code |
| --- | --- | --- |
| Sealed one by one | Each file is sealed with Purser's post-quantum envelope (`sealWithLocalKey`, purpose `file-vault`, a 256-bit key made on the device on first use, 0600). The names, sizes, types, folders and SHA-256 hashes live in a sealed index of their own: the folder on disk shows only random ids | `src/files/vault.ts`, `src/crypto/pqenc/envelope.ts` |
| Refused when changed | A file changed on disk does not open (the envelope's authentication fails), and a file swapped for another one of the vault is refused by its hash; another device's key opens nothing | `src/files/vault.ts` |
| A name is never a path | Files are stored by random id; a name with a slash, a backslash or a control character is refused | `src/files/vault.ts` |
| Nothing runs | A file comes back as bytes to save, or as text to read when it is text (by type or extension); nothing is rendered (the desk's CSP loads no image or frame) | `ui/files.js` |
| Larger requests only here | A file goes to `/api/upload`, which takes up to 36 MiB and only for `files.add`; every other request keeps the 64 KiB cap | `src/desk.ts` (`UPLOAD_CALLS`, `UPLOAD_CAP`) |

25 MB a file, 2,000 files. Adding and renaming: the operator and the approver; removing: the operator. Tests:
`test/files-vault.test.ts`, `test/purser-os-workstation.test.ts`.
