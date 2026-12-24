// What the portal may weigh, as it travels (gzip, level 9), in bytes. Held by test/portal-budget.test.ts, which says by
// how much a part is over; docs/portal-parts.md says what to do then. Measured 24 December 2026, with a tenth to spare.
export const PORTAL_BUDGET = {
  /** The page at /: its head, its first lines and the list of its files. */
  document: 23_500,
  /** The shell's script, the larger of the two languages: the frame, the sign-in, every signing and the stop. */
  shell: 212_000,
  /** The shell's stylesheet. */
  look: 36_500,
  /** The files one screen loads when it is opened, together (the larger language). A new screen has `screen`. */
  screen: 12_000,
  screens: {
    overviewView: 48_000, invoiceView: 40_000, agentsView: 32_500, settingsView: 29_000, booksView: 23_000, connectionsView: 21_500,
    pilotView: 21_000, securityView: 17_500, platformView: 17_500, invoicesView: 15_000,
  } as Readonly<Record<string, number>>,
  /** Requests for the portal's own files on a first visit, up to the first screen standing: the page, the look, the shell, its files. */
  requests: 7,
  /** Files any one screen may need, so that opening it is one round trip and few answers. */
  filesPerScreen: 4,
} as const;
