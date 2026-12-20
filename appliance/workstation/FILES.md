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

## The explorer

Files is also an explorer for your own files, beside the vault: the home folders, Purser's folders under `~/Purser`,
the drives (from `/proc/mounts` and `lsblk`) and the desktop's own trash. Breadcrumbs, list and grid, columns sorted by
name, size, modified or type, search in the folder or everything under it, several selected at once, a preview and the
details of each file. Code: `src/files/explorer.ts` (calls `explorer.*`), `ui/files.js`.
Keyboard: the arrows, Enter (open), Backspace (up), Ctrl+L (type a path; `~/` is the home; it goes through `explorer.list`
and is confined like any other), Ctrl+F (search), Ctrl+Shift+C (copy the path). No file is handed to another app:
"Copy path" is how one leaves for an app or a terminal (Purser Terminal: `ui/terminal.js`).

| What | How |
| --- | --- |
| Confined | Only inside the home, or read-only on the user's own removable drives (`/run/media/<user>`). A path must be absolute, with no `.` or `..` part and no control character; its real path (links resolved) must stay inside. A link that leads out is listed as one and never followed. |
| Changes in the home only | A new folder, a new name, the trash and back: in the home only; the last part of a path is never followed, so a rename or a trash moves the link, never what it points at. A name is one name: no slash, no `..`, at most 255 bytes. |
| Keys never opened | `~/.ssh`, `~/.gnupg`, Purser's keys and sealed folders, the browsers' profiles: listed and marked, never opened, renamed, moved or searched (`SEALED`). |
| The desktop's own trash | `~/.local/share/Trash` as freedesktop.org's trash specification has it: the `.trashinfo` record is made first, exclusively, then the file is moved; a restore goes back only into the home, only where nothing is now. |
| Nothing runs | Text comes back as text; an image only as PNG, JPEG, GIF or WebP bytes (by magic number), decoded by the page into a canvas (no URL: the CSP's `img-src 'self'` stays as it is; never SVG); a PDF as its metadata (pages, title, whether it carries JavaScript, attachments or forms), never rendered; anything else as its first 256 bytes in hex. |
| Bounded | 5,000 entries a folder, a search stops after 20,000 entries or 500 matches (and says so), text previews 256 KB, images 10 MB, a SHA-256 up to 2 GiB and only when asked. |

Tests: `test/purser-os-files-explorer.test.ts` (the refusals first: `..`, links out, keys, drives, names, the trash).
