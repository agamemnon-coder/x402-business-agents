// What the log keeps of the press "This one replaces the old one" (cloud/src/consoleQuestion.ts): the person's own reason for refusing the old
// one, and nothing a supplier can write. Read by the Checker (../ap/checkerCore.ts) and by what is said of two invoices that may be one bill
// (cloud/src/sameBill.ts).
export const namedInstead = (why: unknown): string | null => (typeof why === "string" ? /^rejected on the payables page: replaced by (AP-\d{1,12})$/.exec(why)?.[1] ?? null : null);
