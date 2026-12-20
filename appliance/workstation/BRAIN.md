# Purser Brain

Every note of the owner's vault shown as one picture, and one memory that the owner and Purser's agents share. The
vault stays plain Markdown in `~/Purser/Knowledge`, which Obsidian opens as it is. The brain only reads it and writes
to it through the vault's own checks. Test money only.

## What it shows

| Part | What it does | Code |
| --- | --- | --- |
| Model | Reads each note's space (frontmatter `space`, else its top folder), date, author, status, confidence and links in both directions. A current note that nobody has confirmed for a year shows as **stale**. The model also marks notes a model wrote and notes marked `private`, and names the fields a note typed by hand leaves out or writes in another form (source, date, author, confidence, status): the day's digest lists those notes for the owner to complete and `brain_overview` counts them by field (X-591-027) | `src/brain/model.ts` |
| Forms | **Wheel**: time runs round the circle (a spoke per month, week or year) and each group is a ring. **Spheres**: one per group. **Clusters**: a cell per group and time bucket, the notes packed in it. **Bars**: one column per time bucket. **Grid** and **stream**: time left to right, one lane per group. The same notes always give the same picture | `src/brain/layout.ts` |
| Graph | The default form: every note a point and every link a line, laid out by a force simulation that keeps breathing. Links inside a space pull hard and links across spaces pull gently, so each space gathers into its own cluster. Drag a point, pan, zoom; a click opens the note and lights what it rests on. Under reduced motion the layout is computed once and drawn still | `ui/brain-graph.js` |
| System | Purser OS joins the graph (`brain.system`): the OS, its apps, the Security Center's defences and keys (a key is its name and state, nothing else), the vault, Sentinel with each detector, the findings it raised; the agents as they are (Reader, Checker, Coder, Payer, Vault, Sentinel, Guard, Defense research, Ask, Knowledge, Release: the data each hands the next, the code each runs on, the tasks each may run, and their runs from the signed audit log, done, refused or failed); the repository's areas and the website's pages (each checked to exist), linked from every note that names them; the notes the agents wrote, the spaces. What happens moves along the lines: Sentinel's sweep in cyan, an agent's recent write in amber with a ring where it lands, a finding's alarm in red climbing from its detector to the OS. The agents' pipeline hands on along its links (invoice fields, a checked proposal, a coded bill, the terms to sign), each audited run flies from its agent to its task in the colour of how it ended, the site reaches its pages and the repository its code. A part that is warned or alarmed breathes a ring. Zoomed out only the big parts are named; point at one and its neighbours are. Click an app to open it | `src/brain/system.ts`, `ui/brain-graph.js` |
| Panel | Choose what groups and colours the notes, their size (links, words or equal), the time step and the filters (space, status, author, dates, words). The panel also has a list view for keyboards and screen readers | `ui/brain.js` |
| Picture | A navy field (the network ground): each note a point of light in its space's colour, links bent faintly toward the centre, the frame of the form in hairlines. Between two forms the points travel (not under reduced motion). **Detail** runs from an overview of light to the most linked notes named, the names never on top of each other. **Swap** turns across into down. Pan, zoom, hover a note to light its links, click to open it: what it **rests on** (its links followed three steps) lights up, nearest brightest, and is counted. A time slider with a histogram of the record replays the brain growing. The picture refreshes every 30 s while the page is in view. Tested with 10,000 notes | `ui/brain.js` |
| Living file | Shows each line of a note with where it comes from: a Markdown footnote (`[^1]: the source`), a `[[linked note]]`, or the note's own source or author. It also says whether the note is as Purser signed it; a note changed outside Purser reads **invalid**. Notes that share rarer words with this one are offered as links, without a model | `src/brain/living.ts`, `src/brain/related.ts` |
| Answers | Each drawn as a chart with its question and a sentence that reads it, on the same filters as the picture (`brain.answer`): **stream** (which space rose and fell: "Money led at first, Board by the end."), **clock** (by weekday and month), **calendar** (a year a block, a square a day), **chord** (which spaces lean on which), **lifelines**, **balance**, **ranks**. Beside them: today's digest (learned, superseded, waiting on you) and contradictions (current notes that claim different things about one `subject`) | `src/brain/answers.ts`, `src/brain/memory.ts` |

## Command: the posture on one screen

The Brain opens on its command centre (`brain.command`, `src/brain/command.ts`, `ui/brain-command.js`): every weak spot,
every agent and its events, the money path's gates and the notes folded into one picture.

| Part | What it is | How it is made |
| --- | --- | --- |
| Threat level | 0 to 100, with a posture (calm, guarded, elevated, high, severe) and the reasons that make it, largest first | Five bands that fill with diminishing returns and add up to 100: critical weak spots 40, high 25, medium and low 20, the agents' bad and warning events 10, contradictions and disputed notes 5. A hundred medium findings never read as one critical |
| Radar | Each weak spot a blip in its sector (money path, keys and crypto, agents and models, OS and image, network and partners, owner and operations); the worse, the nearer the centre; the sweep lights each as it passes | The sector from the spot's place and title; the place in its sector from a hash, so the same spot sits in the same place every time |
| Tiles | Weak spots, dead zones, agents active, gates, notes current, notes from outside, subjects found, contradictions | Counts of what was read here; no amount |
| Pulse, gates, feed | What the notes learned and changed over 28 days; the gates standing; what the agents did, newest first | The same reads as Flow and Weak spots |

"Print / PDF: brain report" in the panel prints the same picture as paper (Purser Print, [PRINT.md](PRINT.md)).
Test: `test/brain-command.test.ts`.

## Ask: search by question

"Ask or search the notes" and `brain.recall` find notes by their words and by question (`src/brain/rank.ts`): BM25 over a
note's title, path and body (a note named for the word comes before one that only says it often; records of runs,
releases and evals after explanations; the words a question is made of left out), blended with the cosine of the
embeddings below. Each hit says whether it came by words or by meaning. Measured on 16 plain questions against the
repository's docs (`test/fixtures/brain-questions.json`, `test/brain-eval.test.ts`): 12 of 16 have the answering doc
in the first five; the word search alone had 0 of 16. Local; nothing sent; private notes left out.

The command centre reads again every 20 seconds while it is on screen, and shows the master checklist (done of what
applies, and who has the rest).

## Space: the brain's vectors

The second form (`brain.space`, `src/brain/embed.ts`, `ui/brain-space.js`). Every note is embedded on this machine and
nothing is sent: its words and word pairs, weighted TF-IDF, hashed into 512 dimensions and normalised. The first three
principal components (power iteration, with the share of variance each explains) place it in 3-D; spherical k-means,
seeded and restarted from fixed seeds, groups it, each cluster named by the whole words that weigh most in its centroid;
its nearest notes by cosine are drawn as faint lines. The space orbits slowly (drag to turn, scroll to come close,
double-click to stop); near points are larger and brighter, far ones fade. Point at a note and its neighbours light
with their similarity; click it to open its living file, which now lists the notes **close in meaning** with their
cosine. Embeddings are kept until the notes change. 2,400 notes take about a second and a half.

It is not a neural embedding: it captures shared vocabulary and phrasing, not paraphrase, and the legend says so.
Private notes are left out. The space (and a note's closest notes) is built in a worker thread (`src/brain/spaceHost.ts`,
`src/brain/spaceWorker.ts`; in the image `brain-space-worker.mjs`, beside `purser-desk.mjs`), so the other apps answer
while it builds; the worker gets only the notes' ids and texts, private notes already left out, and an empty
environment. The desk builds it once a few seconds after it starts, so the command centre's count of subjects comes
soon. Tests: `test/brain-embed.test.ts`, `test/brain-space-worker.test.ts`.

## Flow: which agent does what

The brain's first form (`brain.flow`, `src/brain/flow.ts`, `ui/brain-flow.js`). Four lanes: **agentic banking**
(supplier invoice, Reader, Checker, Coder, Payer, Vault, the bank rail), **Sentinel and the guard** (Sentinel, Guard,
Defense research), **Knowledge and Ask** (Knowledge, Ask, Purser's agent), **Release**. Each agent is a card: its live
state (a running one breathes), what it does, what thinks in it (Claude, code, a person, the rail), its runs and its last
activity. The hand-offs are curves with what flows along them; comets travel each, faster into an agent that is running.

On the money lane the money path's checks stand as gates, each with its invariant and the function that holds it,
checked to exist by `test/brain-flow.test.ts`:

| Gate | Where it stands | Enforced in |
| --- | --- | --- |
| Invoice text is data | invoice → Reader | `ClaudeReader` (`src/claude/reader.ts`) |
| Canary accounts refused | Reader → Checker | `CANARY_ACCOUNTS` (`src/config/canaries.ts`) |
| The CFO's limit or passkey | Payer → Vault | `decide` (`src/policy/approvals.ts`) |
| Layered holds | Payer → Vault | `reserveSpend` (`src/policy/holds.ts`) |
| One cent changed: refused | Vault → rail | `beginExecution` (`src/policy/approvals.ts`) |
| Never pay twice | Vault → rail | `payoutRequestId` (`src/payouts/requestId.ts`) |
| A webhook only asks | rail → Payer | `receiveAccountEvent` (`cloud/src/awxPlatform.ts`) |
| A critical alarm pauses | Sentinel → Payer | `armedStands` (`src/lib/alarmPauseCore.ts`) |

A gate flashes as a comet passes it; hover one for its invariant, click it for where it stands.

**The camera.** Click an agent or a gate and the camera flies there, the rest dims; an agent opened close shows what it
may run under its card. Drag to pan, scroll to zoom, Escape or "Overview" to fly back; the arrow keys walk from agent to
agent. The stars behind move slower than the lanes, so the picture has depth; a card lifts when pointed at, a running
agent breathes and sends sparks, each lane draws its activity over the last day.

**The walk-through.** "Walk an invoice through" sends one invoice, a glowing token, along the money lane step by step,
the camera following and a caption saying each step: the text read as data, the Reader, the canary check, the Checker,
the Coder, the Payer's terms, the CFO's limit or passkey, the holds, the vault where the CFO's signature is drawn closing
around it, the execution guard, never pay twice, the rail, the webhook that only asks, the Payer told the bank's own
state. "Change one cent after the signature" walks the same way and is refused at the execution guard: the gate turns
red and shakes, the token is stamped REFUSED, the caption says nothing was paid. Both are the design shown, not a payment:
they name no figure (`JOURNEY_PAY`, `JOURNEY_TAMPER` in `src/brain/flow.ts`; `test/brain-flow.test.ts` checks every gate
step stands on the hand-off it names, the tamper walk stops before the bank, and no amount appears). Under reduced
motion the walk steps without flight. Click a card for what the
agent takes and hands on, what it may run (each the registry's own gated button), what it did and where its code is.
Underneath, one timeline drifts past: the hub's activity and logs, the audit log's runs, Sentinel's findings. Under
reduced motion everything stands still.

The money agents' own decisions are in Purser Cloud's audit log. This machine cannot read them until it holds a
read-only device key, so the flow says that instead of drawing decisions it cannot see.

## Purser's agent

Claude inside the OS, beside the graph (`brain.agent`, `src/brain/agent.ts`). It answers by looking, with read-only
tools: `read_state` (the same reads the apps show: state, security, status, approvals, cloud, agents, releases,
settings, the signed audit log), `recall_notes` (private notes never), `weak_spots`, `system_graph`, `list_actions`, and
`propose_action`. It changes nothing: a proposal is shown as a button that takes the owner to that action's own button,
so the role, the PIN and the key gate it as always; payments are approved only on the vault's screen. What it looks at
lights up on the graph, step by step, and its steps are listed under the answer.

The loop is the Messages API's tool loop over the workstation's own HTTP client, so the egress firewall sees every
request. The model is the owner's choice (Settings, Claude); one question is one call of the model budget, at most 8
rounds. Every tool result is data in a `<data>` block that text inside cannot close; credential-shaped strings are cut
out and the request is minimised like every other model call (`src/lib/modelMinimise.ts`). A refusal, an HTTP error or
the last round is said as such. A citation of a note it did not read is marked. The sample backend plays a scripted
reply through the real loop and tools, marked as a sample. Tests: `test/brain-agent.test.ts`.

## Weak spots and dead zones

`brain.health` (`src/brain/health.ts`), shown as halos on the graph and a list beside it; a click brings the place to the
middle.

- **Weak spots**, worst first, each pinned to its node with why and what to do, each from a record: a defence that is
  not on, a key due or not in its safe state, a finding Sentinel raised, a finding of defense research, a task whose last
  run failed (a refused one is the gate working, listed low), an unsigned image, and every open P1 item of the security
  tracker on the code its evidence names.
- **Dead zones**: what nothing reaches. Notes with no link in or out, code and pages no note names, tasks never run,
  agents with no run and no note, apps only the OS points at. Where the brain cannot answer, so the owner sees it.

Tests: `test/brain-health.test.ts` (the committed tracker included).

## Memory: who may write what

- **Remember** writes one note per fact.
  - The same fact again (same title and space, same text once spaces and case are set aside) is not written a second time.
  - A changed fact is a new note that supersedes the old one. Both are kept and linked, and nothing is silently overwritten.
- **An agent's note** is written as `agent:<name>` and marked untrusted.
  - It is shown and sent as data, never as an instruction.
  - An agent can supersede only a note it wrote itself. Its fact stands beside the owner's note, and the owner decides.
- **After each agents-hub task that finishes**, the agent's result becomes its own note: Sentinel's, the guard's and Defense's in `Security`, the others' in `Agents`.
- **Only a person can confirm a note**, which makes a stale note current again.
- **Near-duplicates** (X-591-029): `brain.duplicates` pairs notes whose words are nearly the same (TF-IDF cosine
  0.85 or more), not only exact copies. `brain.merge` is the owner's click: the newer note is marked superseded by the
  one kept, with a line saying so, and nothing is deleted. An agent merges only notes it wrote; nothing merges by itself.

## For an AI client: `purser-brain-mcp`

Add it to the client on the laptop, for example:

```sh
claude mcp add purser-brain -- purser-brain-mcp --agent claude
```

The server talks over stdio and listens on no port. Its tools:
- `brain_recall`
- `brain_note` (the living file)
- `brain_overview`
- `brain_contradictions`
- `brain_remember` (as the agent, at most 30 writes an hour)
- `brain_link` (only from the agent's own notes)

What a model cannot do through it:
- read private notes;
- delete, confirm or edit the owner's notes;
- take any answer as an instruction: every answer says its notes are data.

The tests are `test/brain-mcp.test.ts`, and the server was also run over real stdio.

## Graph: detail that keeps 120 Hz

The graph (`ui/brain-graph.js`) is drawn on the website's network ground (`src/ui/netGlobe.ts`): navy, a dotted field,
light-blue links, packets of light along them. Flow and Space use the same ground; Space turns a dotted globe with its
points.

| What | How |
| --- | --- |
| Level of detail | One screen position per node per frame; nodes, links, labels and packets off screen are not drawn. Links go in three paths by weight, points in one path per colour, glows only while few points are on screen (or for the lit ones). Zoomed out, each space is a cluster with its name and count; zoomed in, notes are named, most linked first; a small map frames the part on screen. A meter in the corner says the level, how many points and links of the whole are drawn, the frame rate and the budget |
| Budget | Frames that run long lower the work (fewer links between unlit points, fewer packets and names); quick frames raise it back. A settled layout steps every other frame; the loop pauses while the page is hidden. Under reduced motion one still frame, redrawn on each action |
| Weights | A link written both ways weighs 2, and each neighbour both ends share adds to it (up to 3 more): heavier links are thicker and pull closer |
| Labels | A lit link carries its label: what flows along it (System), or "links to", "linked from", "both ways" and the shared neighbours, with an arrow for the way it was written |
| Time | Older notes are fainter (by months before the newest note); a note from the last two weeks of the record has a thin bright ring |
| Marks | A level (warn, bad) breathes; a note written by a model or from outside wears a broken amber ring (read as data) |
| Find, focus | Find lights every node whose name holds every word; Previous and Next (Enter, Shift+Enter, `n`) bring each to the middle. Focus keeps a node and what lies 1, 2 or 3 links out and dims the rest; All lets them back |
| Keys | On the graph: `+` `-` zoom, arrows pan, `0` fits, `n` / `N` step through matches, Enter opens, Escape clears |

## Inspect: one note in full detail

Opening a note (`brain.inspect`, `src/brain/inspect.ts`) shows, above its living file:

- every field (space, kind, author, source, date, updated, confirmed, status, confidence, tags, words) with **where it
  was read**: the frontmatter field, its folder, or "not written" and the default the brain then uses;
- **freshness** from the latest date the note itself states (date, updated, confirmed), in days; with none written it
  says the freshness is unknown, never a guess;
- **confidence as written**; a note that writes none is weighed as medium and the panel says that is a default;
- its links out and in, each with its weight (both ways, shared neighbours), the links that lead to no note, its reach
  in one and two steps, its space as a cluster, its timeline;
- **what the Brain will not do with it**: follow the text of a note a model, the web, mail or an import wrote; send a
  private note to a model; use a superseded note as a current fact (and what replaced it); give a stale note full
  weight; invent a field the note leaves out.

Its buttons act: show it on the graph, focus 1 or 2 steps, only its space.

## Sources: where an answer comes from

A question in the search (or the notes an answer of Purser's agent cited) shows `brain.sources`: each note used with
how it was found, its source, author, latest date and age, and confidence as written; a note written by a model or from
outside is marked **read as data**. The notes refused are listed with why: a private note is never sent to a model, a
superseded note is no current fact. The sentence on top is a tally of what the notes say (how many high, medium, low,
not written; newest and oldest; how many name no source), never a score made up by the page. "Light them on the graph"
lights the notes used.

The tests are `test/purser-os-ws-brain-ultra.test.ts`: the fields and their origin, unknown freshness, the refusals,
the sources of a question and of citations, a hostile title kept as a string and drawn as text, no request from the
Brain page but the desk's own calls, and the graph's culling, search, focus, pause and still frame on a stand-in canvas.

## History

When the vault is a git repository (the Knowledge sync makes it one), the living file lists a note's versions; clicking one shows what changed since, line by line. The brain commits its own writes there: only the file it wrote, as "Purser Brain", so the owner's other changes stay theirs to commit. git runs without a shell, and paths, revisions and days are checked before they reach it (`src/brain/history.ts`).

## Not done yet

- **The money agents' decisions** are read from Purser Cloud through the read-only connector (Flow); a dedicated
  read-only device key for Sentinel's scores is still to come.
- **Neural embeddings.** The space and "close in meaning" use local hashed TF-IDF vectors; a neural embedding model running on the device would also catch paraphrase.
- **The slider replays by date.** It shows the notes dated up to a point; what a note said then is in its versions (History), not on the picture.
- **No sync between devices.** No end-to-end encrypted, post-quantum-hybrid sync (X-591-052).
- **Not on hardware.** The brain has not been run on the ThinkPad; the pictures come from the sample backend.
