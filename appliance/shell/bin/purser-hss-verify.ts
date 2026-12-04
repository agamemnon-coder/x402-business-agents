// Purser OS: the purser-hss-verify program (bundled by appliance/scripts/prepare-artifacts.sh): the release's HSS/LMS
// signature for purser-update-verify (../src/hssVerifyCli.ts).
import { main } from "../src/hssVerifyCli.js";

process.exitCode = main(process.argv.slice(2));
