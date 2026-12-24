// Classes the stylesheet still has rules for and nothing in the portal carries any more: their rules are left out of what
// is served (./css.ts). A name is here only when no script or markup says it, in full or as a beginning it could be put
// together from, and no element had it on any screen of the walk (test/browser/portal-parts.check.ts holds every screen to
// this list). A branch that uses one again need not touch this file: a class the script names is never left out.
export const UNUSED_CLASSES: ReadonlySet<string> = new Set([
  "alt-row", "awbadges", "awx-app", "awx-card", "awx-row", "batchbar", "dk-face", "dk-item", "dk-stat", "dk-tick",
  "e-vio", "en-mk", "fb-eye", "foot-awx", "g-accounting", "g-api", "g-no_code", "g-rails", "grid2", "isbar",
  "kicker", "mp-row", "notecard", "ny-go", "ny-ic", "ov-head", "ov-si", "ovtop", "pay-acts", "pp-key", "pp-set",
  "rec-tx", "rejectbox", "res-block", "res-not_checked", "res-passed", "res-review", "res-wait", "res-warn",
  "scrim", "sec-h", "spacer", "tm-chip", "tsteps3", "updrop", "vhead", "viclist", "who-am-i", "wpass",
]);
