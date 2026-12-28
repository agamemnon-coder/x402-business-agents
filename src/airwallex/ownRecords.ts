// Purser's own records at the one shared Airwallex sandbox account. Pilots' and /try companies' test payments run through
// the same account, so a reader that shows its rows shows them only when Purser's committed records hold them: by
// Airwallex's id or by Purser's request id, never by a name, a nickname or a date (any company's row can have those).
// A row that is not in here is unknown, and unknown is left out: fail closed. The runs of /try are not listed: those
// were visitors' test companies. test/shared-account.test.ts holds each id to the record it is cited from.

/** [the record, the ids it holds: transfers, request ids, conversions, deposits, payees, cards, card transactions]. */
export const OWN_RECORDS: readonly (readonly [file: string, ids: string])[] = [
  ["docs/demo/airwallex-run.json", `
    738a4263-6d6c-4de8-94a3-93da1c175fb4 fafcc208-bd1e-43d9-bd09-69191a8aa81f 4140dee2-6373-4eb4-a71f-bf69130f96a7 01a1b5e8-5933-7000-94c1-0a9d4115f515
    01a1b5e8-6dc2-7000-95bf-c8fc5e6e2f38 01a1b5eb-5c54-7000-8227-1f077fc047f5 01a1b5eb-6784-7000-8bb2-ecf137506d3f 347c0a41-2b43-487d-ab05-af2a714617d0
    81a6999f-9ac9-4b6e-ab70-a1e82a8cbd3b dbbc5675-f539-434b-9942-599c359e84cd`],
  ["docs/demo/main-run.json", `
    b3812e05-2afa-4698-8f64-429f9608e0a0 3ca88196-05da-4d88-9caa-796f03704636 03360bfa-afce-457b-89d1-e1097fbe3985`],
  ["docs/demo/reliability.json", `
    114165f2-89ba-4261-8015-0ae03d946985 be7364a0-7286-4dc9-9613-a34feb9362c7 41242884-0124-4fd5-9b4d-9f663437b23c 89f33427-81be-474b-b018-6e813d4c577b
    6c64ffac-17a0-403d-94e3-a26501431de4 2fc282ff-5ec5-4ea8-85e2-b1e64f9d9335 6adb970e-4fd5-4f38-90ef-221c919cc767 e7745a89-2e77-4a24-b053-c4754d50a83a
    7d6d1a57-26e1-4a3f-9906-702256ffc239 b7c71ab8-56f7-40e1-beaa-7c48762696fd e08f5f76-baed-4a94-8039-3f246503c805 4487ff44-5c1b-4081-9e19-fe62b6b9327a`],
  ["docs/runs/airwallex-readback.json", `
    101475c7-493b-3442-9734-3b2c0ce83f6f 0650049f-acb1-476e-a72f-c4de56d5b7b1 1322d7e4-5102-4858-ac2f-912d0ad5b999 260638bd-3400-4a6f-b170-268ecc1ffc5b
    26954165-5c6d-4796-91bd-c9aa356e1ea9 c443a5da-aebb-486d-9101-5cf9ea0e3bae e49d68f2-bcc2-4a0d-ab22-abca60ea6509 03d9d67d-449a-482b-9281-e2acf4fe058c
    4d508b0b-ef38-41d3-b96e-f6cc3f5cfeb4 7edb809a-48d4-440e-ab1f-3805645fd605 08736b6e-0f62-41f8-9e4c-6f5a8cbff3c7 56366c9d-e537-428f-8681-9c1a8c43c838`],
  ["docs/runs/airwallex-card-cent-2026-11-15.json", `
    01a1de8c-6c31-7000-8ca8-0af114ac81b9 01a1de8c-7a4e-7000-94e8-8e87229a3453`],
  ["docs/runs/2026-11-07-awx-1/receipt-P-0002.json", `
    46c2bbca-8b37-4ac9-ad3e-ef975dd35eeb`],
  ["docs/runs/2026-11-12-airwallex-batch-transfer-2.json", `
    3042a371-9d20-4d0f-8c29-496a5c14eb2c 9b9f724c-3bc3-4308-8e8a-5e84c71debd4`],
  ["docs/runs/2026-11-12-airwallex-batch-transfer.json", `
    0cb8526e-701a-416b-a943-3346cfa5981a 3ef8bd6d-7390-4577-a6e1-048ca0fa67a7`],
  ["docs/runs/2026-11-12-airwallex-financial-transactions.json", `
    fce60cb0-d8a6-4200-b201-6c8fa3772866 ab5edde5-6a68-4b81-bd7b-924497f8eb60`],
  ["docs/runs/2026-11-13-airwallex-switch-on.json", `
    awx-1:BTX-2026-11 awx-1:SLL-2026-11 e9c31d47-9765-4a47-a812-653311247afb 37c70f48-0426-4d7c-9df5-2aa4e1cdb02a`],
  ["docs/runs/2026-11-17-airwallex-late-failure.json", `
    4f1692f4-d641-4fcd-a652-260c9559199d a90b1ef2-62cd-4f48-a15d-2fbf2ffe31ff`],
  ["docs/runs/2026-11-19-airwallex-bills.json", `
    786b9dfa-0299-4c4d-b209-9a530533c6dd 36e4fc5c-8e8a-4596-85c4-1054c7c3ab5a 2d8ada88-4293-4a22-89eb-0f5f1fb930dc`],
  ["docs/runs/2026-11-19-airwallex-deep-2.json", `
    f46783c9-a17c-4095-801f-aa258fb79e4b`],
  ["docs/runs/2026-11-19-airwallex-deep.json", `
    6dbf1889-c25e-4d49-94b6-fdafea2cc888`],
  ["docs/runs/2026-11-19-airwallex-soak.json", `
    a63888f6-3388-498e-993f-d2efbb64b578 2abfa3ba-0786-44f7-b828-9d7c8e2da883 11d6fbe5-76c8-404f-a528-7c200e5f794e 87a403db-b7eb-4f0d-8b31-a0b2f4535251
    58c77e7d-5577-463f-a43a-732a0f6966a9 dddcd572-19c4-4bec-8d75-20d5a8a354e8 0acd2cad-fcf7-49a6-abc1-b5e4b37498d7 be24bdd5-95ab-4107-baba-9f7e5e26d4d0
    341fc481-976b-4783-9973-d820ca67d29f 3dd8fb2c-6d6f-4347-80dd-ff81989a6acc bf959679-2866-4bfc-a3a5-e5b0b6c5d28a b420dd66-39f0-43c7-9ddd-c2b79cb3fdd0
    99bba5e5-2869-4f61-bb37-b3a2d9bb7462 e821de96-a98c-4481-b0ce-5ba55a5ff521 1fbac219-4233-4827-b127-e46a7738b3a4 76ecfaa2-8d9a-47d5-b347-6a7890233788
    82d06707-a975-4fb6-8140-ff2611e4384c 11c9e397-9d8d-4b25-a02e-9e465a3e8221 0dee0eae-4e59-47ee-8b42-568ed336767e 02ff4a68-3a90-431f-b805-ce00b9ba1236
    8c4a541f-bdea-4e1e-b69a-678ef112ebac 6b037188-b075-44fd-8fb0-d4e30060ea0a c060f57f-7605-487f-af9b-bbc611528c86 d1ffc499-217a-4abb-80f4-ffe9c32f75bc
    024edb8b-f397-4f63-abcb-15cf7cb89100 5c0e5c62-a6e5-4fd6-9086-438a50573e78 32cde8a4-58e0-4274-a4c2-a2bbe4e19003 f8c8b191-0059-428b-a2b3-97b39c2c86be
    9a786258-e411-4fe9-8cb0-886e7c6c8f07 bfa8d306-a416-4b5e-8f96-1651fae2c112 7b57741d-2898-4b78-979b-6954603923ef 995cf235-ed8d-4b39-b6fc-0c33e95d5bbc
    0c0aef26-6041-45f5-9320-b10c705c6303 9e9f87b5-bebd-4782-8442-851ca6253e85 16c78339-156a-4f90-ac4a-d8348a05578b c7444ff4-8e55-42bf-abf8-9785f5a9ed71
    92ad9012-369c-4d08-9a18-4aaf808b9cd4`],
  ["docs/runs/2026-11-20-airwallex-replay.json", `
    a73cf3c8-45f2-40c0-a1fe-f1ca8b87f924 2256a8da-ec24-4852-8628-59ddeb6844a5 9caceb77-de06-4b04-b728-b84fd6d38eaf c79ea9ed-85bf-4b8e-b643-1381a53068ca
    98c96ef3-4eb8-4634-be36-53c9b4d9aed7`],
  ["docs/runs/2026-11-20-airwallex-soak.json", `
    cc68119e-a5dd-454c-ada3-856aaee2ad01 a3a73ae2-509c-4d6c-b873-7b3e1c109e35 736a6583-8fde-43bb-8f94-efe390eb5f9c b6c2cff5-0620-42c4-8800-4db427ffaceb
    81d26d06-d01a-48af-abc7-751961000676 dbd6fd38-89ca-443a-bab9-0670cde16411 13957b79-70bd-403a-aa90-b555d3826682 e199b389-55f1-4a32-8644-a0b48df42b5f
    061a2b36-3836-47cc-a3f5-7b089ac9e7d9 c694788b-8a12-483d-b2a0-f8377d7ad9e9 b3c45d63-2cba-428c-9ca2-ed792150ecae 11f54af7-ee3d-4032-99dd-3ea173dba8ec
    fe523efc-91e7-495e-afa1-ba4fb31037ba fd787d13-db24-4002-b740-c6d14c6d51c5 5a595f86-f459-49ec-992a-3ba2875eaf71 80669160-5356-424b-b3a6-947cbf7bcb47
    4722958f-ecf0-4f95-8c4e-bb27f544a286 f74ff634-0ac1-4902-994e-c636a32e6f36 85a05a5a-57f4-4abc-b8fc-db76b330b012 e7ae180a-d777-4d8b-be42-4c77dff83b18
    3f3276bd-385d-4ac0-b52c-2eb94f386c55 25ba3d4f-7748-43f5-aca2-b65b3eae329d d03e30db-5d2e-4d0c-b080-44d1ee799da1 dfa96a1b-330f-45b9-8da1-ab0ca7cd1bb4
    02f1016b-b9fd-4b8c-9610-47a4ec45a438 5761b1c6-49c8-4803-a18b-6e2a87809fd6 6bcceba5-ab58-4116-9950-8496e07ca958 0b918f3e-033b-4e02-aeee-59a905eeb3ea
    1a2d296b-c5b6-4dee-889e-dcbcf4beb7ac 41fe0500-02a4-4ea5-aeb3-95d3214aaed5 8f7c1317-3aa1-482b-b715-ffb0dea58d25 3a0d54f5-814d-4d52-b209-d6599e0034c6
    8591538a-d9e5-4f71-8b12-ad945d90fd0e 81cac31d-048d-4b92-aee5-0c39c7a7ccea 36295e5f-c732-46f0-89bd-c2f3d8708466 d8f606af-6c22-49cc-ae16-79e1f1339d1c`],
  ["docs/runs/2026-11-20-card-drill.json", `
    29c779e4-907b-43e5-b420-2f5cffc1ac58 71fa14e1-42be-4da3-9329-cdc15f2b5f65 8743bc4c-8d29-4c72-9f4b-fbe37e7cb830 01a1f859-bccd-7000-bd80-87de737d10dd
    01a1f859-cb11-7000-a432-533d39a3e02b 01a1f859-dab3-7000-9f85-057747646b13 01a1f859-e85b-7000-896e-fa078d66b61d 01a1f859-f510-7000-8b6f-4eb5ba2bd890
    01a1f85a-01d7-7000-abd1-7c7910d09113 01a1f85a-1012-7000-b815-c56930ab9b66 01a1f85a-1c89-7000-8dbc-80abcd0cd018 01a1f85a-28be-7000-8fed-7f92e7a3b544
    01a1f85a-3a3a-7000-942f-5c3493d94e40 01a1f85a-4871-7000-ba78-c19ea9050ec2 01a1f85a-59a6-7000-88f0-87f815863860 01a1f85a-6a90-7000-b185-322ca989e5b0
    01a1f85a-8f36-7000-af31-dea1c9dcc353 01a1f85c-a097-7000-ba35-59f3f202f24f 01a1f868-34f8-7000-831d-c282a8f6dd6e 01a1f868-4667-7000-ae75-4d176ef0b3e5
    01a1f868-5157-7000-b95a-f76f79d400fa 01a1f868-623a-7000-990d-854ea56816f5 01a1f868-9060-7000-b837-e59366fc4bfe 01a1f86a-ac3b-7000-a0b1-56b04f7ae751`],
  ["docs/runs/2026-11-26-card-governance-live.json", `
    b4f2cb96-e9d8-4530-8d05-ce5aa050d38f 3a795fc3-0f3f-487e-bdce-2cd2272e0488 e9bebcde-f2fc-4b9b-8f6c-1666ac718019`],
  ["docs/runs/2026-11-26-entities-live.json", `
    f8678483-2718-4393-a328-d78261b5d5a4 05c09c48-f6c5-4752-bcba-3fdf51a861e4`],
  ["docs/runs/2026-11-26-fx-conversion-live.json", `
    45168a42-b5b5-4038-b3a9-050e28abaf91`],
  ["docs/runs/2026-11-26-negotiated-payout-live.json", `
    df4f52c3-5f66-45a4-ac0b-43cfbe0187fd`],
  ["docs/runs/2026-11-26-receivables-live.json", `
    65908513-1b9b-4759-9e5c-7cdf381342af 6ebb9a84-0c1d-4005-afda-9882d16af239`],
  ["docs/runs/2026-11-26-replace-failed-live.json", `
    ec987ba1-bb45-43c7-944b-e7d1d554d1ef 05928c50-120e-4280-8125-ded979442af8`],
  ["docs/runs/2026-11-26-stop-at-rail-live.json", `
    db7377c0-adf7-4aaa-b46d-a1b025e2b821`],
  ["docs/runs/2026-12-02-airwallex-lost-answer.json", `
    fe9b4d5b-f696-494d-93d2-0ccc7db0f18a`],
  ["docs/runs/holdouts/2026-11-03-blind/live/H6-dry-177-beneficiaries-before.json", `
    2fdac779-877a-418a-8ade-d21764af7558`],
];

/** Recorded cards whose record keeps only the ends: [the record, the card number's last four, the card id's last four]. */
export const OWN_CARD_ENDS: readonly (readonly [file: string, last4: string, idLast4: string])[] = [
  ["docs/runs/airwallex-cards-2026-11-06.json", "1423", "251f"], ["docs/runs/airwallex-cards-2026-11-06.json", "6203", "21cf"], ["docs/runs/airwallex-cards-2026-11-06.json", "6279", "2daa"],
  ["docs/demo/airwallex-run.json", "2441", "17d0"], ["docs/demo/airwallex-run.json", "4175", "bd3b"], ["docs/demo/airwallex-run.json", "1562", "84cd"],
  ["docs/runs/airwallex-card-cent-2026-11-15.json", "9298", "968f"],
];

const OWN = new Set(OWN_RECORDS.flatMap(([, ids]) => ids.trim().split(/\s+/)));
const ENDS = new Set(OWN_CARD_ENDS.map(([, last4, id]) => `${last4}/${id}`));

/** Whether one of these ids is in Purser's own records. */
export const isOwnRecord = (...ids: unknown[]): boolean => ids.some((id) => typeof id === "string" && OWN.has(id));
/** A recorded card: by its id, or by both ends together (the card number's and the id's last four). */
export const isOwnCard = (id: unknown, last4: unknown): boolean => isOwnRecord(id) || (typeof id === "string" && typeof last4 === "string" && ENDS.has(`${last4}/${id.slice(-4)}`));
/** The rows that are Purser's own, and how many were left out. */
export function ownOnly<T>(rows: readonly T[], own: (row: T) => boolean): { rows: T[]; not_shown: number } {
  const kept = rows.filter(own);
  return { rows: kept, not_shown: rows.length - kept.length };
}
