// The server's folder on the share: made for it, or given to it when the platform made it first. A container that is started
// with a folder of the share that is not there gets one made for it, as root, and the server is not root.
import { chmodSync, chownSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";

/** The server's user in its image (cloud/node-host/Dockerfile). */
export const SERVER = { uid: 65532, gid: 65532 };

/** An empty folder becomes the server's own. One that holds anything stays as it is, whoever it belongs to: it is the server's data. */
export function giveFolder(to: string, owner = SERVER, own: (path: string, uid: number, gid: number) => void = chownSync): void {
  if (!existsSync(to)) mkdirSync(to, { mode: 0o700 });
  if (readdirSync(to).length || statSync(to).uid === owner.uid) return;
  chmodSync(to, 0o700);
  own(to, owner.uid, owner.gid);
}
