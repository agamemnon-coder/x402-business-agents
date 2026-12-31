// Where the decoys stand: the only paths they ever answer (./door.ts). Two kinds, and nothing else:
//
//   doors    a fixed list of addresses that programs try on every site in the hope that somebody forgot a file there.
//            No page of Purser links to one, no part of Purser asks for one, and none is an address of the site, of
//            Purser Cloud or of the Node host. test/decoys-routes.test.ts asks all three.
//   rooms    what the doors lead to, below a few folders. A room's name ends in a mark made from the deployment's own
//            secret (./pages.ts), so only an address that a page of the maze has named is one. A guess is the plain 404.
//
// A path is taken as it was sent. One with a percent sign, a double slash, a capital or anything else out of the ordinary
// is not decoded and is never a decoy, so no spelling of a real address can land here.

/** What a page is made to look like. */
export type Look = "listing" | "settings" | "log" | "answer" | "note" | "table" | "dump";

/** The folders the rooms are in; each is a door of its own too. Every link of every page is below one of them. */
export const FOLDERS = ["/backup/", "/old/", "/private/", "/logs/", "/admin/export/", "/api/internal/"] as const;

const DOORS: ReadonlyMap<string, Look> = new Map<string, Look>([
  ...FOLDERS.flatMap((f): [string, Look][] => [[f, f === "/api/internal/" ? "answer" : "listing"], [f.slice(0, -1), f === "/api/internal/" ? "answer" : "listing"]]),
  ["/.env", "settings"], ["/.env.local", "settings"], ["/.env.production", "settings"], ["/.env.backup", "settings"], ["/.env.old", "settings"],
  ["/.git/config", "settings"], ["/.htpasswd", "settings"], ["/config.yml", "settings"], ["/config.old", "settings"], ["/wp-config.php.bak", "settings"],
  ["/wp-admin", "listing"], ["/wp-admin/", "listing"], ["/wp-login.php", "listing"], ["/phpmyadmin", "listing"], ["/phpmyadmin/", "listing"], ["/pma", "listing"], ["/pma/", "listing"], ["/adminer.php", "listing"],
  ["/backups", "listing"], ["/backups/", "listing"], ["/server-status", "log"], ["/debug.log", "log"], ["/error.log", "log"],
  ["/backup.sql", "dump"], ["/dump.sql", "dump"], ["/db.sql", "dump"], ["/database.sql", "dump"], ["/backup.csv", "table"],
  ["/api/internal/status", "answer"], ["/api/internal/config", "answer"], ["/api/internal/export", "answer"], ["/api/debug", "answer"], ["/config.json", "answer"],
  ["/admin/backup", "listing"], ["/admin/logs", "listing"], ["/notes.txt", "note"], ["/todo.txt", "note"],
]);

/** The doors, for the tests. */
export const DOOR_PATHS: readonly string[] = [...DOORS.keys()];

/** The endings of a room's address, and what it looks like. "/": a folder. */
export const ENDINGS = { "/": "listing", ".conf": "settings", ".log": "log", ".json": "answer", ".txt": "note", ".csv": "table", ".sql": "dump" } as const satisfies Record<string, Look>;
export type Ending = keyof typeof ENDINGS;

/** The longest address of a room, and how many folders deep one lies. */
export const PATH_MAX = 200, DEEP_MAX = 3;

export interface Place {
  look: Look;
  /** The folder it is in, or is. */
  folder: string;
  /** How many folders below one of FOLDERS that is. */
  deep: number;
  /** A room: the mark in its address, still to be checked against the folder it says it is in. Absent: a door. */
  room?: { inFolder: string; name: string; ending: Ending; mark: string };
}

const ROOM = /^((?:[a-z0-9]+-)+)(\d[a-z0-9]{3})(\/?|\.[a-z]+)$/;

/** The place an address names, or null: the plain 404. A room's mark is not checked here (./pages.ts). */
export function placeOf(path: string): Place | null {
  const door = DOORS.get(path);
  if (door) return { look: door, folder: FOLDERS.find((f) => path === f || path === f.slice(0, -1)) ?? "/backup/", deep: 0 };
  const root = FOLDERS.find((f) => path.startsWith(f));
  if (!root || path.length > PATH_MAX) return null;
  const cut = path.lastIndexOf("/", path.length - 2) + 1, inFolder = path.slice(0, cut), deep = inFolder.slice(root.length).split("/").length - 1;
  const m = ROOM.exec(path.slice(cut)), ending = m && (m[3] || "/");
  if (!m || !ending || !Object.hasOwn(ENDINGS, ending) || deep > DEEP_MAX || (ending === "/" && deep === DEEP_MAX)) return null;
  const name = m[1]!, mark = m[2]!;
  // The folders above it only have to look like folders: a name's mark is made with the whole address of its folder.
  if (!inFolder.slice(root.length).split("/").slice(0, -1).every((s) => ROOM.test(s))) return null;
  const folder = ending === "/" ? `${inFolder}${name}${mark}/` : inFolder;
  return { look: ENDINGS[ending as Ending], folder, deep: ending === "/" ? deep + 1 : deep, room: { inFolder, name, ending: ending as Ending, mark } };
}
