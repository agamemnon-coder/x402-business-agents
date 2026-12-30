# Approver continuity: when the approver's passkey breaks, or the approver is gone

Purser's CFO approves a payment by signing the SHA-256 of its exact terms with a passkey (WebAuthn). This page covers
what happens when that passkey or that person is no longer there, and how approval keeps working without getting
weaker. Test money only.

## The question

The owner asked:

> What if the approver's passkey breaks, the person dies or leaves the company, or Face ID or the camera won't work?
> There must be recovery, but recovery must not make approval weaker. Recovery codes? Those seem weaker.

**Short answer: no recovery codes. A second passkey per approver, a deputy approver, and recovery by two platform
admins that anyone in the company can stop for 72 hours.**

- **A second passkey per approver** takes the place of recovery codes. It can be a FIDO2 security key kept in the
  company safe, or a second device. It signs the same exact terms as the phone, cannot be phished (it is bound to
  Purser's address) and cannot be copied. In Purser Cloud a person can hold up to three approval keys, and each one is
  shown in Settings and in `GET /v1/engine` (`my_passkeys`).
- **A deputy approver**: a second person who may approve, with their own keys. Then one person leaving or being away
  stops nothing.
- **A continuity check** tells the owners when the company is not ready for a loss. It needs two people who can
  approve, two keys each, and no person whose only key is still cooling off. It warns. It never blocks an approval.
- **Nothing new approves at once.** A new, added or recovered key cools off 72 hours before it approves. During that
  time another owner, or an approver whose own key is past its cooling-off, can stop it (the veto), with a fresh
  passkey check. They can also stop a recovery that is still in progress. The key's own person can never veto it. Every
  owner and the company's webhook are told.
- **What a stopped key signed does not run.** When a person is erased, or a key is replaced or stopped, every payment
  that key approved and that has not been paid yet goes back for a new approval. This also applies to a first
  signature of two under four eyes, and to the first key of a high-risk payment (Face ID, say) that still waits for
  the person's second key (their security key): otherwise the security key alone would complete the pair with the
  stopped key's signature. Nothing is paid and nothing is deleted. And whatever goes back or not, a signature counts
  before a payment begins only while its key is active: the execution guard and the high-risk pair both refuse a
  revoked key's signature. A payment that has already begun (the money may be moving) is finished.
- **Where it is not finished:** if the last approver and the last owner are both gone, two platform admins could
  restore access for a successor, but only by a written procedure: there is no code for it, and there is one admin today, so it cannot be done yet. The runner keeps one
  passkey per name. See [What stays open](#what-stays-open).

## Every case

File references are to this commit. "Test" names the file and the test.

| # | Case | What happens | Code | Test |
|---|---|---|---|---|
| 1 | **Passkey lost or broken** (the person still has their other key, or a second device) | The person signs with their second approval key: the same exact terms, the same rules. Then they remove the lost key ("Remove (lost)"). They can only do that while they keep another key that is past its cooling-off, and they need a fresh passkey check. A new phone is added beside the kept key, or replaces the key under their name. The safe's key stays, vouches for the new one, and the new one cools off. Whatever the lost key signed that has not run goes back for a new approval, in the same transaction as the removal or the replacement. **That includes the first key of a high-risk payment:** if the phone gave the Face ID half of a payment that needs Face ID and the security key, the payment goes back (`NEEDS_REAPPROVAL`, audited with the reason) and the security key alone approves nothing. **Before 2 December** it did not: the phone's factor stayed counted, the security key completed the pair, the guard accepted the phone's stored signature, and the payment was paid. Since then, too, a factor or a signature whose key is no longer active never counts before the payment begins (`factorsOf`, `recordFactor`, and the execution guard), even if nothing sent the payment back. | `src/engine/host.ts` `passkeyStart` (add, line 888), `passkeyFinish` (replacement, line 914), `revokeKey` (own, line 1102), `voidSignedBy` (line 1068); `src/policy/secondKey.ts` `factorsOf` (line 199), `recordFactor` (line 210); `src/policy/signedApproval.ts` `verifiedSigners` (line 73); `cloud/src/engine/routes.ts` `POST /v1/engine/passkeys/{credential}/revoke` (line 321); console `cloud/src/continuityView.ts` | `test/engine-approver-continuity.test.ts` "is added beside the first", "a lost phone is replaced with the help of the key in the safe", "by its own person (a lost phone)", and under "the first key of a high-risk payment, once that key stops": "removed by its own person (a lost phone)…", "replaced (passkey/finish)…", "its person erased: the payment goes back", "with four eyes too…", "a factor whose key is no longer active does not count…"; under "the execution guard and a key that is no longer active": "refuses an approved payment whose passkey was revoked before it began", "refuses a high-risk payment whose first key (the passkey) or second (the security key) was revoked before it began", "a payment paid before its key was revoked still verifies"; `test/mutation-kills-approval.test.ts` "a factor counts only while its key is active…"; `test/cloud-engine-resume.test.ts` "EXECUTING when the approver's key is revoked (approver continuity)…"; `test/cloud-approver-continuity.test.ts` "a person drops their own lost key while keeping a trusted one", "the lost key had given the first key of a high-risk payment…" |
| 2 | **Passkey lost and no second key** (one approver, one key) | Another approver signs, and confirms the new key with their own. If a company's only CFO lost it, an owner deactivates and then reactivates them: the old key stops, the CFO is told, and the owner may confirm the new key, which cools off 72 hours (24 Dec 2026; before, the owner confirmed it at once, and could also do that when no phone was lost). If it was the only approver and the only owner, the owner recovery by two platform admins below, with its cooling-off; there is one admin today, so that recovery cannot be made yet. The continuity check warns about this beforehand (`one_key`, `one_approver`). | `cloud/src/continuity.ts` `continuityOf` (line 52); `GET /v1/engine` `continuity` (`cloud/src/engine/routes.ts` line 222) | `test/cloud-approver-continuity.test.ts` "warns about one approver with one key, in plain advice, and never blocks an approval" |
| 3 | **Phone lost or stolen** | The thief also needs Face ID or the device passcode (`userVerification: "required"` everywhere). The person removes the phone's key with their second key (case 1). Whatever it signed that has not run goes back. A synced passkey (iCloud Keychain, Google Password Manager) also lives on the person's other devices: a company that does not want that sets `approval.device_bound` (below). | as case 1; `src/policy/deviceBound.ts` | as case 1 |
| 4 | **Face ID or the camera does not work** | Face ID is not the only way. Every ceremony asks for user verification, not for biometrics, so the phone's own passcode works when Face ID fails. A security key over USB or NFC with its PIN works on any device and needs no camera. On the phone that holds the passkey, approving needs no QR code, so no camera. The QR code (hybrid) is only for a passkey that lives on another device than the browser. No page restricts the authenticator type for approval keys. | See [Face ID, the camera, and the approval pages](#face-id-the-camera-and-the-approval-pages) | `test/cloud-console.test.ts` "with user verification required" |
| 5 | **Person leaves** | An owner erases them (`POST /v1/users/{id}/erase`); they are told at the address on record, if there is one. Their sign-in passkeys, sessions and API keys go. Their approval keys are revoked. Every payment they approved that has not run (waiting in the cancel window, held, blocked or failed) is closed as `NEEDS_REAPPROVAL`, with the reason in the audit log. The same goes for every first signature they gave under four eyes, and every first key they gave of a high-risk payment that still waits for its second. The invoice can be filed again, and someone still at the company signs it. Every owner is told (`approval.voided`). When the person was the CFO, the erasure itself waits 72 hours (case 6). **Before this change**, in Purser Cloud the erased key's label became "[erased]", which broke its enrolment seal. The payment was then refused at execution as "not enrolled through the ceremony" (a reason that reads like tampering) and stayed stuck as APPROVED. Without a seal key it would have been paid. A replaced key's signature still verified, so a payment it approved was paid. | `src/engine/host.ts` `forgetPasskey` (line 1023), `voidSignedBy` (line 1068); `cloud/src/app.ts` erase route (line 1112, notice at 1126) | `test/cloud-approver-leaves.test.ts`; `test/engine-approver-continuity.test.ts` "its person erased: an approved payment waiting in the cancel window goes back", "its person erased: their first signature of a four-eyes payment no longer counts", "replaced: an approval the old key signed that still waits goes back too", "a person who is not erased keeps what they signed", "its person erased: the payment goes back" (a high-risk payment's first key) |
| 6 | **Person dies** | The same as case 5 for the company: an owner erases them. Their approvals that have not run go back. The deputy approver keeps approving. With no deputy, the remaining owners approve once the company has no CFO (the CFO erased; a deactivated CFO still counts, docs/security/roles.md). An approval key an owner enrols then cools off 72 hours (case 7). It is not so for a key an owner enrolled before the company ever had a CFO: that was the company's first key and never cooled off, and it stays active beside the CFO. Until 24 December 2026 the owners approved on it at once once the CFO was erased, so one owner could erase the CFO and approve any amount alone; until 26 December a second owner's confirmation still did it at once. Now the erasure of a CFO waits 72 hours, however many owners want it, unless another CFO signs already. The CFO is told at every address on record and stops it with their own passkey, on the page `/cfo-stop` also when they can no longer sign in. After the 72 hours the five-minute job erases them and the owners approve. When the person has died this costs the company 72 hours, in which the deputy approver keeps approving. A company that never had a CFO does not wait. All of it, with the other roads: [roles.md](roles.md#taking-the-cfos-say-away). Deactivating the CFO hands them nothing (case 13), and a role change revokes the person's approval keys (case 14). | as case 5; `cloud/src/cfoGone.ts` `askLeave`, `ownersWait`; `cloud/src/cfoStop.ts` `stopAsCfo`; `cloud/src/eraseNow.ts` `landLeaves`; `cloud/src/auth.ts` `scopesOf`, `companyHasCfo` | as case 5; `test/cloud-cfo-gone.test.ts`; `test/cloud-role-change-approvals.test.ts` |
| 7 | **The last approver gone, owners remain** | The company has had approval keys, but none is active now. The next key is not "the company's first", so it cools off 72 hours like any other key (`how: "restart"`). Whoever erased the last approver cannot approve on a key of their own at once, an older one included (case 6). Every owner can see that key in Settings and stop it. | `src/engine/host.ts` `passkeyFinish` (restart, line 940) | `test/engine-approver-continuity.test.ts` "cools off like any new key (how restart)" |
| 8 | **The last approver and the last owner gone** (nobody left to enrol a successor) | **Procedure, not in code.** See [Succession](#succession-when-nobody-is-left-procedure-not-in-code). | none | none |
| 9 | **Social-engineered recovery** (someone talks the platform admins into recovering an owner) | It takes two different named platform admins and an out-of-band check from a fixed list (`video_call`, `in_person`, `phone_callback`). Every owner is told at each step. **New:** while the recovery is still waiting for its second admin, or after the key is issued but before it is redeemed, any owner (the owner being recovered too) or an approver past their own cooling-off can cancel it from inside the company, with a fresh passkey check (`POST /v1/recovery/{request}/cancel`). If it was already redeemed, the recovered owner's new approval key cools off 72 hours, and the veto stops it. That veto also cancels that person's recovery if one is still in progress. | `cloud/src/recovery.ts` `cancelRecovery` (line 80), `cancelRecoveriesOf` (line 101), second admin refused (line 139); `cloud/src/app.ts` `GET /v1/recovery`, `POST /v1/recovery/{request}/cancel` (lines 735, 739) | `test/cloud-approver-continuity.test.ts` "an open request: another owner cancels it…", "an approved request whose key was not redeemed yet…"; `test/cloud-recovery-two-admins.test.ts`; `test/cloud-key-life.test.ts` |
| 10 | **An insider adds a sock-puppet approver** (an owner adds a "CFO" they control) | Refused while the company has a CFO whose approval key is past its cooling-off: only a CFO's own approval key confirms a new one (24 Dec 2026, `cloud/src/keyVouch.ts`, docs/security/roles.md). The same on that CFO's own account: an owner who puts a sign-in passkey of their own on it gets no approval key there, beside the CFO's or in its place. The rule goes on while a CFO's new key waits its 72 hours, if a CFO's own key confirmed it: an only CFO who changes phones is covered too. Without such a CFO, an owner's co-signature counts, but not from the owner who added or last invited the person while another active owner could. The key then cools off 72 hours, and every owner and everyone who holds an approval key is told (`approval_key.added`). During that time any other owner, or an approver past their own cooling-off, stops it (`approval_key.vetoed`). A sock puppet whose own key still cools off cannot veto the real approver. Its own person never vetoes; but someone who holds another approval key past its cooling-off stops a key on their own account that they did not make (`approval_key.removed`). Then erase the sock puppet. What stays open, in roles.md: an owner first deactivates or erases the CFO, who is told by e-mail only when an address is on record; and the time in which no CFO holds a key past its cooling-off or one a CFO's own key confirmed. That is the first 72 hours of a first CFO's key, and again after every key of the CFO was stopped. A key an owner confirms in that time can take the place of the CFO's waiting key; the CFO is told and stops it on the page `/cfo-stop` (26 Dec 2026, `cloud/src/cfoStop.ts`), also when an owner deactivated them less than 30 days ago. A second key, made before the CFO changes phones, keeps the CFO able to sign and to stop a key. | `cloud/src/continuity.ts` `vetoRefusal` (line 41); `src/engine/host.ts` `revokeKey` (veto); `cloud/src/engine/routes.ts` line 321 | `test/cloud-approver-continuity.test.ts` "another owner stops a new key with a fresh passkey assertion…", "who may stop another person's key or a recovery…"; `test/engine-approver-continuity.test.ts` "in its cooling-off, by another person (a veto)", "by its own person (a lost phone)…"; `test/cloud-key-vouch.test.ts` |
| 11 | **One person's two keys as two people** (four eyes) | An added key is labelled on the person's name ("Carla CFO (key 2)"). Four eyes, segregation of duties and the execution guard all read the name before " (" (`src/lib/personName.ts`), so the two keys count as one person. The host also checks by the cloud's id for the person (`ownProposal`). | `src/engine/host.ts` `freeLabel` (line 1043); `src/policy/signedApproval.ts` (line 101) | `test/engine-approver-continuity.test.ts` "four eyes still counts one person once, whichever of her keys signs" |
| 12 | **Our bug in the middle of an approval** (timeout, lost answer, server dies) | See [approval-resilience.md](approval-resilience.md). | | |
| 13 | **An insider owner deactivates the CFO** (12 Dec 2026), to approve on an owner approval key enrolled before the company had a CFO (no cooling-off), then reactivate the CFO | Refused. A deactivated CFO still counts as the company's CFO (`companyHasCfo` reads every non-erased CFO with a passkey), so no owner gains `approve`: their approval is 403 ("this company has a CFO"). Nobody else approves until the CFO is reactivated, erased (case 5, every owner told) or another CFO enrols a passkey. The deactivation itself revokes the CFO's approval keys first and sends back what they signed that has not run; every owner is told (`person.deactivated`, `approval_key.removed`, `approval.voided`). | `cloud/src/auth.ts` `companyHasCfo`; `cloud/src/app.ts` `POST /v1/users/{id}/deactivate`; `cloud/src/people.ts` | `test/cloud-role-change-approvals.test.ts` "an insider owner deactivates the CFO"; `test/cloud-people-lifecycle.test.ts` (companyHasCfo) |
| 14 | **A role change into or out of an approving role** (12 Dec 2026): an owner promoted (or promoting themselves, beside another owner) to CFO with an approval key enrolled as an owner; a CFO made an owner beside a second CFO | Every role change revokes the person's approval keys in the engine first, and what they signed that has not run goes back (`NEEDS_REAPPROVAL`); only then is the role written (an engine that cannot be reached: 502, nothing changed). The new CFO enrols a new key, endorsed and cooling off 72 hours (case 10); the old key's signature is refused ("this passkey was revoked"). The company's last CFO (as `companyHasCfo` counts one: not erased, with a passkey, deactivated or not) keeps the role: demoting them, to owner or any other role, is refused with 409 `last_cfo` until another CFO's approval key is past its cooling-off (26 Dec 2026; before, another CFO's sign-in passkey was enough), checked before the engine is asked and again at commit (`cfoRemainsGuard`), so two demotions at once leave a CFO; otherwise the owners would approve at once on a key enrolled before the company had a CFO. With a second CFO the demotion goes through and the owners still do not approve. | `cloud/src/app.ts` `POST /v1/users/{id}/role`; `cloud/src/people.ts` `precheckPersonChange`, `changeRole`; `cloud/src/tenant.ts` `cfoRemainsGuard`; `src/engine/host.ts` `forgetPasskey` (`why: "deactivation"`) | `test/cloud-role-change-approvals.test.ts` |
| 15 | **An insider owner removes the CFO's passkey** (12 Dec 2026), so the company has no CFO who signs in and the owner approves on a pre-CFO key | Refused while it is the last sign-in passkey of the company's last CFO (as `companyHasCfo` counts one, deactivated or not): 409 `last_cfo`, checked up front and again at commit (`cfoRemainsGuard` in the same batch as the delete), so two removals at once leave a CFO. With a second CFO, or a CFO with another passkey, the removal goes through and the owners still do not approve. The other ways a CFO stops counting were checked: erasure (case 5, told to every owner, by design), offboarding (the company closes), an owner recovery (removes only the recovered owner's own other passkeys), a role change (case 14); unlinking a Google, Microsoft or Apple account and the automatic end of sessions after passkey failures touch no passkey, and no API key removes one (the route is a signed-in owner's). | `cloud/src/app.ts` `DELETE /v1/users/{id}/passkeys/{credential}`; `cloud/src/tenant.ts` `cfoRemainsGuard` | `test/cloud-role-change-approvals.test.ts` "the company's last CFO keeps a passkey" |
| 16 | **Somebody else's key in an approver's session** (22 Dec 2026): an owner's approval key from before the company had a CFO, sent in the CFO's session | Refused before anything is stored: 403 `not_your_key`. The signature must come from a key on record for the signed-in person, by the cloud's id, never by a name. A key with nobody on record is refused too; its person adds a new one. Enrolling a key that is already active makes it nobody else's, and only the person who started a registration finishes it. | `src/engine/host.ts` `approve`, `notTheirKey`; `cloud/src/engine/routes.ts` | `test/cloud-role-change-approvals.test.ts` "an approval is the signed-in person's, with their own key"; `test/keys-of-a-person.test.ts` |
| 17 | **Someone whose access ended adds a new approval key** (24 Dec 2026): a registration they had open when they were removed, one started in the moment between the engine's step and the database's, or their word for somebody else's new key | Refused. The step that revokes their keys also closes their open registrations and keeps "no approval key for this person". An owner lifts that by reactivating them or giving them a role that approves; a removal that was not written lifts it too. | `src/engine/host.ts` `forgetPasskey`, `admitPasskey`; `cloud/src/app.ts` `afterRevoking` | `test/removed-approver-keys.test.ts`; `test/cloud-role-change-approvals.test.ts` "the approval key of someone whose access ended" |
| 18 | **The post-quantum key lost** (a new browser, a wiped laptop) and nobody else holds an approval key (26 Dec 2026) | Above `approval.pq_large_eur` a payment also needs that key, and so does switching the rule off, so the passkey alone would be stuck for good. In Settings, "If a passkey or a person is lost", the person presses "I lost my post-quantum key" and confirms with their own approval passkey. Then 72 hours run on the secure clock. Every owner and CFO is told by e-mail and any of them stops it, with or without an approval key. After them the person makes a new key there, within seven days, once. Before that there is no new key, so nothing large is signed with one: whoever holds only the passkey pays nothing large at once. It does not start when no owner or CFO has an address, when an address of one of them changed less than 72 hours ago, when a mail did not go, while the approval key itself still cools off, while another recovery runs, or when someone else holds an approval key, or held one in the last 72 hours: then that second person confirms too. A colleague whose only key is of a kind reported unsafe (case 19) confirms nothing, so nobody waits for them; they are told and can stop it. When the kind of a key the wait stands on is reported in those 72 hours, that wait is over and is asked for anew. The new post-quantum key goes to the approval key that signs. An approval key of such a kind takes none: first a new approval key (case 19). Where the company's key log is on, nor does one that no other approval key confirmed: first add another, and confirm it with that one. The person reads this when they ask, not 72 hours later. A wait that was stopped or used does not go on in an older copy of the engine put back (`cloud/src/keylog/revocations.ts`). No support staff and no model can start, confirm or shorten it. | `src/passkey/pqLegRecovery.ts`; `cloud/src/engine/routes.ts` (`/v1/engine/passkey/pq/recovery`); `cloud/src/ownerNotice.ts` `untoldRefusal` | `test/cloud-pq-lost-key.test.ts`; `test/pq-leg.test.ts`; `test/cloud-two-rules-at-once.test.ts` |
| 19 | **The FIDO Alliance reports an approver's kind of key unsafe** (26 Dec 2026) | From then on the key signs nothing new and confirms no other key; what it signed before stands. Every owner and its person are told which key it is. Whoever has another key uses that one and removes this one. Otherwise a new key is made and confirmed by the usual rules, and cools off 72 hours: by another CFO's key, and while that CFO's own new key still waits, after its 72 hours; in a company without a CFO by another owner; a company's only CFO is deactivated and then reactivated by an owner, as after a lost phone; when the keys of all its CFOs stopped, every one of them is; so is an owner whom the only other owner added or invited, who then confirms the new key; and an owner who is alone first invites a second owner, who confirms it. The last key that works cannot be removed while the other one is stopped. A post-quantum key that is not lost signs for the one of the new approval key: add that one before the stopped key is removed. **Together with the 72 hours of a CFO's removal** ([roles.md](roles.md#taking-the-cfos-say-away)): a CFO whose only keys are of such a kind does not count as one who signs, so removing another CFO waits beside them. Their own no stays: they stop a removal, and somebody else's new key. A new key that such a key confirmed can be stopped on `/cfo-stop` as well. When a removal of that CFO waits too, the card says that first: whoever stays CFO stops it, and then makes a new key. An owner whose only key from before the CFO came is of such a kind reads that a new one comes first once the company has no CFO. A CFO who was deactivated less than 30 days ago can stop the new key of the CFO who stayed, never longer; erasing someone who leaves, while another CFO still signs, waits for nothing. | `src/passkey/modelStatus.ts`; `cloud/src/engine/keyModelsLoad.ts`; `cloud/src/continuity.ts` `stoppedWay`; `cloud/src/cfoGone.ts` `otherCfosSign` | `test/cloud-key-models.test.ts`; `test/console-continuity.test.ts`; `test/cloud-two-rules-at-once.test.ts` |

The continuity check, in `GET /v1/engine` (`continuity`) and on the console's Settings card "If a passkey or a person
is lost":

| Check | Passes when | Warning and advice |
|---|---|---|
| `two_approvers` | At least two people who may approve each hold a key past its cooling-off, and no 72 hours after an erasure of the last CFO that did not wait run. | `cfo_gone`, with until when; `no_approver`; `one_approver`: "Add a deputy approver: a second CFO (or a second owner in a company without a CFO) with an approval passkey of their own." |
| `two_keys_each` | Every person who may approve holds at least two keys past their cooling-off. | `no_key`; `one_key`: "Add a second passkey: a security key (a YubiKey, say) kept in the company safe, or a second device." |
| `no_cooling_only` | Nobody's only key is still cooling off. | `cooling_only`, with until when. |

A key of a kind reported unsafe (case 19) counts for none of these, and the check is not ready while one is in use: a
warning `stopped_…` names the key, its model and what its person does now.

People who may approve are the CFOs, or every owner in a company that has no CFO (a non-erased CFO with a passkey; a deactivated CFO still counts)
([roles.md](roles.md)). The check reads only the company's keys and people, and it never blocks anything.

## Why no recovery codes

A recovery code would be one more way into approval. It is weaker than the passkey it backs up:

- **It is a bearer secret.** Whoever holds the text holds the power. It can be photographed, copied from a password
  manager or a printout, and pasted anywhere. A passkey's private key is never shown to anyone, its owner included.
- **It can be phished.** A code typed into a look-alike page works for the attacker. A passkey is bound to Purser's
  origin by the browser: on another site it does not sign at all.
- **It cannot sign the exact terms.** Purser's approval is a signature over the SHA-256 of the exact terms. If one cent
  changes, the signature no longer matches. A code can only unlock something, and whatever it unlocks then approves on
  the code's strength alone. That breaks the one rule the product is built on.
- **It cannot prove who used it.** A code does not ask for user verification (Face ID, a PIN), so it is not bound to a
  person.

A second passkey has none of these weaknesses. It is kept offline in a safe like a code would be, but it is a real
authenticator: it signs the exact terms, it asks for a PIN, and it cannot be copied. Purser therefore has no recovery
codes, by design. Account recovery goes through two platform admins with a check out of band, and the recovered key
cools off 72 hours where everyone can see it.

## Face ID, the camera, and the approval pages

What the pages ask (no page sets `hints`):

| Ceremony | Where | Options | What works |
|---|---|---|---|
| Enrol an approval key (Cloud console) | `cloud/src/console.ts` `approvalPasskey`, line 1071 | `userVerification: 'required'`, `residentKey: 'discouraged'`, no `authenticatorAttachment`, `excludeCredentials` = every active key | Face ID or Touch ID, the device passcode, a security key (USB/NFC, with PIN), or another phone over hybrid (QR plus Bluetooth) |
| Approve (Cloud console) | `cloud/src/console.ts` line 1136, with `myAllow` (`cloud/src/continuityView.ts`) | `userVerification: 'required'`, `allowCredentials` = every key of the person past its cooling-off, no transports | The person's phone, laptop or security key. On the phone itself no QR code is needed |
| Approve, reject, take out a batch line (runner phone page) | `src/approve/client.ts` lines 1423 and 1960 | `userVerification: "required"`, `allowCredentials` = the enrolled keys, 60 s | as above |
| Enrol (runner relay) | `worker/src/core.ts` line 1099 | `residentKey: "preferred"`, `userVerification: "required"`, no attachment | as above |
| Security key for high-risk payments (a second factor, not a backup approval key) | `cloud/src/console.ts` `securityKeyButton` | `authenticatorAttachment: 'cross-platform'` | USB/NFC keys only |

- **The device passcode when Face ID fails:** allowed. `userVerification: "required"` asks the authenticator to verify
  the person, and iOS and Android accept the device passcode for that. Purser does not ask for biometrics as such.
- **A security key over NFC or USB:** allowed for approval keys. Its FIDO2 PIN gives the user verification. A U2F-only
  key without a PIN does not satisfy `required`.
- **On the phone itself, without the camera:** allowed. The QR code appears only when the passkey is on another device.
  The console's `Permissions-Policy: camera=()` blocks the page's own camera access. Scanning a hybrid QR code is done
  by the phone's camera app, not by the page, so it is not affected.
- **The security key registered for high-risk payments** (`POST /v1/engine/security-key/*`) is a second factor of the
  same person. It is not a backup: it never approves alone. A backup security key must be added as an approval key
  ("Add a second key", `POST /v1/engine/passkey/start { add: true }`).

**The CFO policy keys and a security-key backup:**

- `approval.device_bound` on: a key whose authenticator says it is backup-eligible (a synced passkey) is refused when
  it is enrolled and at every signature (`src/policy/deviceBound.ts`, `src/passkey/process.ts`), also
  when it signs for a new key. It cannot be switched on while no key could approve after it, and a person's last
  device-bound key past its cooling-off is not removed while it is on (a synced key beside it does not count). A
  hardware security key is device-bound, so it fits, and it is the recommended backup for such a company. An
  iCloud-synced phone passkey does not fit: under this policy the phone needs a device-bound passkey too.
- `approval.aaguids` (an allowlist of authenticator models) applies to the second key as well. The model of the safe's
  key must be on the list, or its enrolment is refused. With `attestation: 'none'` the AAGUID is the authenticator's own
  word, not proof, and some platforms report all zeros. Test the backup key's enrolment before you rely on it. Both
  keys are tightening-only: switching them off or widening the list is a loosening, which needs a passkey-signed change
  and, above the segregation threshold, a second person (`src/policy/loosens.ts`).

**Error texts when a ceremony is cancelled or fails.** Since 2 December the phone page's `ph.cancelled`, the console's
`cs.eng.cancelled` and the step-up's `cs.stepup.cancelled` (English and Dutch, `src/ui/i18n.ts`) say the passcode and
the second key are the way out; the runner's enrolment text is still the old one. Since 29 December one place says it in two steps, because a pilot could
not find the first in ten lines: the payment's own card in the console says "Not signed. Nothing was paid. Try again."
(`cs.eng.not_signed`), and under "Not working?" the passcode, the second key and the name of the approval passkey
(`cs.eng.help`, `cs.eng.other_device`). Everywhere else (the approval screen, a batch, a held payment, a policy change, the
key settings) `cs.eng.cancelled` still names the passcode and the second key in the same breath, in fewer words. The table keeps what was there before:

| Where | Before | Now |
|---|---|---|
| Runner phone page, `src/approve/client.ts` line 1314 (`passkeyError`, `NotAllowedError`/`AbortError`) and line 1440; text `ph.cancelled`, `src/ui/i18n.ts` line 1438 (NL 3355) | "Cancelled. Nothing was signed." | "Not signed: the passkey was cancelled, timed out, or did not recognise you. Nothing was paid. Try again. If Face ID keeps failing, use your phone's passcode when it asks. You can also use your second key (a security key over USB or NFC). If your passkey is on another phone, open this page on that phone." NL: "Niet getekend: de passkey is geannuleerd, verlopen of herkende je niet. Er is niets betaald. Probeer het opnieuw. Blijft Face ID weigeren, gebruik dan de toegangscode van je telefoon als die erom vraagt. Je kunt ook je tweede sleutel gebruiken (een beveiligingssleutel via USB of NFC). Staat je passkey op een andere telefoon, open deze pagina dan op die telefoon." |
| Runner enrolment, `src/approve/client.ts` line 2041 | "Cancelled. No passkey was created." | "No passkey was created: it was cancelled or timed out. Try again; a security key over USB or NFC works too." |
| Cloud console approve, `cloud/src/console.ts` line 1137; `cs.eng.cancelled` + `cs.eng.other_device` (`src/ui/i18n.ts` lines 1212 and 1151) | "The passkey was cancelled or timed out. Nothing changed. The approval passkey ({name}) may be on another device." | "Not signed: the passkey was cancelled, timed out, or did not recognise you. Nothing was paid. Try again, with your phone's passcode if Face ID fails, or with your second key ({name} or your security key). If your passkey is on another phone, choose that phone in the browser's prompt, or sign in to Purser Cloud on that phone." |
| Cloud console step-up, `cs.stepup.cancelled` (`src/ui/i18n.ts` line 747) | "The passkey check was cancelled; nothing was changed." | "The passkey check was cancelled or timed out; nothing was changed. Try again; your phone's passcode works when Face ID fails." |

## Succession when nobody is left (procedure, not in code)

**Procedure, not in code.** The two-admin recovery (`POST /v1/admin/tenants/{id}/recovery`) restores access for an
owner who is already in the company. It issues a key that enrols only that owner. No route lets a platform admin add a
new person to an existing company, and adding one would be a new way in. So no check method was added to
`RECOVERY_CHECKS` for this. A successor is enrolled by this written procedure:

1. **The request, in writing**, to the platform's support address, with a current extract from the commercial register
   (KvK) and a resolution of the company's board or shareholders that appoints the successor (with the death
   certificate or the record of departure, when that is the reason).
2. **The first named platform admin** checks the documents against the register itself. They call back on a number
   from the register or from the company's file, never one from the request, and hold a `video_call` or `in_person`
   check of the successor's ID.
3. **The second, different named platform admin** checks the same file independently. Both record their names, the
   documents and the check in the platform's change log.
4. **The successor is added as an owner** by a reviewed change to the database, made by one admin and checked by the
   other (the operator's change process, not an API route). Then the ordinary two-admin recovery runs for the
   successor's new user id: the first admin asks with the check method used, the second approves, and the one-day
   recovery key enrols only the successor's sign-in passkey.
5. **Nothing approves at once.** The successor's approval key cools off 72 hours (`how: "recovery"`, or `restart`).
   At each step the code tells every owner of the company (security events, and e-mail where the cloud has an e-mail
   provider) and the company's signed webhook (`recovery.requested`, `recovery.issued`, `recovery.completed`,
   `approval_key.added`). By hand, the platform also tells each of the company's alert targets (e-mail, WhatsApp, Slack,
   Teams) and writes to the company's registered address. Anyone who objects in those 72 hours stops it: the veto, or
   the admins revoke.
6. **The successor erases the people who left.** Their approval keys are revoked and their approvals that have not run
   go back (case 5). Then they set up a deputy approver and a second key each, until the continuity check reads
   ready.

## What stays open

- **The runner keeps one passkey per name.** The ledger's unique index (`one_active_passkey_per_person`,
  `src/db/schema.sql`) and `recordPasskey` replace a name's key. The runner never opens the added-key window
  (`openEnrolment` `extraKey`, `src/passkey/ledger.ts`). On a runner, keep the backup key in the safe and use it to
  *replace* the lost key. Do not enrol it under a second name: four eyes would count that as a second person (accepted
  risk, docs/zero-trust.md).
- **Removing a person's sign-in passkeys alone** (`DELETE /v1/users/{id}/passkeys/{credential}`) does not revoke their
  approval keys or send back what they approved. Without a passkey to sign in they cannot use those keys in Purser
  Cloud, but a payment they approved in the cancel window still runs. To remove a person, erase them (case 5).
- **A one-owner company has nobody inside to veto.** The cooling-off and the notices still apply: the alert targets and
  the webhook are told. Only the owner can act on what they read.
- **A payment half signed before 22 December 2026** in a company that also asks for a post-quantum signature, and that
  needs two people or two keys: its first signature was stored without the post-quantum one, so the payment is refused
  at the end and nothing is paid. Cancel it and file it again.
- **Security keys for high-risk payments are the person's** (22 Dec 2026), by the cloud's id, like approval keys: they
  stop with them (an erasure, a role change, a deactivation, a recovery), and what they signed that has not run goes
  back. A person removes a lost one themselves, at any time. For one registered before that day the ledger
  knew a name only. When the company's engine next opens, it goes to the only person who ever had an approval key under
  that name and had one when it was registered. It is revoked instead, and the payments it signed that have not run go
  back, when that is not certain (two accounts with one name, or an erased person who may have been its holder) or when its person was deactivated or recovered since. That person adds it again in Settings,
  Security. A payment with both signatures by a key whose person cannot be told, and which already ran, reads as not
  signed with both keys in a check made afterwards. A runner has no person ids and still goes by the name.
- **Replacing a key now sends back what the old key approved** and has not been paid yet, the first key of a high-risk
  payment included. That is the rule "a signature counts only while its key is active", and it may need a new
  signature, with a key that cools off.
- **The rule is also kept where nothing sends the payment back.** The execution guard (`src/policy/signedApproval.ts`)
  refuses a stored signature whose passkey or security key is not ACTIVE for any proposal that has not begun
  (approved, held, blocked, failed before it paid). On a runner, where a replaced key's approvals are not sent back,
  such a payment is therefore refused at execution and shown as blocked, for a person to close. A payment already
  EXECUTING (or EXECUTED) keeps the signatures it began on: the resume finishes it, and verify still reads it as
  signed. A limit to pay alone that the CFO signed with a key revoked since still stands: it is a policy change that
  ran, not a payment waiting.
- **A key after every earlier key was revoked now cools off** (`restart`). A company that loses its last approver waits
  up to 72 hours. A deputy approver avoids that wait.
- **The MCP tool `what_needs_attention`** does not carry the continuity check yet. It is in `GET /v1/engine` and on the
  console's Settings card.
- **The pages set no WebAuthn `hints`** (`security-key`, `client-device`, `hybrid`). Adding `hints: ['security-key']` to
  the "Add a second key" ceremony would point the browser at the key in the safe.
- **The error texts above** are suggestions. Another change edits those pages.
