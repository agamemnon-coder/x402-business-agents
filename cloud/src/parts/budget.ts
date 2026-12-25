// What the portal may weigh, as it travels (gzip, level 9), in bytes. Held by test/portal-budget.test.ts, which says by
// how much a part is over; docs/portal-parts.md says what to do then. Measured 24 December 2026, with a tenth to spare.
export const PORTAL_BUDGET = {
  /** The page at /: its head, its first lines and the list of its files. */
  document: 23_650, // 25 Dec 2026, was 23,500: Records loads late now, so its file is in that list; the first script lost 5,800 bytes
  /** The shell's script, the larger of the two languages: the frame, the sign-in, every signing and the stop. */
  shell: 212_000,
  /** The shell's stylesheet. */
  look: 36_500,
  /** The files one screen loads when it is opened, together (the larger language). A new screen has `screen`. */
  screen: 12_000,
  screens: {
    overviewView: 48_000, agentsView: 32_500, settingsView: 29_000, booksView: 23_000, connectionsView: 21_500,
    pilotView: 21_000, platformView: 17_500, invoicesView: 15_000,
    // 24 December 2026, the real size and 3 percent, each for something the page shows that it did not before:
    // the thread of an invoice with its drawing (PurserThread, 6 KB) and why it was paid; the thread also on Suppliers and a supplier.
    invoiceView: 54_000, suppliersView: 17_000, payeeView: 16_000,
    // The security events and the list of what was done about them.
    securityView: 19_300,
    // The film of the opening (its own file: it is not in the first script).
    openingView: 20_000,
  } as Readonly<Record<string, number>>,
  /** Requests for the portal's own files on a first visit, up to the first screen standing: the page, the look, the shell, its files. */
  requests: 7,
  /** Files any one screen may need, so that opening it is one round trip and few answers. */
  filesPerScreen: 4,
} as const;
