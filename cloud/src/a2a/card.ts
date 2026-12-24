// The A2A 1.0 Agent Card (specification 1.0.0, 4.4 and 8), made from the 0.3 card (../discovery.ts agentCard), so the skills
// and their words are written once. The two are different documents (security schemes and requirements changed shape),
// so the well-known address answers the one the reader asks for (./serve.ts): A2A-Version: 1.0 gets this one, no version
// the 0.3 card, as before.
//
// Signed as 8.4 asks: JWS over the RFC 8785 form of the card without its signatures and without fields at their
// default. The card is served in exactly that form, so a reader who forgets to drop the defaults still checks the same
// bytes; ../cardSignature.ts signs it with the same two keys as the 0.3 card.
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

// --- Canonical form (8.4.1, 5.7), message by message as a2a.proto has them ----------------------------------------------

/** keep: REQUIRED or `optional` fields, which stay as they were set. in: a message, or a list of them. map: by name. free: a Struct. */
interface Shape { keep: readonly string[]; in?: Record<string, Shape>; map?: Record<string, Shape>; free?: readonly string[] }
const REQUIREMENT: Shape = { keep: [], map: { schemes: { keep: [] } } };
const SCHEME: Shape = {
  keep: [], in: {
    apiKeySecurityScheme: { keep: ["location", "name"] }, httpAuthSecurityScheme: { keep: ["scheme"] },
    oauth2SecurityScheme: { keep: ["flows"] }, openIdConnectSecurityScheme: { keep: ["openIdConnectUrl"] }, mtlsSecurityScheme: { keep: [] },
  },
};
const CARD: Shape = {
  keep: ["name", "description", "supportedInterfaces", "version", "documentationUrl", "capabilities", "defaultInputModes", "defaultOutputModes", "skills", "iconUrl"],
  in: {
    supportedInterfaces: { keep: ["url", "protocolBinding", "protocolVersion"] },
    provider: { keep: ["url", "organization"] },
    capabilities: { keep: ["streaming", "pushNotifications", "extendedAgentCard"], in: { extensions: { keep: [], free: ["params"] } } },
    securityRequirements: REQUIREMENT,
    skills: { keep: ["id", "name", "description", "tags"], in: { securityRequirements: REQUIREMENT } },
  },
  map: { securitySchemes: SCHEME },
};

const isDefault = (v: unknown): boolean => v === undefined || v === null || v === "" || v === false || v === 0 || (Array.isArray(v) && v.length === 0) || (isObj(v) && Object.keys(v).length === 0);
function canonical(o: Obj, s: Shape): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(o)) {
    const inner = s.in?.[k], each = s.map?.[k];
    let w = v;
    if (inner && Array.isArray(v)) w = v.map((x) => (isObj(x) ? canonical(x, inner) : x));
    else if (inner && isObj(v)) w = canonical(v, inner);
    else if (each && isObj(v)) w = Object.fromEntries(Object.entries(v).map(([n, x]) => [n, isObj(x) ? canonical(x, each) : x]));
    // A message that was set is there even when everything in it is a default (5.7); a list, a map or a scalar is not.
    const set = isObj(v) && !each && !s.free?.includes(k);
    if (v !== undefined && (s.keep.includes(k) || s.free?.includes(k) || set || !isDefault(w))) out[k] = w;
  }
  return out;
}
/** The card as it is signed: no signatures, and no field at its default unless it is REQUIRED or `optional` and set (8.4.1). */
export function canonicalCardV1(card: Obj): Obj {
  return canonical(Object.fromEntries(Object.entries(card).filter(([k]) => k !== "signatures")), CARD);
}

// --- The card ----------------------------------------------------------------------------------------------------------

/**
 * What a scheme needs, by name, with the scopes: both kinds of key carry the read scope at least (../a2aCounterparty.ts
 * makes a supplier's with it alone). Named, never an empty list: 8.4.1 leaves an empty list out of the signed form but not
 * the name it was under, and a verifier that drops the emptied name too would read other bytes.
 */
const requirements = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj).map((r) => ({ schemes: Object.fromEntries(Object.entries(r).map(([name, scopes]) => [name, { list: Array.isArray(scopes) && scopes.length ? scopes : ["read"] }])) })) : []);
/** A 0.3 security scheme by its type, as 1.0's named member (4.5). Purser's are all HTTP bearer; another is a fault here. */
function scheme(v: unknown): Obj {
  if (!isObj(v) || v.type !== "http") throw new Error("a2a: this security scheme has no 1.0 shape here");
  return { httpAuthSecurityScheme: { scheme: v.scheme, description: v.description, ...(v.bearerFormat ? { bearerFormat: v.bearerFormat } : {}) } };
}

/** `push`: whether POST /v1/a2a really takes push notification configs on this deployment (./serve.ts). */
export function cardV1(card03: Obj, o: { push: boolean }): Obj {
  const caps = isObj(card03.capabilities) ? card03.capabilities : {};
  const endpoints = Array.isArray(card03.supportedInterfaces) ? card03.supportedInterfaces.filter(isObj).map((i) => i.url) : [];
  return canonicalCardV1({
    name: card03.name, description: card03.description,
    // The first is the one preferred (4.4.6, 8.3.1). The same two addresses speak both versions; A2A-Version says which.
    supportedInterfaces: ["1.0", "0.3"].flatMap((protocolVersion) => endpoints.map((url) => ({ url, protocolBinding: "JSONRPC", protocolVersion }))),
    provider: card03.provider, version: card03.version, documentationUrl: card03.documentationUrl, iconUrl: card03.iconUrl,
    capabilities: { streaming: false, pushNotifications: o.push, extendedAgentCard: card03.supportsAuthenticatedExtendedCard === true, extensions: caps.extensions },
    securitySchemes: Object.fromEntries(Object.entries(isObj(card03.securitySchemes) ? card03.securitySchemes : {}).map(([n, s]) => [n, scheme(s)])),
    securityRequirements: requirements(card03.security),
    defaultInputModes: card03.defaultInputModes, defaultOutputModes: card03.defaultOutputModes,
    skills: (Array.isArray(card03.skills) ? card03.skills.filter(isObj) : []).map((s) => ({
      id: s.id, name: s.name, description: s.description, tags: s.tags, examples: s.examples, inputModes: s.inputModes, outputModes: s.outputModes, securityRequirements: requirements(s.security),
    })),
  });
}
