// What another company's agent sends over A2A (P18-014, 26 December): the JSON-RPC envelope of both addresses
// (cloud/src/a2aEnvelope.ts) and the skill's arguments inside it (cloud/src/a2aSkills.ts). The input is the request's body.
// Findings: anything thrown; a pass over 2 s; a request taken that is not JSON-RPC 2.0; a skill of the other address
// answered here; an amount taken that is not whole cents above zero; a refusal that repeats what was sent (a stranger's
// text is data, and an account number put in the wrong field must not come back in an error or a log).
import { A2A_ERRORS, readRpc } from "../../cloud/src/a2aEnvelope.js";
import { A2A_SKILLS, COUNTERPARTY_SKILLS, readSkill, SKILL_LIST, type SkillName } from "../../cloud/src/a2aSkills.js";
import { BadRequest } from "../../cloud/src/read.js";
import { Finding, only } from "./util.js";

/** How many bodies read as a request, how many skills were read whole, and how many were refused. */
export const read = { asks: 0, skills: 0, refused: 0 };

const kit = { body: async <T>(c: Buffer, schema: { parse(x: unknown): T }): Promise<T> => {
  let x: unknown;
  try { x = JSON.parse(c.toString("utf8")); } catch { throw new BadRequest("the body is not JSON"); }
  return schema.parse(x);
} };

/** Every text in a value, to a depth no message needs more of. */
function texts(v: unknown, out: string[] = [], depth = 0): string[] {
  if (typeof v === "string") out.push(v);
  else if (v && typeof v === "object" && depth < 12) for (const x of Object.values(v)) texts(x, out, depth + 1);
  return out;
}
/** The plain names of the fields in a value: a refusal says which one is not known (cloud/src/a2aSkills.ts), so a value that stands in such a name was not repeated. */
function plainNames(v: unknown, out: string[] = [], depth = 0): string[] {
  if (v && typeof v === "object" && depth < 12) for (const [k, x] of Object.entries(v)) { if (/^[a-z][a-z_]{0,39}$/.test(k)) out.push(k); plainNames(x, out, depth + 1); }
  return out;
}
/** A skill's own example with each field in turn left out, and each made a wrong kind of value. */
function* broken(v: Record<string, unknown>): Generator<Record<string, unknown>> {
  for (const k of Object.keys(v)) {
    const { [k]: x, ...rest } = v;
    yield rest;
    yield { ...rest, [k]: -1.5 };
    if (x && typeof x === "object" && !Array.isArray(x)) for (const inner of broken(x as Record<string, unknown>)) yield { ...rest, [k]: inner };
    if (Array.isArray(x) && x[0] && typeof x[0] === "object") for (const inner of broken(x[0] as Record<string, unknown>)) yield { ...rest, [k]: [inner] };
  }
}
/** What the refusals say by themselves, whatever was sent: their examples of a right answer among it. */
const OWN = [readSkill({}, A2A_SKILLS), readSkill({}, COUNTERPARTY_SKILLS), ...SKILL_LIST.flatMap((s) => [...broken(s.example)].map((x) => {
  const r = readSkill({ ...x, skill: s.name }, [s.name]);
  return "refused" in r ? r : null;
}))].map((r) => JSON.stringify(r)).join("")
  // And the names zod gives its reasons, which a refusal carries: sent back, they are nobody's words.
  + "invalid_type too_big too_small invalid_format not_multiple_of unrecognized_keys invalid_union invalid_key invalid_element invalid_value custom";

export async function fuzz(data: Buffer): Promise<void> {
  let r: Awaited<ReturnType<typeof readRpc<Buffer>>>;
  try { r = await readRpc(kit, data, 40_000); } catch (e) { throw new Finding("readRpc threw", e); }
  if ("refused" in r) {
    const id: unknown = r.refused.id;
    // An id is counted in characters, as the envelope counts it: one outside the basic plane is two of a string's length (found on 2 January 2027).
    if (r.refused.error.code !== A2A_ERRORS.parse && r.refused.error.code !== A2A_ERRORS.invalidRequest) throw new Finding("an envelope refused with another code");
    if (id !== null && !(typeof id === "number" && Number.isSafeInteger(id)) && !(typeof id === "string" && [...id].length <= 200)) throw new Finding("a refusal carries an id that is none");
    return;
  }
  read.asks++;
  if (r.ask.jsonrpc !== "2.0") throw new Finding("a request that is not JSON-RPC 2.0 was taken");
  const parts = (r.ask.params as { message?: { parts?: unknown } } | null | undefined)?.message?.parts;
  for (const p of Array.isArray(parts) ? parts.slice(0, 4) : []) {
    const sent = (p as { data?: unknown } | null)?.data;
    for (const here of [A2A_SKILLS, COUNTERPARTY_SKILLS] as readonly (readonly SkillName[])[]) {
      const s = only("readSkill", [], () => readSkill(sent, here))!;
      if ("refused" in s) {
        read.refused++;
        const said = JSON.stringify(s.refused), known = OWN + plainNames(sent).join(" ");
        const back = texts(sent).find((t) => t.length >= 8 && said.includes(JSON.stringify(t).slice(1, -1)) && !known.includes(JSON.stringify(t).slice(1, -1)));
        if (back !== undefined) throw new Finding(`a refusal repeats what was sent: ${JSON.stringify(back.slice(0, 80))}`);
        continue;
      }
      read.skills++;
      const ask = s.ask as { skill: SkillName; charge?: { amount_cents: number } };
      if (!here.includes(ask.skill)) throw new Finding("a skill of the other address was answered");
      if (ask.charge && !(Number.isSafeInteger(ask.charge.amount_cents) && ask.charge.amount_cents > 0)) throw new Finding("an amount that is not whole cents was taken");
    }
  }
}
