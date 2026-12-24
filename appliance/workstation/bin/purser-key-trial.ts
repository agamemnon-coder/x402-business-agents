// purser-key-trial (purser-key-trial.service, root, at each start before the sign-in screen): a login key that is still on
// trial goes, and the password alone signs in again. So an owner who can not get past the lock screen restarts the
// laptop. A key the owner chose to keep is never touched here. Then the list in /etc is made what this laptop keeps in
// /var: after going back a version, an old list could hold a lost key, or one whose trial is over.
import { existsSync } from "node:fs";
import { fileHost, matchKept, ownerHere } from "../src/key/host.js";
import { endTrial } from "../src/key/setup.js";
import { RECORD_FILE } from "../src/key/facts.js";

const user = ownerHere();
if (!user || !existsSync(RECORD_FILE)) process.exit(0);
const host = fileHost(user);
console.log(endTrial(host) ? "purser-key-trial: the login key was on trial; the password alone signs in" : "purser-key-trial: nothing on trial");
if (matchKept(host)) console.log("purser-key-trial: the list of login keys was not this laptop's own; it is again");
