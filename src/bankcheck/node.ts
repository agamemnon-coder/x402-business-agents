// The bank's own check with Node's crypto and the signature check Purser already has (src/try/receipt.ts).
import { createHash } from "node:crypto";
import { sepaText } from "../lib/sepaText.js";
import { verifyReceipt } from "../try/receipt.js";
import type { BankDeps } from "./check.js";

export const NODE_DEPS: BankDeps = { sha256: (t) => createHash("sha256").update(t).digest("hex"), verify: verifyReceipt, sepaText };
