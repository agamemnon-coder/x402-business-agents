// The Cryptography Bill of Materials: CycloneDX 1.6, one cryptographic-asset component per asset the scan found,
// with its algorithm (or protocol) properties, OID, every file and line that uses it, and its post-quantum status.
// Deterministic: the serial number is derived from the content, so the same tree gives the same file byte for byte.

import { createHash } from "node:crypto";
import { CATALOGUE } from "./catalogue.js";
import type { AssetReadiness } from "./readiness.js";
import type { ScanResult } from "./scan.js";

export const TOOL = { name: "purser-pq-scan", version: "0.1.0" } as const;

export interface CbomOptions {
  /** The scanned component's name and version (default: the directory's name, no version). */
  component?: { name: string; version?: string };
}

export function buildCbom(scan: ScanResult, assets: readonly AssetReadiness[], o: CbomOptions = {}): Record<string, unknown> {
  const status = new Map(assets.map((a) => [a.ref, a]));
  const name = o.component?.name ?? (scan.root.split(/[/\\]/).pop() || "repository");
  const components = CATALOGUE.filter((a) => scan.occurrences.has(a.ref)).map((a) => {
    const r = status.get(a.ref)!;
    return {
      type: "cryptographic-asset",
      "bom-ref": a.ref,
      name: a.name,
      cryptoProperties: {
        assetType: a.protocol ? "protocol" : "algorithm",
        ...(a.algorithm ? { algorithmProperties: { ...a.algorithm, executionEnvironment: "software-plain-ram", implementationPlatform: "generic", certificationLevel: ["none"] } } : {}),
        ...(a.protocol ? { protocolProperties: { type: a.protocol.type, version: a.protocol.version } } : {}),
        ...(a.oid ? { oid: a.oid } : {}),
      },
      evidence: { occurrences: scan.occurrences.get(a.ref)!.map((x) => ({ location: x.location, line: x.line })) },
      properties: [
        { name: "purser-pq-scan:status", value: r.status },
        { name: "purser-pq-scan:quantum", value: a.quantum },
        ...(r.nistIr8547 ? [{ name: "purser-pq-scan:nist-ir-8547", value: `${r.nistIr8547.deprecatedFrom ? `deprecated from ${r.nistIr8547.deprecatedFrom}, ` : ""}disallowed from ${r.nistIr8547.disallowedFrom}` }] : []),
        ...(r.target ? [{ name: "purser-pq-scan:target", value: r.target }] : []),
      ],
    };
  });
  const body = {
    bomFormat: "CycloneDX",
    specVersion: "1.6",
    version: 1,
    metadata: {
      component: { type: "application", "bom-ref": "scanned-component", name, ...(o.component?.version ? { version: o.component.version } : {}) },
      tools: { components: [{ type: "application", name: TOOL.name, version: TOOL.version }] },
      properties: [{ name: "purser-pq-scan:roots", value: scan.config.roots.join(", ") }],
    },
    components,
    dependencies: [{ ref: "scanned-component", dependsOn: components.map((c) => c["bom-ref"]) }],
  };
  const h = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const { bomFormat, specVersion, ...rest } = body;
  return { bomFormat, specVersion, serialNumber: `urn:uuid:${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`, ...rest };
}
