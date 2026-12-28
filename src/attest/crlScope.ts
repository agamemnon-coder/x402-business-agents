// What a certificate revocation list covers (RFC 5280 sections 5.2, 5.3 and 6.3.3; P08-007, 25 Dec 2026). A list that is
// signed by the right CA and current can still say nothing about a certificate: it may cover only CA certificates, only
// some reasons, only one distribution point, or be a delta that needs its base. Read as "not listed, so not revoked"
// it would hide a revocation. crlScopeRefusal answers why a list does not cover a certificate, or null when it does:
//
//   - a critical extension Purser does not read, on the list or on one of its entries, refuses the list (section 5.2);
//   - a delta CRL, an indirect CRL and a list for some reasons only are refused: Purser reads full lists by the issuer;
//   - an issuing distribution point must fit the certificate: users only, CAs only, and, where it names a point, a name
//     the certificate's own CRL distribution points hold;
//   - the issuer's key usage, where it states one, must allow signing lists (cRLSign).
//
// It reads; the caller checks the signature, the issuer's name and the dates.

import { certParts, children, DerError, parseDer, type CrlParts, type Tlv } from "./der.js";

const IDP = "2.5.29.28", DELTA = "2.5.29.27", CERT_CRLDP = "2.5.29.31", BASIC = "2.5.29.19", KEY_USAGE = "2.5.29.15";
/** Read here, or harmless to read past even when critical: the authority key id and the list's number. */
const KNOWN_LIST = new Set([IDP, DELTA, "2.5.29.35", "2.5.29.20"]);
/** An entry's reason and its invalidity date change nothing: listed is revoked. */
const KNOWN_ENTRY = new Set(["2.5.29.21", "2.5.29.24"]);

const isTrue = (t: Tlv | undefined): boolean => !!t && t.value.length === 1 && t.value[0] !== 0;

/** The URIs of a DistributionPointName's fullName ([0] GeneralNames); null when it is named another way. */
function fullNameUris(name: Tlv): string[] | null {
  const choice = children(name)[0];
  if (!choice || choice.tag !== 0xa0) return null;
  return children(choice).filter((g) => g.tag === 0x86).map((g) => Buffer.from(g.value).toString("latin1"));
}

/** The CRL addresses a certificate names for full lists by its own issuer (section 4.2.1.13). */
export function crlUris(certDer: Uint8Array): string[] {
  const v = certParts(certDer).extensions.get(CERT_CRLDP);
  if (!v) return [];
  const out: string[] = [];
  for (const dp of children(parseDer(v))) {
    const f = children(dp);
    if (f.some((x) => x.tag === 0x81 || x.tag === 0xa2)) continue; // some reasons only, or another issuer's list
    const name = f.find((x) => x.tag === 0xa0);
    if (name) out.push(...(fullNameUris(name) ?? []));
  }
  return [...new Set(out)];
}

/** Whether the certificate is a CA's (basicConstraints cA). */
function isCa(certDer: Uint8Array): boolean {
  const v = certParts(certDer).extensions.get(BASIC);
  if (!v) return false;
  const first = children(parseDer(v))[0];
  return first?.tag === 0x01 && isTrue(first);
}

/** Why `issuerDer` may not sign revocation lists, or null: a key usage without cRLSign (bit 6). */
function crlSignRefusal(issuerDer: Uint8Array): string | null {
  const v = certParts(issuerDer).extensions.get(KEY_USAGE);
  if (!v) return null;
  const bits = parseDer(v);
  return bits.tag === 0x03 && ((bits.value[1] ?? 0) & 0x02) !== 0 ? null : "its issuer's key usage does not allow signing revocation lists";
}

/** Why this list does not say whether `certDer` is revoked, or null when it does. `issuerDer`: the CA that signed both. */
export function crlScopeRefusal(c: CrlParts, certDer: Uint8Array, issuerDer?: Uint8Array): string | null {
  try {
    if (issuerDer) { const no = crlSignRefusal(issuerDer); if (no) return no; }
    if (c.extensions.some((e) => e.oid === DELTA)) return "it is a delta list: only a full list says what is not revoked";
    const unknown = c.extensions.find((e) => e.critical && !KNOWN_LIST.has(e.oid)) ?? c.entryExtensions.find((e) => e.critical && !KNOWN_ENTRY.has(e.oid));
    if (unknown) return `it carries a critical extension this verifier does not read (${unknown.oid})`;
    const idp = c.extensions.find((e) => e.oid === IDP);
    if (!idp) return null;
    const f = children(parseDer(idp.value));
    const at = (tag: number) => f.find((x) => x.tag === tag);
    if (f.some((x) => ![0xa0, 0x81, 0x82, 0x83, 0x84, 0x85].includes(x.tag))) return "its issuing distribution point cannot be read";
    if (isTrue(at(0x84))) return "it is an indirect list (other CAs' certificates too)";
    if (at(0x83)) return "it covers only some revocation reasons";
    if (isTrue(at(0x85))) return "it covers attribute certificates only";
    const ca = isCa(certDer);
    if (isTrue(at(0x81)) && ca) return "it covers user certificates only, and this one is a CA's";
    if (isTrue(at(0x82)) && !ca) return "it covers CA certificates only, and this one is not a CA's";
    const point = at(0xa0);
    if (point) {
      const uris = fullNameUris(point), own = crlUris(certDer);
      if (!uris || !uris.some((u) => own.includes(u))) return "it is for another distribution point than the certificate names";
    }
    return null;
  } catch (e) {
    if (e instanceof DerError) return `its extensions cannot be read (${e.message})`;
    throw e;
  }
}
