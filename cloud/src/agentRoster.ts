// Every agent Purser has, for the console's Agents page (22 Nov, the owner: "I don't see the negotiation agents and other
// features we have"). One entry per agent in the code, each with the model its code sets, the limit its code holds it to,
// the switch that turns it on in the runner (null: always on) and the files it lives in. The company's own records (GET
// /v1/agents, cloud/src/consoleData.ts) add what it did: its card, what it spent, its status and its newest decisions; an
// agent the records do not name is shown as code only, never with figures. test/cloud-agent-roster.test.ts holds each
// model to its code's constant and each path to a file in this repository.

export interface RosterAgent {
  /** The id the company's records use (actor in the audit chain), or the roster's own for a desk that runs as code. */
  id: string;
  name: string;
  /** The team on the page: who it works for. */
  team: "sourcing" | "payables" | "treasury" | "customers" | "books";
  role: string;
  job: string;
  /** The Claude model its code sets; null when code alone decides. */
  model: string | null;
  /** What the model does and what code keeps for itself. */
  model_note: string;
  /** The limit as its code holds it. */
  limit: string;
  /** The runner's switch that turns it on; null when it always runs. */
  switch: string | null;
  /** The files it lives in, from the repository's root. */
  code: string[];
  /** A page where it can be seen at work, on this site. */
  see?: { href: string; label: string };
}

export const REPO_BLOB = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/";

export const ROSTER: readonly RosterAgent[] = [
  {
    id: "sourcing", name: "Sourcing agent", team: "sourcing", role: "Sourcing and negotiation",
    job: "Buys live stock checks from Stockline per query over x402, picks the rail for each purchase and meets a supplier's price rise. It also negotiates early-payment discounts with a supplier's agent.",
    model: "claude-haiku-5-5", model_note: "Haiku proposes; code checks every term, rail and amount before anything is paid",
    limit: "Its mandate on Alta caps each purchase and its budget; its Airwallex card carries the CFO's limits",
    switch: null, code: ["src/agents/sourcing.ts", "src/agents/sourcingAgent.ts", "src/agents/railChoice.ts", "src/negotiate/negotiate.ts", "src/negotiate/rails.ts"],
    see: { href: "/try/negotiate", label: "Watch a negotiation" },
  },
  {
    id: "checker", name: "Checker agent", team: "payables", role: "Payables: the check",
    job: "Decides what happens to each supplier invoice: pay, ask the CFO, hold or reject. Code's own checks can only make that stricter.",
    model: "claude-haiku-5-5", model_note: "Haiku decides with its tools; a finding of code's checks holds the invoice whatever it says",
    limit: "Pays nothing; above the CFO's limits an invoice waits for Face ID",
    switch: "KIT11_AP_AGENTS", code: ["src/ap/checkerAgent.ts", "src/ap/checkerCore.ts"],
  },
  {
    id: "payer", name: "Payer agent", team: "payables", role: "Payables: the payment plan",
    job: "Proposes how and when a checked invoice is paid: the rail, the day and the currency it is paid from.",
    model: "claude-haiku-5-5", model_note: "Haiku proposes on the engine's own plan; code holds what breaks a treasury floor",
    limit: "Never pays alone: the CFO signs the exact terms with Face ID",
    switch: "KIT11_AP_AGENTS", code: ["src/ap/payerAgent.ts", "src/ap/payerCore.ts"],
  },
  {
    id: "treasury", name: "Treasury agent", team: "treasury", role: "Treasury",
    job: "Watches spending, rebalances the agents' mandates after a price rise, sweeps final earnings to Airwallex and pays the EUR licence fee, advising when to pay.",
    model: "claude-opus-5-5", model_note: "Opus designs the plan and the timing; code checks it and its fixed plan takes over on a refusal",
    limit: "Nothing changes on chain or at Airwallex until the CFO approves with Face ID",
    switch: null, code: ["src/agents/treasury.ts", "src/agents/treasuryAgent.ts", "src/agents/timingAgent.ts", "src/agents/sweep.ts"],
  },
  {
    id: "support", name: "Support agent", team: "customers", role: "Customer disputes",
    job: "Settles a customer's dispute: checks each order on chain and each delivered stock check against the supplier's correction, refunds the wrong ones and sends the rest to the CFO with its advice.",
    model: "claude-sonnet-5-5", model_note: "Sonnet reads and advises; code gates every refund and pays only to the customer's own account",
    limit: "Refunds within the CFO's automatic limits; above them the refund waits for Face ID",
    switch: null, code: ["src/agents/supportAgent.ts", "src/agents/disputes.ts", "src/agents/disputeDecision.ts"],
  },
  {
    id: "dispute_desk", name: "Dispute desk", team: "customers", role: "Seller's dispute desk",
    job: "When a customer questions an agent's purchase, decides from what Northwind can prove: the signed order, the payment checked on chain against the mandate, the settlement and the data delivered.",
    model: "claude-opus-5-5", model_note: "Code decides; Opus explains the decision from the evidence",
    limit: "A refund above the CFO's limits waits for Face ID like any other",
    switch: null, code: ["src/seller/desk.ts", "src/seller/disputeDesk.ts", "src/seller/evidence.ts", "examples/metal-dispute-desk/src/index.ts"],
  },
  {
    id: "x402_desk", name: "Data desk over x402", team: "customers", role: "Data seller and buyer",
    job: "Sells one live stock check per x402 payment to other companies' agents, each with a signed order, and buys the same check upstream from Stockline through the Sourcing agent's mandate. A refused upstream purchase means the customer is not charged.",
    model: null, model_note: "Code only: no model decides a sale",
    limit: "A sale counts only when the payment settles; the upstream purchase stays within the Sourcing mandate",
    switch: null, code: ["src/servers/seller.ts", "src/servers/supplier.ts", "src/data/stock.ts"],
  },
  {
    id: "controller", name: "Controller agent", team: "books", role: "Month-end review",
    job: "Reviews the month's supplier invoices in the stored ledger and proposes reversals or VAT adjustments, each computed by code.",
    model: "claude-sonnet-5-5", model_note: "Sonnet proposes with read-only tools; only a person's approval posts anything",
    limit: "USD 0.40 and three minutes a run; posts nothing on its own",
    switch: "KIT11_CONTROLLER_AGENT", code: ["src/agents/controllerAgent.ts", "src/agents/controllerCore.ts"],
  },
  {
    id: "books", name: "Books agent", team: "books", role: "Ask the books",
    job: "Answers the CFO's questions about the books in words, with figures code checks against the ledger lines it cites.",
    model: "claude-sonnet-5-5", model_note: "Sonnet searches with read-only tools; code checks every figure it cites",
    limit: "USD 0.25 and two minutes a question; posts, pays and proposes nothing",
    switch: "KIT11_BOOKS_AGENT", code: ["src/agents/booksAgent.ts", "src/agents/booksCore.ts"],
  },
];

/**
 * Those that work on the invoices and hold no card (31 Dec 2026; the Caseworker since 1 Jan 2027): they read one, book it or work out
 * why it waits, so there is nothing for them to spend and no card to design. Their work is in the log under other names (cloud/src/consoleData.ts workerOf). The models are the
 * cloud's own (cloud/src/engine/claudeAccess.ts READER_MODELS, src/ap/coderCore.ts CODER_MODEL).
 */
export const PAPER_ROSTER: readonly RosterAgent[] = [
  {
    id: "reader", name: "Reader", team: "payables", role: "Payables: the reading",
    job: "Reads every invoice that comes in.",
    model: "claude-haiku-5-5", model_note: "Haiku reads; code holds every reading against the document, and one that does not match is read again by a stronger model",
    limit: "Reads only: it decides nothing and pays nothing",
    switch: null, code: ["src/ap/read.ts", "src/ap/scan.ts", "src/claude/reader.ts"],
  },
  {
    id: "second_reader", name: "Second reader", team: "payables", role: "Payables: a scan, read again",
    job: "Reads a scan once more, with another model.",
    model: "claude-sonnet-5-5", model_note: "Sonnet reads the same page without seeing the first reading; code compares the two",
    limit: "A difference is never settled by a model: a person looks at the page",
    switch: null, code: ["src/ap/secondReader.ts"],
  },
  {
    id: "coder", name: "Coder", team: "payables", role: "Payables: the booking",
    job: "Chooses the ledger account and the VAT, and remembers how you booked it.",
    model: "claude-haiku-5-5", model_note: "Haiku chooses; code refuses an account or a VAT code that does not fit the invoice",
    limit: "Books nothing that does not add up to the invoice, to the cent",
    switch: "KIT11_AP_AGENTS", code: ["src/ap/coderAgent.ts", "src/ap/coderCore.ts"],
  },
  {
    id: "caseworker", name: "Caseworker", team: "payables", role: "Payables: an invoice that waits",
    job: "Works out why an invoice waits and what to do next. Purser's own rules go first; AI only where they cannot tell.",
    model: "claude-haiku-5-5", model_note: "Haiku names one order or invoice from a list; code looks it up again and writes every word and amount itself",
    limit: "Proposes one step and does none of it: a person presses",
    switch: null, code: ["src/engine/casework.ts", "src/ap/caseCore.ts", "src/ap/caseWords.ts"],
  },
];
