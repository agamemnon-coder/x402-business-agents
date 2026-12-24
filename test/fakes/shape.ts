// Checks a JSON value against a package's published shape: types, enums and lengths, and that every field is one the
// package names. Shared by the stand-ins of the bookkeeping packages.
import { schemaErrors } from "./moneybird.js";

export type Json = Record<string, unknown>;

export function shapeErrors(product: string, schema: Json, v: unknown, at = "$"): string[] {
  if (v === null && schema.nullable) return [];
  // e-Boekhouden.nl writes its enums as strings beside numeric examples: 1 counts as its "1".
  const own = schemaErrors({ ...schema, properties: undefined, items: undefined, additionalProperties: undefined }, v, at).filter(() => !(typeof v === "number" && (schema.enum as unknown[] | undefined)?.includes(String(v))));
  if (typeof v === "string" && typeof schema.maxLength === "number" && v.length > schema.maxLength) own.push(`${at}: longer than ${schema.maxLength}`);
  if (Array.isArray(v)) for (const [i, x] of v.entries()) own.push(...shapeErrors(product, schema.items as Json, x, `${at}[${i}]`));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) {
    const p = (schema.properties as Record<string, Json> | undefined)?.[k];
    own.push(...(p ? shapeErrors(product, p, x, `${at}.${k}`) : [`${at}.${k}: not a field ${product} knows`]));
  }
  return own;
}
