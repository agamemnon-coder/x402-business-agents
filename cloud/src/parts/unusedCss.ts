// Classes the stylesheet still has rules for and nothing in the portal carries any more: their rules are left out of what
// is served (./css.ts). A name is here only when no script or markup says it, in full or as a beginning it could be put
// together from, and no element had it on any screen of the walk (test/browser/portal-parts.check.ts holds every screen to
// this list). A branch that uses one again need not touch this file: a class the script names is never left out.
export const UNUSED_CLASSES: ReadonlySet<string> = new Set([
  "ah", "alt-row", "awbadges", "awx-app", "awx-card", "awx-row", "batchbar", "bcwrap", "books2", "cx-acts", "cx-card",
  "cx-grid", "cx-here", "cx-jump", "cx-links", "cx-more", "cx-n", "cx-nm", "cx-pointer", "cx-setup-h", "cx-stat",
  "cx-sum", "cx-top", "cx-what", "dk-stat", "dk-tick", "en-mk", "fb-eye", "foot-awx", "g-accounting",
  "g-api", "g-no_code", "g-rails", "grid2", "hide-s", "isbar", "kicker", "ml-agec", "ml-exp", "ml-grid", "ml-sec",
  "ml-sh", "ml-thr", "mp-row", "notecard", "ov-head", "ov-si", "ovtop", "pay-acts", "pp-checks", "pp-claude",
  "pp-drip", "pp-grid", "pp-key", "pp-saved", "pp-set", "pp-where", "r-awx", "r-metal", "rec-fp", "rec-tx",
  "rejectbox", "res-block", "res-not_checked", "res-passed", "res-review", "res-wait", "res-warn", "rg-fold",
  "rg-head", "scrim", "sec-h", "section-h", "spacer", "tc-go", "tm-chip", "trow", "tsteps3", "updrop", "vhead",
  "viclist", "wd-said", "who-am-i", "wpass",
]);
