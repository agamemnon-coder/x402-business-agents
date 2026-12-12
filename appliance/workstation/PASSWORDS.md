# Purser Passwords

The owner's passwords, logins, one-time codes and secure notes (`src/passwords/vault.ts`, `ui/passwords.js`, app
`passwords`, operator only).

| What | How | Code |
| --- | --- | --- |
| Sealed | One envelope, Purser's post-quantum envelope (`sealWithLocalKey`, purpose `password-vault`, a 256-bit key made on this device on first use, 0600), in `~/Purser/Passwords` inside the TPM-sealed home. Each call opens it, does one thing and seals it again (atomic rename); nothing stays open | `src/passwords/vault.ts`, `src/crypto/pqenc/envelope.ts` |
| Refused when changed | A changed byte, or another device's key, opens nothing | `test/passwords-vault.test.ts` |
| No secret in the list | The list carries titles, users, sites, folders, tags, strength and issues; a password, its history, the notes and the one-time code come only from "reveal", for one entry | `reveal`, `code` |
| Clipboard | A copied password or code is cleared from the clipboard after 30 seconds | `ui/passwords.js` |
| Generator | The OS's CSPRNG (`crypto.randomInt`): characters with every class asked for, placed at random, or a passphrase of 4 to 12 words from 256 (8 bits each) | `generate` |
| Health | Weak (estimated entropy under 50 bits), common (a local list of the most used passwords), reused (the same password in two entries, compared in memory), unchanged for a year, plain http; a score of the logins without an issue. Nothing leaves the machine: no breach service is asked | `health`, `strength` |
| One-time codes | RFC 6238 (30 s, 6 digits, SHA-1), the secret base32 from the site's set-up; checked against the RFC's test vector | `code` |
| History | A changed password keeps the last 10 with the date they ended | `save` |
| Import | A Chrome, Edge, Firefox or Bitwarden CSV (name, url, username, password, note, totp); rows it cannot read are counted and refused | `import`, `csvRows` |
| Export | A CSV other managers read, only after the owner's PIN and key on the secure screen; a cell a spreadsheet would run is quoted with a leading apostrophe | `export`, `src/gated.ts` |

A URL is text to show and to match, never fetched. Tests: `test/passwords-vault.test.ts`.
