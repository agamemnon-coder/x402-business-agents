// Every action a person can take in Purser OS Workstation's apps, in one registry: the command palette (Ctrl+K) lists
// exactly these, every button in the UI names one of these (data-action), and purser-desk has a handler for each
// (desk.ts CALLS, hub.ts CATALOGUE). test/purser-os-workstation.test.ts holds all three to each other, so there is
// no button without a working action and no action without a way to reach it ("no dead zones").
//
// Roles (role-aware UI): operator (administers the machine, ships releases), approver (the CFO: approvals, Cloud),
// auditor (reads the signed audit and the state; changes nothing). A role sees and can start only its actions; the
// server checks the role again.
import { CATALOGUE, type TaskKind } from "./hub.js";
import type { Role } from "./config.js";

export const APPS = ["security", "status", "approvals", "cloud", "ask", "agents", "releases", "kb", "brain", "office", "docs", "sheets", "slides", "files", "vps", "print", "pilot", "passwords", "pulse", "forge", "net", "journal", "devices", "scan", "stack", "ai", "socials", "settings", "welcome", "migrate", "audit"] as const;
export type App = (typeof APPS)[number];

export const CALL_IDS = [
  "approvals.send_to_vault", "approvals.refresh", "cloud.open_console", "cloud.sign_in", "ask.question",
  "kb.search", "kb.open", "kb.save", "kb.new_note", "brain.view", "brain.living", "brain.recall", "brain.remember", "brain.link", "brain.confirm", "brain.version", "brain.answer", "brain.system", "brain.health", "brain.agent", "brain.flow", "brain.space", "brain.closest", "brain.command", "pilot.status", "pulse.read", "forge.hash", "forge.encode", "forge.uuid", "forge.jwt", "forge.cidr", "forge.time", "forge.pqsign", "forge.pqverify", "net.read", "journal.read", "devices.read", "firewall.read", "llm.status", "llm.fetch", "llm.start", "llm.stop", "llm.chat", "advisor.run", "stack.github", "stack.cloudflare", "stack.schema", "stack.commands", "terminal.open", "scan.start", "scan.step", "scan.finish", "scan.list", "scan.get", "panic.now", "passwords.list", "passwords.reveal", "passwords.code", "passwords.save", "passwords.remove", "passwords.generate", "passwords.health", "passwords.import", "passwords.export", "office.list", "office.open", "office.new", "office.save", "office.compute", "office.export", "labs.open_test", "radios.status", "radios.off", "radios.on", "vps.list", "vps.power", "vps.snapshots", "vps.snapshot", "vps.rdp", "files.list", "files.add", "files.read", "files.rename", "files.remove", "social.draft", "social.edit", "social.discard",
  "settings.set", "settings.seal_secret", "settings.list_models", "update.check", "update.stage", "update.rollback",
  "migrate.scan", "migrate.import", "audit.verify", "audit.export", "vault.status", "role.switch", "welcome.done",
] as const;
export type CallId = (typeof CALL_IDS)[number];

export interface Action { id: string; label: string; app: App; kind: "open" | "task" | "call"; roles: readonly Role[]; gate: "none" | "pin+key"; hint: string }

const ALL: readonly Role[] = ["operator", "approver", "auditor"];
const OP: readonly Role[] = ["operator"];

const OPEN: Action[] = [
  ["security", "Security Center", ALL, "Home with the trust globe: guard, defense, updates, keys, activity"],
  ["status", "Status", ALL, "Uptime of Purser's hosts, the N1 link, N2, the witness and the vault; the security panel"],
  ["approvals", "Approvals", ["operator", "approver"], "Payments waiting for the CFO, approved on the vault's own screen"],
  ["cloud", "Purser Cloud", ALL, "Health, Sentinel's scores, approvals waiting; the console in a confined browser"],
  ["ask", "Ask Purser", ALL, "Questions about this machine and the notes, answered with citations"],
  ["agents", "Agents hub", ALL, "Purser's agents as a graph; start a task from the catalogue"],
  ["releases", "Release centre", ["operator", "auditor"], "Tags, releases, CI, notes from merged pull requests"],
  ["kb", "Knowledge", ALL, "The Markdown vault: search, backlinks, graph, the repository's docs"],
  ["brain", "Brain", ALL, "Every note as one picture, by time, space and link; where each line comes from"],
  ["office", "Office", ALL, "Documents, sheets and slides made here, in the sealed home; nothing sent"],
  ["docs", "Docs", ALL, "Documents in Markdown with the page beside them; templates, outline, find"],
  ["sheets", "Sheets", ALL, "Sheets with Purser's own formula engine; sort, fill, charts"],
  ["slides", "Slides", ALL, "Decks with layouts, speaker notes and a timer; present full screen"],
  ["pulse", "Pulse", ALL, "This machine live: CPU per core, memory, load, network and disk, temperatures, battery, the heaviest processes"],
  ["net", "Net", ALL, "Every connection of this machine and the process that holds it; the Wi-Fi around it; open networks and plain text marked"],
  ["journal", "Journal", ALL, "The system log, live, by priority, unit and words"],
  ["ai", "Local AI", ALL, "Qwen3 on this machine: pinned weights from Hugging Face, 127.0.0.1 only; chat, and an advisor that reads the scan and proposes the next steps"],
  ["stack", "Stack", ALL, "How it all hangs together, live: your GitHub repository and CI, Cloudflare's Workers and D1, the database's schema, the terminal"],
  ["scan", "Scan", ALL, "A security scan of this machine from real answers: protections, network, devices, passwords, the guard, your session; scored, signed, kept"],
  ["devices", "Devices", ALL, "USB devices and USBGuard's verdict on each, the battery's health and charge limit, how long the boot took"],
  ["forge", "Forge", ALL, "Tools on this machine: hashes, encodings, UUIDs, a JWT taken apart, CIDR ranges, Unix time"],
  ["passwords", "Passwords", OP, "Passwords, logins, one-time codes and secure notes, sealed with the post-quantum envelope; a generator, a health check, import and export"],
  ["pilot", "Pilot", ALL, "Where the pilot stands: acceptance tests A1 to A7 from the committed record, the onboarding steps, the rollback"],
  ["print", "Print", ALL, "Reports of the OS from its own reads: the brain, the agents, the servers, the files; print or save as PDF"],
  ["vps", "VPS", OP, "Your servers at Contabo: status, snapshots, remote desktop; power only with PIN and key"],
  ["files", "Files", ALL, "Your files, each sealed on its own in the sealed home"],
  ["socials", "Socials", OP, "Draft posts with Claude; publish only what you confirm"],
  ["settings", "Settings", ALL, "Purser's settings: Claude, integrations, the companion, network"],
  ["welcome", "Welcome", ALL, "First run: Purser Cloud, keys, the vault, moving from Windows"],
  ["migrate", "Move from Windows", OP, "Documents, bookmarks and Wi-Fi, read-only from the Windows partition"],
  ["audit", "Audit log", ["operator", "auditor"], "Every action, hash-chained and signed (Ed25519 + ML-DSA-65)"],
].map(([app, label, roles, hint]) => ({ id: `open.${app as string}`, label: label as string, app: app as App, kind: "open" as const, roles: roles as readonly Role[], gate: "none" as const, hint: hint as string }));

const TASKS: Action[] = (Object.keys(CATALOGUE) as TaskKind[]).map((k) => ({ id: `task.${k}`, label: CATALOGUE[k].label, app: k.startsWith("release") || k === "ci.status" ? "releases" : k.startsWith("social") ? "socials" : k.startsWith("kb") ? "kb" : "agents", kind: "task", roles: CATALOGUE[k].roles, gate: CATALOGUE[k].gate, hint: CATALOGUE[k].does }));

const CALLS: Record<CallId, Omit<Action, "id" | "kind">> = {
  "approvals.send_to_vault": { label: "Open in Purser Cloud to sign", app: "approvals", roles: ["approver", "operator"], gate: "none", hint: "Opens Purser Cloud, where the CFO signs the exact terms with Face ID; this window cannot approve" },
  "approvals.refresh": { label: "Refresh approvals", app: "approvals", roles: ["approver", "operator", "auditor"], gate: "none", hint: "Reads the approvals waiting in Purser Cloud" },
  "cloud.open_console": { label: "Open the Purser Cloud console", app: "cloud", roles: ALL, gate: "none", hint: "In a confined browser profile that reaches only the Cloud host" },
  "cloud.sign_in": { label: "Sign in to Purser Cloud (passkey)", app: "cloud", roles: ALL, gate: "none", hint: "Single sign-on with your passkey, in the confined browser" },
  "ask.question": { label: "Ask", app: "ask", roles: ALL, gate: "none", hint: "Ask Purser a question" },
  "kb.search": { label: "Search notes", app: "kb", roles: ALL, gate: "none", hint: "Titles, tags and text" },
  "kb.open": { label: "Open note", app: "kb", roles: ALL, gate: "none", hint: "With its backlinks" },
  "kb.save": { label: "Save note", app: "kb", roles: ["operator", "approver"], gate: "none", hint: "Plain Markdown in ~/Purser/Knowledge" },
  "kb.new_note": { label: "New note", app: "kb", roles: ["operator", "approver"], gate: "none", hint: "A new Markdown note" },
  "brain.view": { label: "Arrange the brain", app: "brain", roles: ALL, gate: "none", hint: "Wheel, spheres, bars, grid or stream; filtered by space, status, author, dates or words" },
  "brain.living": { label: "Read a living file", app: "brain", roles: ALL, gate: "none", hint: "Each line of a note with where it comes from" },
  "brain.recall": { label: "Recall", app: "brain", roles: ALL, gate: "none", hint: "Current notes first, weighted by confidence and recency" },
  "brain.remember": { label: "Remember", app: "brain", roles: ["operator", "approver"], gate: "none", hint: "One note per fact; a changed fact supersedes the old one, both kept" },
  "brain.link": { label: "Link two notes", app: "brain", roles: ["operator", "approver"], gate: "none", hint: "A [[link]] written in the note" },
  "brain.confirm": { label: "Confirm a note", app: "brain", roles: ["operator", "approver"], gate: "none", hint: "It still holds: no longer faded" },
  "brain.answer": { label: "Answer a question of the brain", app: "brain", roles: ALL, gate: "none", hint: "Stream, rhythm, calendar, chord, lifelines, balance or ranks, with the sentence that reads it" },
  "radios.status": { label: "Show the radios", app: "settings", roles: ALL, gate: "none", hint: "Bluetooth, Wi-Fi, mobile data and airplane mode, from rfkill" },
  "radios.off": { label: "Turn a radio off", app: "settings", roles: ALL, gate: "none", hint: "One press; all of them is airplane mode" },
  "radios.on": { label: "Turn a radio on", app: "settings", roles: OP, gate: "pin+key", hint: "On the secure screen, with your PIN and key: the machine is reachable over the air again" },
  "vps.list": { label: "List the servers", app: "vps", roles: OP, gate: "none", hint: "Your Contabo servers: status, region, size, address" },
  "vps.power": { label: "Start, stop or restart a server", app: "vps", roles: OP, gate: "pin+key", hint: "On the secure screen with your PIN and key; then Contabo is asked" },
  "vps.snapshots": { label: "List a server's snapshots", app: "vps", roles: OP, gate: "none", hint: "The snapshots Contabo keeps for this server" },
  "vps.snapshot": { label: "Take a snapshot", app: "vps", roles: OP, gate: "pin+key", hint: "On the secure screen with your PIN and key" },
  "vps.rdp": { label: "Remote desktop file", app: "vps", roles: OP, gate: "none", hint: "An .rdp file with the address and the user; never a password" },
  "files.list": { label: "List the files", app: "files", roles: ALL, gate: "none", hint: "Names, sizes and hashes from the sealed index" },
  "files.add": { label: "Add files", app: "files", roles: ["operator", "approver"], gate: "none", hint: "Each sealed on its own with Purser's post-quantum envelope; 25 MB a file" },
  "files.read": { label: "Open a file", app: "files", roles: ALL, gate: "none", hint: "Refused if it was changed outside Purser" },
  "files.rename": { label: "Rename or move a file", app: "files", roles: ["operator", "approver"], gate: "none", hint: "The name is text in the sealed index, never a path" },
  "files.remove": { label: "Remove a file", app: "files", roles: OP, gate: "none", hint: "Removed from the index and the folder" },
  "labs.open_test": { label: "Open the test environment", app: "settings", roles: ALL, gate: "none", hint: "Every beta on a home of its own, at 127.0.0.1:8471; no key, no network beyond this machine, no way to the gate or the vault" },
  "office.list": { label: "List the office files", app: "office", roles: ALL, gate: "none", hint: "Documents, sheets and slides made on this machine" },
  "office.open": { label: "Open an office file", app: "office", roles: ALL, gate: "none", hint: "From ~/Purser/Office, inside the sealed home" },
  "office.new": { label: "New document, sheet or slides", app: "office", roles: ["operator", "approver"], gate: "none", hint: "Made here; nothing is sent" },
  "office.save": { label: "Save", app: "office", roles: ["operator", "approver"], gate: "none", hint: "Checked, then written whole to the sealed home" },
  "office.compute": { label: "Calculate the sheet", app: "office", roles: ALL, gate: "none", hint: "Formulas parsed by Purser, never run as code" },
  "office.export": { label: "Export", app: "office", roles: ALL, gate: "none", hint: "CSV with formulas defused, or a page that loads and runs nothing" },
  "pulse.read": { label: "Read this machine's numbers", app: "pulse", roles: ALL, gate: "none", hint: "From /proc and /sys as the desktop user; no command is run" },
  "forge.hash": { label: "Hash a text or a file", app: "forge", roles: ALL, gate: "none", hint: "SHA-256, SHA-512, SHA3-256, SHA3-512, BLAKE2b-512" },
  "forge.encode": { label: "Encode or decode", app: "forge", roles: ALL, gate: "none", hint: "base64, base64url, hex, URL; a decode that is not valid is refused" },
  "forge.uuid": { label: "Make UUIDs", app: "forge", roles: ALL, gate: "none", hint: "v4 random, v7 sortable by time" },
  "forge.jwt": { label: "Take a JWT apart", app: "forge", roles: ALL, gate: "none", hint: "Header and claims, decoded only: never verified here" },
  "forge.cidr": { label: "Read a CIDR range", app: "forge", roles: ALL, gate: "none", hint: "Network, broadcast, hosts, mask" },
  "forge.pqsign": { label: "Sign a text with ML-DSA-65", app: "forge", roles: ALL, gate: "none", hint: "Post-quantum (FIPS 204) with this machine's own Forge key; Ed25519's sizes beside it" },
  "forge.pqverify": { label: "Verify an ML-DSA-65 signature", app: "forge", roles: ALL, gate: "none", hint: "Any public key and signature over exactly this text" },
  "net.read": { label: "Read the connections and the Wi-Fi", app: "net", roles: ALL, gate: "none", hint: "/proc/net and NetworkManager's last scan; nothing is sent, no name looked up" },
  "journal.read": { label: "Read the system log", app: "journal", roles: ALL, gate: "none", hint: "journalctl as you: by priority, unit and words" },
  "devices.read": { label: "Read the USB devices, the battery and the boot", app: "devices", roles: ALL, gate: "none", hint: "usbguard list-devices, /sys/class/power_supply and systemd-analyze; nothing is changed" },
  "llm.status": { label: "Read the local model's state", app: "ai", roles: ALL, gate: "none", hint: "which pinned models are here, which runs, the memory free" },
  "llm.fetch": { label: "Fetch a local model (PIN and key)", app: "ai", roles: OP, gate: "pin+key", hint: "from Hugging Face, the pinned commit; kept only if its SHA-256 matches" },
  "llm.start": { label: "Start the local model", app: "ai", roles: ALL, gate: "none", hint: "llama-server on 127.0.0.1 only; its weights checked first" },
  "llm.stop": { label: "Stop the local model", app: "ai", roles: ALL, gate: "none", hint: "frees its memory" },
  "llm.chat": { label: "Ask the local model", app: "ai", roles: ALL, gate: "none", hint: "never leaves this machine; the answer is text, it changes nothing" },
  "advisor.run": { label: "Ask the advisor for the next steps", app: "ai", roles: ALL, gate: "none", hint: "a fresh scan, read by the local model; it proposes, you decide" },
  "stack.github": { label: "Read the repository, pull requests and CI", app: "stack", roles: ALL, gate: "none", hint: "GitHub, GET only, with the sealed read token" },
  "stack.cloudflare": { label: "Read Cloudflare: Workers, deployments, D1", app: "stack", roles: ALL, gate: "none", hint: "GET only, with the sealed read-only Cloudflare token" },
  "stack.schema": { label: "Read the database's schema", app: "stack", roles: ALL, gate: "none", hint: "from the migrations in your clone of the repository; nothing connects to the database" },
  "stack.commands": { label: "List Purser's commands", app: "stack", roles: ALL, gate: "none", hint: "the purser-* programs on this machine" },
  "terminal.open": { label: "Open a terminal", app: "stack", roles: ALL, gate: "none", hint: "Ptyxis, in your home or in the repository" },
  "scan.start": { label: "Start a security scan", app: "scan", roles: ALL, gate: "none", hint: "reads only; each check runs on its own" },
  "scan.step": { label: "Run one check of the scan", app: "scan", roles: ALL, gate: "none", hint: "the check's real answer, or 'not checked'" },
  "scan.finish": { label: "Finish the scan: score, save, sign", app: "scan", roles: ALL, gate: "none", hint: "saved under ~/.local/share/purser/scans, signed with ML-DSA-65" },
  "scan.list": { label: "The scans so far", app: "scan", roles: ALL, gate: "none", hint: "the score of each, newest first" },
  "scan.get": { label: "Open a scan's report", app: "scan", roles: ALL, gate: "none", hint: "and check its signature" },
  "firewall.read": { label: "Read the firewall's refusals", app: "net", roles: ALL, gate: "none", hint: "the kernel's purser-nft lines of the last hour, per minute, by source and port" },
  "panic.now": { label: "Kill switch: radios off, screen locked", app: "security", roles: ALL, gate: "none", hint: "Every radio off and the session locked at once; only takes away, so no PIN is asked" },
  "forge.time": { label: "Convert Unix time", app: "forge", roles: ALL, gate: "none", hint: "Seconds or milliseconds to a date and back" },
  "passwords.list": { label: "List the passwords", app: "passwords", roles: OP, gate: "none", hint: "Titles, users and sites; never a password" },
  "passwords.reveal": { label: "Show one password", app: "passwords", roles: OP, gate: "none", hint: "One entry's password, notes and one-time code; logged" },
  "passwords.code": { label: "Show a one-time code", app: "passwords", roles: OP, gate: "none", hint: "The six digits now and the seconds they have left" },
  "passwords.save": { label: "Save a password", app: "passwords", roles: OP, gate: "none", hint: "A new entry or a change; the old password kept in its history" },
  "passwords.remove": { label: "Remove a password", app: "passwords", roles: OP, gate: "none", hint: "The entry goes from the sealed vault" },
  "passwords.generate": { label: "Generate a password", app: "passwords", roles: OP, gate: "none", hint: "From the OS's CSPRNG: characters or words, every class you ask for" },
  "passwords.health": { label: "Check the passwords' health", app: "passwords", roles: OP, gate: "none", hint: "Weak, common, reused, old, without https; nothing leaves the machine" },
  "passwords.import": { label: "Import passwords", app: "passwords", roles: OP, gate: "none", hint: "A Chrome, Edge, Firefox or Bitwarden CSV export; rows it cannot read are refused" },
  "passwords.export": { label: "Export the passwords", app: "passwords", roles: OP, gate: "pin+key", hint: "A CSV for another manager, after your PIN and key on the secure screen" },
  "pilot.status": { label: "Show where the pilot stands", app: "pilot", roles: ALL, gate: "none", hint: "Acceptance A1 to A7 from docs/pilot/acceptance-record.json, the ten onboarding steps, the rollback; a missing or week-old record says so" },
  "brain.command": { label: "Open the brain's command centre", app: "brain", roles: ALL, gate: "none", hint: "The posture from every weak spot, agent, gate and note: threat level and its reasons, a radar of what is weak where, the feed" },
  "brain.space": { label: "Show the brain's vector space", app: "brain", roles: ALL, gate: "none", hint: "Every note embedded on this machine (512-d), placed in 3-D, clustered, with its nearest notes" },
  "brain.closest": { label: "Find notes close in meaning", app: "brain", roles: ALL, gate: "none", hint: "The notes nearest one note by cosine over its embedding" },
  "brain.flow": { label: "Show which agent does what", app: "brain", roles: ALL, gate: "none", hint: "The agents in their lanes, what each hands the next, the money path's gates between them, and what they did" },
  "brain.health": { label: "Show the weak spots and dead zones", app: "brain", roles: ALL, gate: "none", hint: "Every weak spot from a record, pinned where it is, worst first; and what nothing reaches" },
  "brain.agent": { label: "Ask Purser's agent", app: "brain", roles: ALL, gate: "none", hint: "Claude with read-only tools over this machine, the brain and the repository's records; it proposes, you act" },
  "brain.system": { label: "Show the whole OS with the notes", app: "brain", roles: ALL, gate: "none", hint: "Apps, defences, keys, Sentinel and its detectors, findings, agents and spaces, as one graph" },
  "brain.version": { label: "An earlier version", app: "brain", roles: ALL, gate: "none", hint: "From the vault's history: what the note said then, and what changed since" },
  "social.draft": { label: "Draft a post with Claude", app: "socials", roles: OP, gate: "none", hint: "Claude proposes; you edit and decide" },
  "social.edit": { label: "Save draft", app: "socials", roles: OP, gate: "none", hint: "Editing clears any confirmation" },
  "social.discard": { label: "Discard draft", app: "socials", roles: OP, gate: "none", hint: "Deletes the draft from this machine" },
  "settings.set": { label: "Save setting", app: "settings", roles: OP, gate: "none", hint: "Non-secret settings; an integration does nothing until its token is sealed (PIN and key)" },
  "settings.seal_secret": { label: "Seal a key or token", app: "settings", roles: OP, gate: "pin+key", hint: "Sealed to the TPM; never shown again" },
  "settings.list_models": { label: "Load my models", app: "settings", roles: OP, gate: "none", hint: "From the API's models endpoint, for your key" },
  "update.check": { label: "Check for updates", app: "security", roles: ALL, gate: "none", hint: "bootc upgrade --check: the signed image's metadata" },
  "update.stage": { label: "Stage the update", app: "security", roles: OP, gate: "none", hint: "bootc upgrade: downloads and verifies; applied at the next restart" },
  "update.rollback": { label: "Roll back", app: "security", roles: OP, gate: "pin+key", hint: "bootc rollback: the previous image at the next restart" },
  "migrate.scan": { label: "Look for Windows", app: "migrate", roles: OP, gate: "none", hint: "Finds the Windows partition; BitLocker is left alone" },
  "migrate.import": { label: "Import", app: "migrate", roles: OP, gate: "none", hint: "Copies from a read-only mount; Windows is never changed" },
  "audit.verify": { label: "Verify the audit log", app: "audit", roles: ["operator", "auditor"], gate: "none", hint: "Every line's chain and both signatures" },
  "audit.export": { label: "Export the audit log", app: "audit", roles: ["operator", "auditor"], gate: "none", hint: "The signed lines and the public keys, to ~/Purser/Exports" },
  "vault.status": { label: "Vault status", app: "security", roles: ALL, gate: "none", hint: "Asks the vault over its API" },
  "role.switch": { label: "Switch role", app: "settings", roles: ALL, gate: "pin+key", hint: "Operator, approver or auditor; switching to operator needs PIN and key" },
  "welcome.done": { label: "Finish setup", app: "welcome", roles: ALL, gate: "none", hint: "Close the welcome" },
};

export const ACTIONS: readonly Action[] = [...OPEN, ...TASKS, ...(Object.keys(CALLS) as CallId[]).map((id) => ({ id: `call.${id}`, kind: "call" as const, ...CALLS[id] }))];

export const actionById = (id: string) => ACTIONS.find((a) => a.id === id) ?? null;
export const actionsFor = (role: Role) => ACTIONS.filter((a) => a.roles.includes(role));
