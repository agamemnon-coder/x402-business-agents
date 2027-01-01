# See it, in two minutes

Three addresses, nothing to install, no account. Everything is test money, and every company in it is made up.

| | Where | What you see |
|---|---|---|
| **10 seconds** | The open company: `/v1/azure` on [the second Purser, on Microsoft Azure](azure.md) | *Built, not switched on yet (1 January 2027).* A company that does not exist and keeps its own books in public. Twelve made-up invoices a day, three of them forged. One ring for each, one column a day: thin rings were paid by a rule that its owner signed once, a seal means that a person signed that very payment, a broken red ring is a forged one that was stopped. **Solid red is one that got through.** Press a ring: the paper, who said what, its place in the books, its fingerprints |
| **1 minute** | [purseragent.com/try](https://purseragent.com/try) | You are the one who signs. An agent pays a small invoice by itself, within a limit. Above it your passkey signs the exact terms; change one cent after that, and nothing is paid |
| **30 seconds** | [purseragent.com/proof](https://purseragent.com/proof) | Every figure Purser claims, with the record it comes from |

**The open company is built and not switched on yet** (1 January 2027), so its address shows it only once it runs there; [its page](../infra/azure/services/openCompany.md) says how it is switched on, what it costs and what it cannot do. The picture is the page itself with a month that the real engine
made on a developer's machine, on a clock that was moved from one invoice to the next ([how](../test/support/openMonth.ts)):

<img src="assets/azure/open-company.webp" alt="The open company after 34 days, a month made on a moved clock: 408 invoices, 242 paid themselves; 166 needed a person. A person signed 39; of the forged ones 88 were stopped and 14 got through. At the right the newest invoice as white paper, stamped Forged, stopped; below, a wall of 408 rings, one column a day" width="100%">

## Two more minutes

- **Send a forged one yourself.** Lower on the page of the open company: pick what is wrong with it, and see it go through the same checks ([live](../infra/azure/services/live.md)).
- **What is not finished**, in the [README](../README.md#what-is-not-finished). **For judges**, on one page: [JUDGES.md](../JUDGES.md).
- **The code in five files:** [how it works](how-it-works.md#the-code-in-5-files).

## The live sites in pictures

Moved from the [README](../README.md) on 15 November, to keep it short.

<img src="assets/media/try-flow.gif" alt="The hands-on demo, end to end: a test company files a sample invoice, Claude reads it, Pay, the approval passkey (Chromium's virtual authenticator: a test passkey, no person or phone), paid on the simulated bank, booked and filed. Test money." width="100%">
*The hands-on demo, end to end: a test company files a sample invoice, Claude reads it, Pay, the approval passkey (Chromium's virtual authenticator: a test passkey, no person or phone), paid on the simulated bank, booked and filed. Test money.* ([MP4](assets/media/try-flow.mp4)) Recorded from the live sites by `npm run media:record` ([media.json](assets/media/media.json)); the charts are under [Proof in numbers](charts.md) and the diagrams under [How it works in 5 files](how-it-works.md).

<a href="https://purseragent.com/try"><img src="assets/readme/promo.webp" alt="Animated, from a live /try run of 16 Nov 2026 (test money): the agent pays EUR 120.00 alone, within its EUR 500.00 limit; EUR 1,850.00 needs the CFO's Face ID on sha256 c0c8a884…, then Airwallex's sandbox marks it PAID; changed by one cent to EUR 1,850.01, its hash 664215b0… does not match: refused, EUR 0.00 moved." width="100%"></a>

*The same payment story, animated from a live /try run of 16 Nov 2026 (test money); it opened the README's "At a glance" until 19 Nov 2026, when the demo's thumbnail took its place at the top.*

<table><tr><td width="33%"><a href="assets/media/cloud-dashboard.mp4"><img src="assets/media/cloud-dashboard-poster.png" alt="Purser Cloud as a guest (a still; the clip is the MP4)"></a><br>▶ <a href="assets/media/cloud-dashboard.mp4">MP4, 13 s</a></td><td width="33%"><a href="assets/media/books.mp4"><img src="assets/media/books-poster.png" alt="/books (a still; the clip is the MP4)"></a><br>▶ <a href="assets/media/books.mp4">MP4, 14 s</a></td><td width="33%"><img src="assets/media/proof.gif" alt="/proof"></td></tr><tr><td>Purser Cloud as a guest: the demo company's dashboard (made-up data from a simulated month, test money), then its books.</td><td>kit11 /books: a test company's month, read and booked by Claude live; balance sheet, charts and the invoices sorted by Claude. Test money.</td><td>kit11 /proof: every claim with its run record.</td></tr></table>

<table>
<tr><td width="50%" align="center"><a href="https://purseragent.com/airwallex"><img src="assets/readme/airwallex.webp" alt="/airwallex, its first screen"></a><br><b>/airwallex</b></td><td width="50%" align="center"><a href="https://purseragent.com/metal"><img src="assets/readme/metal.webp" alt="/metal, its first screen"></a><br><b>/metal</b></td></tr>
<tr><td width="50%" align="center"><a href="https://purseragent.com/visa"><img src="assets/readme/visa.webp" alt="/visa, its first screen"></a><br><b>/visa</b></td><td width="50%" align="center"><a href="https://purseragent.com/claude"><img src="assets/readme/claude.webp" alt="/claude, its first screen"></a><br><b>/claude</b></td></tr>
<tr><td width="50%" align="center"><a href="https://purseragent.com/books"><img src="assets/readme/books.webp" alt="/books, its first screen"></a><br><b>/books</b></td></tr>
</table>

The pages and the console as the live site showed them on 13 November (`npm run readme:shots -- --live`; without `--live` the same shots from a local build): Purser Cloud as a guest with its demo company, light theme. Test money throughout.
