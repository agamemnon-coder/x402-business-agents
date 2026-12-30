// A stand-in for the PostgreSQL that keeps the copy of the audit logs (cloud/node-host/azure/auditCopy.ts), on this machine's
// own address, with TLS and PostgreSQL's messages as the real one sends them (test/fixtures/postgres-16-audit-copy.json holds
// some of those). It keeps the rows by the rules of auditCopySql.ts; test/node-host-azure-audit-copy-postgres.test.ts holds the
// real ones to the same. A test can put anything in the place of an answer.
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { createSecureContext, TLSSocket } from "node:tls";
import { ADD, NEWEST, RIGHTS } from "../../cloud/node-host/azure/auditCopySql.js";
import type { Cert } from "./pgCert.js";

const i32 = (n: number): Buffer => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const i16 = (n: number): Buffer => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
export const msg = (type: string, body: Buffer | string = ""): Buffer => { const b = typeof body === "string" ? Buffer.from(body) : body; return Buffer.concat([Buffer.from(type), i32(b.length + 4), b]); };
export const row = (...values: (string | null)[]): Buffer => msg("D", Buffer.concat([i16(values.length), ...values.flatMap((v) => (v === null ? [i32(-1)] : [i32(Buffer.byteLength(v)), Buffer.from(v)]))]));
export const refused = (code: string): Buffer => msg("E", `SERROR\0VERROR\0C${code}\0Mmade up, and it repeats a value\0\0`);
export const asks = (how: number): Buffer => msg("R", i32(how));
export const READY = msg("Z", "I"), PARSED = msg("1"), BOUND = msg("2");
export const did = (what: string): Buffer => msg("C", `${what}\0`);

export interface Asked { sql: string; values: string[] }
interface Row { restart: number; seq: number; prev: string; hash: string }

export class FakeAuditPg {
  readonly chain = new Map<string, Row[]>();
  readonly accepted = new Map<string, { restart: number; seq: number; hash: string }[]>();
  /** What was asked, each question's statements; and every byte that came before TLS. */
  readonly asked: Asked[][] = [];
  readonly before: Buffer[] = [];
  readonly started: Record<string, string>[] = [];
  readonly tokens: string[] = [];
  /** false: it takes the connection and never says a word. */
  answers = true;
  /** What it answers to the wish for TLS. */
  tls: Buffer = Buffer.from("S");
  /** The newest TLS it speaks. */
  version: "TLSv1.2" | "TLSv1.3" = "TLSv1.3";
  /** What it says first at the sign-in, and once it has the token. */
  how: Buffer = asks(3);
  welcome: Buffer = Buffer.concat([asks(0), msg("S", "server_version\0" + "16.0\0"), msg("K", Buffer.alloc(8, 1)), READY]);
  rights: [string, string] = ["false", "6"];
  /** Another answer in the place of its own; null: none at all. What was asked is only done when `own` is called. */
  instead: ((asked: Asked[], own: () => Buffer) => Buffer | null) | null = null;
  private readonly open = new Set<Socket>();
  private latest: Socket | null = null;
  private constructor(private readonly server: Server, private readonly cert: Cert) {}

  static async start(cert: Cert): Promise<FakeAuditPg> {
    const server = createServer(), fake = new FakeAuditPg(server, cert);
    server.on("connection", (s) => { fake.open.add(s); s.on("error", () => undefined); s.on("close", () => { fake.open.delete(s); }); fake.meet(s); });
    await new Promise<void>((ok) => { server.listen(0, "127.0.0.1", ok); });
    return fake;
  }
  get port(): number { return (this.server.address() as AddressInfo).port; }
  get connections(): number { return this.open.size; }
  /** Something on the newest connection that nobody asked for. */
  say(b: Buffer): void { this.latest!.write(b); }
  /** Every connection ends, as after a restart of the server. */
  cut(): void { for (const s of this.open) s.destroy(); }
  async stop(): Promise<void> { this.cut(); await new Promise<void>((ok) => { this.server.close(() => { ok(); }); }); }
  newest(company: string): { restart: number; seq: number; hash: string } {
    const a = this.accepted.get(company)?.at(-1) ?? { restart: 0, seq: 0, hash: "0".repeat(64) }, c = this.chain.get(company)?.filter((r) => r.restart === a.restart).at(-1);
    return c ? { restart: c.restart, seq: c.seq, hash: c.hash } : a;
  }

  private meet(raw: Socket): void {
    raw.once("data", (b: Buffer) => {
      this.before.push(b);
      if (!this.answers) return;
      raw.write(this.tls);
      if (this.tls.toString() !== "S") return;
      const s = new TLSSocket(raw, { isServer: true, secureContext: createSecureContext({ ...this.cert, minVersion: this.version, maxVersion: this.version }) });
      s.on("error", () => undefined);
      this.latest = s;
      let had = Buffer.alloc(0), begun = false, steps: Asked[] = [], sql = "";
      s.on("data", (d: Buffer) => {
        had = Buffer.concat([had, d]);
        for (;;) {
          if (!begun) {
            if (had.length < 4 || had.length < had.readInt32BE(0)) return;
            const n = had.readInt32BE(0), words = had.toString("utf8", 8, n).split("\0");
            this.started.push(Object.fromEntries(Array.from({ length: Math.floor(words.length / 2) }, (_, i) => [words[2 * i]!, words[2 * i + 1]!]).filter(([k]) => k)) as Record<string, string>);
            had = had.subarray(n);
            begun = true;
            s.write(this.how);
            continue;
          }
          if (had.length < 5 || had.length < had.readInt32BE(1) + 1) return;
          const type = String.fromCharCode(had[0]!), body = had.subarray(5, had.readInt32BE(1) + 1);
          had = had.subarray(had.readInt32BE(1) + 1);
          if (type === "p") { this.tokens.push(body.toString("utf8", 0, body.length - 1)); s.write(this.welcome); }
          else if (type === "P") sql = body.toString("utf8", 1, body.indexOf(0, 1));
          else if (type === "B") {
            const values: string[] = [];
            // Two empty names, no formats, how many values; then each value's length and the value.
            for (let i = body.readInt16BE(4), at = 6; i > 0; i--) { const n = body.readInt32BE(at); values.push(body.toString("utf8", at + 4, at + 4 + n)); at += 4 + n; }
            steps.push({ sql, values });
          } else if (type === "S") {
            const asked = steps, own = () => this.own(asked), answer = this.instead ? this.instead(asked, own) : own();
            this.asked.push(steps);
            steps = [];
            if (answer) s.write(answer);
          }
        }
      });
    });
  }

  private own(steps: Asked[]): Buffer {
    const out: Buffer[] = [], added: [string, Row][] = [];
    let before = "";
    for (const { sql, values } of steps) {
      if (sql !== before) out.push(PARSED);
      before = sql;
      out.push(BOUND);
      const [company = "", restart, seq, prev = "", hash = ""] = values;
      if (sql === RIGHTS) out.push(row(...this.rights), did("SELECT 1"));
      else if (sql === NEWEST) { const n = this.newest(company); out.push(row(company, String(n.restart), String(n.seq), n.hash), did("SELECT 1")); }
      else if (sql === ADD) {
        const n = added.length ? { restart: added.at(-1)![1].restart, seq: added.at(-1)![1].seq, hash: added.at(-1)![1].hash } : this.newest(company);
        if (Number(restart) !== n.restart || Number(seq) !== n.seq + 1 || prev !== n.hash) return Buffer.concat([...out, refused("PU001"), READY]);
        added.push([company, { restart: Number(restart), seq: Number(seq), prev, hash }]);
        out.push(did("INSERT 0 1"));
      } else return Buffer.concat([...out.slice(0, -2), refused("42601"), READY]);
    }
    for (const [company, r] of added) this.chain.set(company, [...(this.chain.get(company) ?? []), r]);
    return Buffer.concat([...out, READY]);
  }
}
