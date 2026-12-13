// npm run evidence:wall: /proof's evidence wall, every figure read from its committed record
// (src/redesign/evidenceWallData.ts), into docs/evidence/evidence-wall.json, which /proof renders. Run it again after a
// new record (a new recording of the /try walks under docs/runs is added up with the others); test/evidence-wall.test.ts
// fails while the file is behind its records.
// It also rewrites the README's wall line (under the proof strip) and llms.txt's section "## The evidence wall, from the
// records" from the same file. 21 Nov 2026 (Max: "the second architecture animation can go"): it no longer draws the
// README's evidence map (docs/assets/readme/evidence-map-*.svg); the map stays on /proof. 13 Dec 2026 (the README a
// two-minute front page): the wall line is in docs/readme-in-full.md, with the proof strip and the rest the README said.
import { readFileSync, writeFileSync } from "node:fs";
import { evidenceWall, evidenceWallFile } from "../src/redesign/evidenceWallData.js";
import { README_WALL_PREFIX, WALL_FILE, evidenceWallLlms, readmeWallLine, withWallSection } from "../src/redesign/evidenceWall.js";
import { README_IN_FULL, withInFullLine } from "./readme-in-full.js";

const wall = evidenceWall();
writeFileSync(WALL_FILE, evidenceWallFile(wall));
writeFileSync("llms.txt", withWallSection(readFileSync("llms.txt", "utf8"), evidenceWallLlms(wall)));
writeFileSync(README_IN_FULL, withInFullLine(readFileSync(README_IN_FULL, "utf8"), README_WALL_PREFIX, readmeWallLine(wall)));
console.log(`wrote ${WALL_FILE}, the wall line in ${README_IN_FULL} and llms.txt's evidence section`);
