// Taint tracking for untrusted input (docs/security/agent-separation.md). Every value that comes from an outside party's
// text (an invoice's words or PDF, an email body, a webhook body) or from a model that read such text carries a tag
// naming where it came from. Code refuses to use a tagged value as a tool name, a URL, an account, an amount or a
// recipient (the sinks) unless a code-level rule releases it (src/agentSeparation/release.ts); a value derived from a
// tagged one is tagged too. Untrusted strings travel to a planner model only as opaque handles (Quarantine.handle):
// the model sees "{payee}", never the supplier's words, and only code puts the words back, at the very end, for display.
//
// The design follows the dual LLM pattern (Simon Willison, "The Dual LLM pattern for building AI assistants that can
// resist prompt injection", 25 April 2023) and CaMeL (Debenedetti et al., "Defeating Prompt Injections by Design",
// arXiv:2503.18813, 2025): a quarantined model reads untrusted text and has no tools; a privileged planner has tools and
// never sees untrusted text; capabilities on values, checked by code at each sink, decide what may flow where.
// Pure: no database, no Node modules.

/** Where an untrusted value came from. */
export type Origin = "invoice_text" | "invoice_pdf" | "email_body" | "webhook_body" | "model_output";
export const ORIGINS: readonly Origin[] = ["invoice_text", "invoice_pdf", "email_body", "webhook_body", "model_output"];

/** The places code refuses a tainted value unless a rule releases it. */
export type Sink = "tool_name" | "url" | "account" | "amount" | "recipient";
export const SINKS: readonly Sink[] = ["tool_name", "url", "account", "amount", "recipient"];

/**
 * A value with its taint. Only this module makes one (the constructor is private to it through `untrusted` and
 * `derive`), so a plain object that looks like one is not one, and `isTainted` cannot be fooled by a lookalike.
 */
export class Tainted<T> {
  readonly #origins: readonly Origin[];
  readonly #value: T;
  private constructor(value: T, origins: readonly Origin[]) {
    this.#value = value;
    this.#origins = Object.freeze([...new Set(origins)].sort());
    Object.freeze(this);
  }
  /** The origins, sorted and without repeats. */
  get origins(): readonly Origin[] { return this.#origins; }
  /**
   * The raw value, for code that computes on it (a parser, a comparison, a hash). What it computes from it is still
   * untrusted: wrap it with `derive`, or pass it through a release rule. Never use this to feed a sink.
   */
  peek(): T { return this.#value; }
  /** @internal */
  static make<T>(value: T, origins: readonly Origin[]): Tainted<T> { return new Tainted(value, origins); }
  toJSON(): never { throw new TaintRefusal("url", this.#origins, "a tainted value is never serialised as it is: hand over a handle"); }
  toString(): string { return "[tainted]"; }
}

/** A value from an outside party, tagged with where it came from. Tagging a tagged value adds the origin. */
export function untrusted<T>(value: T | Tainted<T>, origin: Origin): Tainted<T> {
  if (!(ORIGINS as readonly string[]).includes(origin)) throw new Error(`unknown origin: ${String(origin)}`);
  return value instanceof Tainted ? Tainted.make(value.peek() as T, [...value.origins, origin]) : Tainted.make(value, [origin]);
}

export const isTainted = (v: unknown): v is Tainted<unknown> => v instanceof Tainted;

/** The origins of a value: none for a clean one. */
export const originsOf = (v: unknown): readonly Origin[] => (v instanceof Tainted ? v.origins : []);

type Raw<A> = { [K in keyof A]: A[K] extends Tainted<infer U> ? U : A[K] };

/**
 * A value computed from others: tainted with every origin of every input, when any input is tainted; clean only when
 * all inputs are. Code never launders a value by computing on it.
 */
export function derive<A extends unknown[], R>(f: (...args: Raw<A>) => R, ...inputs: A): R | Tainted<R> {
  const origins = inputs.flatMap((x) => originsOf(x));
  const raw = inputs.map((x) => (x instanceof Tainted ? x.peek() : x)) as Raw<A>;
  const out = f(...raw);
  return origins.length ? Tainted.make(out, origins) : out;
}

/** The refusal at a sink: which sink, which origins, and why. Code catches it and holds; it never reaches a model. */
export class TaintRefusal extends Error {
  constructor(readonly sink: Sink, readonly origins: readonly Origin[], why?: string) {
    super(`taint: ${why ?? `a value from ${origins.join(", ") || "an outside party"} may not be used as ${sink.replace("_", " ")}`}`);
    this.name = "TaintRefusal";
  }
}

/** A handle as a planner sees it: braces around a short lower-case name, so a model can carry it and nothing else. */
export const HANDLE = /\{[a-z_]{1,24}(?:_\d{1,4})?\}/g;
const HANDLE_ONE = /^\{[a-z_]{1,24}(?:_\d{1,4})?\}$/;
export const isHandle = (s: unknown): s is string => typeof s === "string" && HANDLE_ONE.test(s);

/**
 * The one way a value reaches a sink. A tainted value is refused, and so is a handle (a planner's stand-in for one), and
 * so is any string that carries a handle inside it: what reaches a sink is code's, or released by a rule.
 */
export function atSink<T>(sink: Sink, v: T | Tainted<T>): T {
  if (v instanceof Tainted) throw new TaintRefusal(sink, v.origins);
  if (typeof v === "string" && (isHandle(v) || new RegExp(HANDLE.source).test(v))) throw new TaintRefusal(sink, ["model_output"], `a handle to an untrusted value may not be used as ${sink.replace("_", " ")}`);
  return v;
}

/**
 * The opaque handles of one run. Code puts each untrusted string in; a planner gets "{payee}" (or "{payee_2}" for a
 * second one of the same kind) in its place. `reveal` is for code that shows a person the words at the end; there is
 * no way for a planner to resolve a handle, and a handle at a sink is refused (atSink).
 */
export class Quarantine {
  readonly #values = new Map<string, Tainted<string>>();
  readonly #count = new Map<string, number>();

  handle(kind: string, v: Tainted<string>): string {
    if (!/^[a-z_]{1,24}$/.test(kind)) throw new Error(`a handle's kind is a short lower-case name: ${JSON.stringify(kind)}`);
    for (const [h, x] of this.#values) if (h.startsWith(`{${kind}`) && x.peek() === v.peek()) return h;
    const n = (this.#count.get(kind) ?? 0) + 1;
    this.#count.set(kind, n);
    const h = n === 1 ? `{${kind}}` : `{${kind}_${n}}`;
    this.#values.set(h, v);
    return h;
  }

  /** The tainted value behind a handle, or null: code compares and releases it, it never becomes clean here. */
  get(handle: string): Tainted<string> | null { return this.#values.get(handle) ?? null; }

  get handles(): string[] { return [...this.#values.keys()]; }

  /**
   * A planner's text with each handle replaced by its words, made inert (one line, no control or invisible characters,
   * at most `max` characters each), for a person to read. The result is display text: it is not fed to any model.
   */
  reveal(text: string, max = 120): string {
    return text.replace(HANDLE, (h) => {
      const v = this.#values.get(h);
      return v === undefined ? h : inertText(v.peek(), max);
    });
  }
}

/** One line, printable, short: how an outside party's words are shown to a person. */
export function inertText(s: string, max = 120): string {
  // A control character (a line break, a tab) is a space; a format or invisible character (bidi, zero width, tags) is
  // nothing; then one line of single spaces.
  const flat = s.normalize("NFKC").replace(/\p{Cc}/gu, " ").replace(/[\p{Cf}\p{Co}\p{Cn}\p{Variation_Selector}\u115f\u1160\u3164\uffa0]/gu, "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
