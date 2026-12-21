// What Purser writes about, week by week (21 Dec 2026): each theme is a question a finance lead asks, the lines of the
// list that answer it (./claims.ts, each with its record) and the headings an outline takes when no agent wrote them.
export interface Theme { id: string; question: string; claims: readonly [string, string]; headings: readonly string[]; answer: string }

export const THEMES: readonly Theme[] = [
  { id: "who-signs", question: "Who signs when an AI agent wants to pay a supplier?", claims: ["cfo-signs", "one-cent"], answer: "Can an AI agent pay an invoice without the CFO?",
    headings: ["Who holds the authority to pay today?", "What may an agent do on its own?", "What does a signature over the exact terms cover?"] },
  { id: "after-approval", question: "What happens when an invoice changes after you approved it?", claims: ["one-cent", "duplicates"], answer: "What happens if a payment changes after approval?",
    headings: ["Where do approvals and payments drift apart?", "What should be checked right before the money goes?", "How do you prove it afterwards?"] },
  { id: "changed-account", question: "Who checks a supplier's new bank account before you pay it?", claims: ["duplicates", "agents-propose"], answer: "How do you verify a supplier's changed bank account?",
    headings: ["How does a changed account usually arrive?", "Who confirms it, and through which channel?", "What should software refuse to decide?"] },
  { id: "test-first", question: "How do you test an AI agent before it comes near your payables?", claims: ["pilot", "attacks"], answer: "How do you pilot AI in accounts payable safely?",
    headings: ["What do you want to see before you trust it?", "Which invoices make a fair test?", "What should the report tell you?"] },
  { id: "agent-or-person", question: "Which part of accounts payable do you still want a person to do?", claims: ["agents-propose", "cfo-signs"], answer: "What stays human in accounts payable with AI agents?",
    headings: ["Which steps are reading and typing?", "Which steps are judgement?", "Where do you draw the limit?"] },
];
