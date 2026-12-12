// Purser Brain, the vector space (appliance/workstation/src/brain/embed.ts): local embeddings (hashed TF-IDF, 512-d,
// unit length), PCA to 3-D, spherical k-means and nearest neighbours. Notes on one subject sit closer than notes on
// another; two subjects fall into two clusters named by their words; the same notes give the same picture.
import { describe, expect, it } from "vitest";
import { closest, cosine, DIM, embed, space, terms } from "../appliance/workstation/src/brain/embed.js";

const pay = ["Payout to the supplier failed; the bank returned the payout and the invoice went to a person.", "The supplier payout was submitted; the bank confirmed the payout for the invoice.", "Invoice payout: the bank account of the supplier changed, payout held for the CFO.", "A second payout to the same supplier for the same invoice was refused by the bank check."];
const sec = ["Sentinel raised a finding: USBGuard blocked six devices on the laptop port.", "The guard pass found the firewall zone changed outside Purser; the laptop restored it.", "Secure Boot and the TPM measured the laptop boot; Sentinel found no finding.", "USBGuard on the laptop blocked an unknown device; the guard raised a finding."];
const docs = [...pay.map((t, i) => ({ id: `pay${i}`, text: t })), ...sec.map((t, i) => ({ id: `sec${i}`, text: t }))];

describe("the brain's vector space", () => {
  it("embeds each note as a unit vector in 512 dimensions", () => {
    const { vecs } = embed(docs);
    expect(vecs).toHaveLength(8);
    for (const v of vecs) { expect(v.length).toBe(DIM); expect(Math.abs(cosine(v, v) - 1)).toBeLessThan(1e-5); }
  });

  it("notes on one subject are closer than notes on another", () => {
    const { vecs } = embed(docs);
    const within = cosine(vecs[0]!, vecs[1]!), across = cosine(vecs[0]!, vecs[4]!);
    expect(within).toBeGreaterThan(across + 0.1);
    expect(closest(docs, "pay0", 3).map((x) => x.id).every((id) => id.startsWith("pay"))).toBe(true);
  });

  it("two subjects, two clusters, each named by its own words", () => {
    const s = space(docs, { k: 2 });
    const c0 = s.points.filter((p) => p.id.startsWith("pay")).map((p) => p.cluster), c1 = s.points.filter((p) => p.id.startsWith("sec")).map((p) => p.cluster);
    expect(new Set(c0).size).toBe(1); expect(new Set(c1).size).toBe(1); expect(c0[0]).not.toBe(c1[0]);
    const words = s.clusters.map((c) => c.terms.join(" "));
    expect(words.some((w) => /payout|supplier|bank|invoice/.test(w))).toBe(true);
    expect(words.some((w) => /laptop|guard|finding|usbguard|sentinel/.test(w))).toBe(true);
  });

  it("places every note in 3-D within [-1, 1], with the variance each axis explains", () => {
    const s = space(docs, { k: 2 });
    for (const p of s.points) for (const c of [p.x, p.y, p.z]) expect(Math.abs(c)).toBeLessThanOrEqual(1 + 1e-9);
    expect(s.variance[0]).toBeGreaterThan(s.variance[2]);
    expect(s.variance.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1 + 1e-6);
    expect(s.method).toMatch(/512-d hashed TF-IDF · PCA to 3-D/);
  });

  it("the same notes give the same picture; neighbours are unique pairs of other notes", () => {
    expect(JSON.stringify(space(docs))).toBe(JSON.stringify(space(docs)));
    const s = space(docs);
    const keys = s.neighbours.map(([a, b]) => [a, b].sort().join("|"));
    expect(new Set(keys).size).toBe(keys.length);
    for (const [a, b] of s.neighbours) expect(a).not.toBe(b);
  });

  it("drops stop words, numbers and code, keeps word pairs", () => {
    const t = terms("The payout of 1200 to the supplier ```secret()``` [[Runbooks/Guard]]");
    expect(t).not.toContain("the"); expect(t).not.toContain("1200"); expect(t.join(" ")).not.toContain("secret");
    expect(t).toContain("payout supplier");
  });

  it("an empty vault is an empty space, not an error", () => {
    expect(space([])).toMatchObject({ points: [], clusters: [], neighbours: [] });
  });
});
