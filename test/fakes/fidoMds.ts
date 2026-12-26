// The FIDO Alliance's Metadata Service and its signers' CRL host, as Purser asks them (src/passkey/mdsFeed.ts,
// cloud/src/keyModelsFetch.ts): a BLOB signed by a key made for the test's run, a CA's revocation list, and the redirect
// the real service answers with. No network.
import { MDS_FILE_URL, MDS_URL } from "../../src/passkey/mdsWhere.js";
import { mdsBlob, mdsCrl, mdsEntryFor, mdsSigner, type MdsSigner } from "../support/mds.js";

export const CRL_AT = "http://crl.globalsign.com/test-mds.crl";
export const fidoSigner = (crlUri = CRL_AT): MdsSigner => mdsSigner({ crlUri });

export interface FidoSays {
  no?: number; nextUpdate?: string; now?: Date;
  /** The models of the list, and those of them reported REVOKED. */
  models?: string[]; revoked?: string[];
  /** Instead of the BLOB, or of the revocation list, or of the redirect's address. */
  jws?: string; crl?: Uint8Array; to?: string;
}

/** What it answers, and every address it was asked. */
export function fidoService(s: MdsSigner, o: FidoSays = {}): { asked: string[]; fetchFn: (url: string, init: RequestInit) => Promise<Response> } {
  const asked: string[] = [];
  const day = (n: number) => new Date((o.now ?? new Date()).getTime() + n * 86_400_000);
  const jws = o.jws ?? mdsBlob(s, { no: o.no ?? 10, nextUpdate: o.nextUpdate ?? day(20).toISOString().slice(0, 10),
    entries: (o.models ?? []).map((a) => mdsEntryFor(a, [], (o.revoked ?? []).includes(a) ? [{ status: "REVOKED", effectiveDate: "2026-12-20" }] : undefined, `Key model ${a.slice(0, 2)}`)) });
  return { asked, fetchFn: async (url, init) => {
    asked.push(url);
    if (init.redirect !== "manual") throw new Error("a redirect would be followed anywhere");
    if (url === MDS_URL) return new Response(null, { status: 301, headers: { location: o.to ?? MDS_FILE_URL } });
    if (url === MDS_FILE_URL) return new Response(jws);
    if (url === CRL_AT.replace("http:", "https:")) return new Response(Buffer.from(o.crl ?? mdsCrl(s.root, { thisUpdate: day(-5), nextUpdate: day(100) })));
    return new Response("no", { status: 404 });
  } };
}
