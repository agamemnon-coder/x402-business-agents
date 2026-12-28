// purser-key-trial (purser-key-trial.service, root, at each start before the sign-in screen): a login key that is still on
// trial goes, and the password alone signs in again. So an owner who can not get past the lock screen restarts the
// laptop. A key the owner chose to keep is never touched here.
import { existsSync } from "node:fs";
import { fileHost, ownerHere } from "../src/key/host.js";
import { endTrial } from "../src/key/setup.js";
import { RECORD_FILE } from "../src/key/facts.js";

const user = ownerHere();
if (!user || !existsSync(RECORD_FILE)) process.exit(0);
console.log(endTrial(fileHost(user)) ? "purser-key-trial: the login key was on trial; the password alone signs in" : "purser-key-trial: nothing on trial");
