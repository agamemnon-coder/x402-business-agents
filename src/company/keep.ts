// How long Purser keeps what it holds of a company or a person it talks to (22 Dec 2026): the one place these terms are
// written. The desks delete by them (worker/src/growthDesk.ts, worker/src/crmDesk.ts), the owner reads them beside each
// person, and docs/compliance/marketing-outreach.md, "How long", names the same days: test/company-crm.test.ts compares.
import { PILOT_RETENTION_DAYS } from "../business/pilotRequest.js";
import type { Words } from "./api.js";

export const KEEP = {
  /** Never written to, from the last thing done with it. */
  not_written: 90,
  /** Written to or spoken with, from the last message, answer or call. */
  written: 365,
  /** Asked for a pilot, from the request. */
  asked: PILOT_RETENTION_DAYS,
} as const;

/** Why a person's data is held, as the owner reads it and as an export says it. */
export const WHY: Record<keyof typeof KEEP | "runs", Words> = {
  not_written: { en: "You may want to write to them: one business to another (GDPR Art. 6(1)(f)).", nl: "Je wilt ze misschien schrijven: van bedrijf tot bedrijf (AVG art. 6 lid 1 f)." },
  written: { en: "You are in contact: one business to another (GDPR Art. 6(1)(f)).", nl: "Jullie hebben contact: van bedrijf tot bedrijf (AVG art. 6 lid 1 f)." },
  asked: { en: "They asked for a pilot (GDPR Art. 6(1)(b)).", nl: "Ze vroegen een pilot aan (AVG art. 6 lid 1 b)." },
  runs: { en: "Their pilot or contract runs (GDPR Art. 6(1)(b)).", nl: "Hun pilot of contract loopt (AVG art. 6 lid 1 b)." },
};
