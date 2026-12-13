// Purser's agent mark (13 Dec 2026, the owner: "the robot pictogram looks ugly; use an agent mark, a four-point spark").
// Drawn here, our own: one four-point star whose sides curve in, its vertical rays a little longer than its horizontal
// ones, and a small companion spark at its upper right. No other company's logo is copied or traced.
//
// AGENT_ICON is the mark in the site's icon style (24 x 24, stroked with currentColor, as src/ui/icons.ts draws Lucide's),
// so any page draws it with the same helper as every other icon (shapes and attributes only; no markup is parsed).
import type { Icon } from "./icons.js";

/** The big spark: four rays, the long ones up and down, each side a soft inward curve. */
export const AGENT_SPARK_D = "M12 2.5c.5 4.6 1.6 6.6 7.5 8.6-5.9 2-7 4-7.5 9.4-.5-5.4-1.6-7.4-7.5-9.4 5.9-2 7-4 7.5-8.6Z";
/** The small spark beside it. */
export const AGENT_SPARK_SMALL_D = "M19.5 2.5c.2 1.3.6 1.8 2 2.2-1.4.4-1.8.9-2 2.3-.2-1.4-.6-1.9-2-2.3 1.4-.4 1.8-.9 2-2.2Z";

export const AGENT_ICON: Icon = [["path", { d: AGENT_SPARK_D }], ["path", { d: AGENT_SPARK_SMALL_D }]];
