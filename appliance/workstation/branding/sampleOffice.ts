/**
 * The sample backend's office files: one document, one sheet and one deck, so the Office app shows each kind. Sample
 * data: the sheet counts things, it names no money figure.
 */
import type { OfficeFile } from "../src/office/store.js";

export function SAMPLE_OFFICE(now: Date): OfficeFile[] {
  const t = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
  return [
    { kind: "doc", id: "doc-sample01memo", title: "Pilot plan", updated: t(12), body: "# Pilot plan\n\nThree weeks with one company, test money only.\n\n## What we show\n\n- The Reader reads a real invoice into typed fields.\n- The CFO signs **the exact terms** with Face ID; one cent changed is refused.\n- Sentinel scores every layer and says where it is weak.\n\n## What we ask\n\n1. One finance person, two hours a week.\n2. Ten invoices of their choice.\n\n> Nothing moves money outside the sandbox.\n\n| Week | Goal |\n|---|---|\n| 1 | Read and check |\n| 2 | Approve and pay (sandbox) |\n| 3 | Review with the CFO |\n" },
    { kind: "sheet", id: "sheet-sample01plan", title: "Pilot tracker", updated: t(30), cells: { A1: "Step", B1: "Planned", C1: "Done", D1: "Left", A2: "Invoices read", B2: "10", C2: "7", D2: "=B2-C2", A3: "Proposals checked", B3: "10", C3: "6", D3: "=B3-C3", A4: "Approvals signed", B4: "4", C4: "2", D4: "=B4-C4", A6: "Total", B6: "=SUM(B2:B4)", C6: "=SUM(C2:C4)", D6: "=SUM(D2:D4)", A7: "Share done", C7: "=ROUND(C6/B6*100,1)&\"%\"" } },
    { kind: "slides", id: "slides-sample01deck", title: "Purser in five slides", updated: t(55), theme: "purser", slides: [
      { title: "Purser", body: "Agentic banking for a company's money out.\n\n- Claude agents read and propose\n- Code checks every proposal\n- The CFO signs the exact terms", notes: "Open with the problem: money out is where fraud lives.", layout: "title" },
      { title: "The money path", body: "1. Reader, Checker, Coder, Payer\n2. The CFO's limit or passkey\n||\n3. The execution guard re-checks the hash\n4. Never pay twice", notes: "", layout: "two" },
      { title: "One cent changed", body: "1¢\nAfter the signature, one cent changed is **refused** before the bank is called.", notes: "Show the walk-through in Brain, Flow.", layout: "number" },
      { title: "Sentinel", body: "- Scores every layer\n- Says where it is weak\n- A critical alarm pauses payments, the stop stays the CFO's", notes: "", layout: "bullets" },
      { title: "The pilot", body: "Three weeks, test money only. We ask for two hours a week.", notes: "", layout: "quote" },
    ] },
  ];
}
