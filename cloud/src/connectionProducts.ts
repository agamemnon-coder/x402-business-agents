// One product, several entries in the list of connections (cloud/src/connections.ts): a file to download, a live link, the
// runner's own connector. A reader looks for "Xero", once. This says only which entries belong together (22 Dec 2026, the
// site's /connections); every state stays the catalogue's own, and an entry not named here is a product by itself. A page that
// groups by this shows the state of every entry in the group, the weakest one included (test/site-connections.test.ts).
export interface ConnectionProduct { id: string; name: string; /** Ids of the catalogue, a file to download first. */ ids: readonly string[] }
export const CONNECTION_PRODUCTS: readonly ConnectionProduct[] = [
  { id: "exact", name: "Exact Online", ids: ["exact-csv", "exact"] },
  { id: "xero", name: "Xero", ids: ["xero-csv", "xero", "xero-runner"] },
  { id: "quickbooks", name: "QuickBooks Online", ids: ["quickbooks-csv", "quickbooks", "quickbooks-runner"] },
  { id: "peppol", name: "Peppol invoices", ids: ["peppol-ubl", "peppol-network"] },
];
