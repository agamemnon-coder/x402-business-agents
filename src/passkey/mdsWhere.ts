// Where the FIDO Alliance's list (the Metadata Service's BLOB) and its signers' revocation lists are asked, for the
// runner (./mdsFeed.ts) and Purser Cloud (cloud/src/keyModelsFetch.ts). Nothing here fetches.

export const MDS_URL = "https://mds3.fidoalliance.org/";
/** Where MDS_URL sends its reader (a 301, seen 26 Dec 2026): the FIDO Alliance's own host, which gives the file. */
export const MDS_FILE_URL = "https://mds.fidoalliance.org/";
export const MDS_CRL_HOST = "crl.globalsign.com";
/** What an authenticator sends that names no model (many synced passkeys): a report about it is about nobody's kind of key. */
export const ZERO_AAGUID = "00000000-0000-0000-0000-000000000000";

/** The address a CRL is asked at: the one the certificate names, on the CA's own CRL host, over HTTPS. */
export function crlFetchUrl(named: string, host = MDS_CRL_HOST): string {
  let u: URL;
  try { u = new URL(named); } catch { throw new Error("a certificate of the signing chain names a CRL address that cannot be read"); }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.hostname !== host || u.port !== "" || u.username || u.password) throw new Error(`the signing chain names its CRL at ${u.hostname.slice(0, 80)}, not at ${host}: nothing is asked there`);
  return `https://${u.hostname}${u.pathname}`;
}
