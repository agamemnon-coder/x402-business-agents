// npm run rob:bundle: /rob's checks for the browser (src/rob/workerBundle.gen.ts). Run it after any change to a check that
// a bill passes (src/ap/, src/policy/); test/rob-bundle.test.ts fails with this sentence until you do.
import { writeFileSync } from "node:fs";
import { brotliCompressSync } from "node:zlib";
import { robWorkerGen, robWorkerSource } from "./robBuild.js";

const { js, inputs } = await robWorkerSource();
writeFileSync("src/rob/workerBundle.gen.ts", robWorkerGen(js));
console.log(`src/rob/workerBundle.gen.ts: ${js.length} characters, ${brotliCompressSync(js).length} bytes compressed, from ${inputs.length} files`);
