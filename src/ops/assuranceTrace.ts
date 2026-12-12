// P01-015: traceability from each money invariant to its code, tests, CI job, release and runtime record. docs/
// assurance.md is the case as people read it (invariant, enforcing functions, tests, CI job, record); this reads its
// rows and adds what the table does not hold: for each enforcing file, the last commit that changed it and the first
// release tag that contains that commit (or "unreleased" when the latest release predates it). So a reader can tell,
// per control, whether the code it rests on has shipped, and in which release, and which record shows it running.
// Pure parsing here; the git answers come in through `git` (scripts/assurance-trace.ts runs git).

export interface TraceRow {
  invariant: string;
  enforced: { fn: string; file: string }[];
  tests: string[];
  ci_jobs: string[];
  records: string[];
}

export interface TracedFile { file: string; last_commit: string | null; release: string | null }
export interface Trace { schema: "purser.assurance-trace/v1"; latest_release: string | null; rows: (TraceRow & { files: TracedFile[]; shipped: boolean })[] }

const norm = (href: string) => {
  const parts: string[] = [];
  for (const p of `docs/${href.split("#")[0]}`.split("/")) { if (p === "..") parts.pop(); else if (p !== ".") parts.push(p); }
  return parts.join("/");
};

/** The rows of docs/assurance.md: one per invariant (a row starting "| **"). */
export function traceRows(doc: string): TraceRow[] {
  return doc.split("\n").filter((l) => l.startsWith("| **")).map((l) => {
    const cells = l.trim().slice(1, -1).split(" | ").map((c) => c.trim());
    const [inv, enforced, tests, ci, record] = cells as [string, string, string, string, string];
    return {
      invariant: /^\*\*(.+?)\*\*/.exec(inv)?.[1] ?? inv.slice(0, 120),
      enforced: [...enforced.matchAll(/\[`([A-Za-z_$][\w$]*)`\]\(([^)]+)\)/g)].map((m) => ({ fn: m[1]!, file: norm(m[2]!) })).filter((x, i, a) => a.findIndex((y) => y.fn === x.fn && y.file === x.file) === i),
      tests: [...new Set([...tests.matchAll(/\]\(([^)]+)\)/g)].map((m) => norm(m[1]!)))],
      ci_jobs: [...new Set([...ci.matchAll(/`([a-z0-9_-]+)`/g)].map((m) => m[1]!))],
      records: [...new Set([...record.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]!).filter((h) => !/^[a-z]+:/.test(h)).map(norm))],
    };
  });
}

export interface Git { lastCommit(file: string): string | null; firstTagContaining(commit: string): string | null; latestTag(): string | null }

/** The trace: each row with its files' last change and the release that shipped it. */
export function buildTrace(doc: string, git: Git): Trace {
  const latest = git.latestTag();
  const cache = new Map<string, TracedFile>();
  const fileOf = (file: string): TracedFile => {
    const hit = cache.get(file);
    if (hit) return hit;
    const last = git.lastCommit(file);
    const t: TracedFile = { file, last_commit: last, release: last ? git.firstTagContaining(last) : null };
    cache.set(file, t);
    return t;
  };
  return {
    schema: "purser.assurance-trace/v1", latest_release: latest,
    rows: traceRows(doc).map((r) => {
      const files = [...new Set(r.enforced.map((e) => e.file))].sort().map(fileOf);
      return { ...r, files, shipped: files.length > 0 && files.every((f) => f.release !== null) };
    }),
  };
}
