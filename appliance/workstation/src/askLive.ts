/**
 * Ask Purser's second generation on the real machine (./askService.ts): the vault's notes through the brain's recall,
 * Claude through the proxied HTTP client with the sealed key (only for questions the router let out), Local AI through
 * llama-server on 127.0.0.1, the history and the model records in the owner's sealed home.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { PROPOSE_RULE, localStream } from "./askLocal.js";
import { askCalls } from "./askService.js";
import { historyStore } from "./askHistory.js";
import { modelRecords } from "./localModels.js";
import { API, buildAsk, CREDENTIAL, parseAnswer, VERSION, type Http } from "./claude.js";
import { credential } from "./io.js";
import { isPrivate, untrustedSource } from "./kbGuard.js";
import { MODELS, localChat } from "./llm.js";
import { notesForModel } from "./brain/forModel.js";
import { minimiseModelBody } from "../../../src/lib/modelMinimise.js";
import { recall } from "./brain/memory.js";
import type { Note } from "./kb.js";
import type { Role } from "./config.js";

const HOME = homedir();
export const ASK_PATHS = {
  history: join(HOME, ".local/share/purser/ask-history.json"),
  historyKey: join(HOME, ".config/purser/ask-history.key"),
  models: join(HOME, ".local/share/purser/local-models.json"),
  weights: "/var/lib/purser-llm/models",
};

const active = (unit: string) => spawnSync("systemctl", ["is-active", unit], { encoding: "utf8", timeout: 10_000 }).stdout?.trim() === "active";

export function liveAskCalls(o: {
  role: () => Role; notes: () => readonly Note[]; vault: string; noteKey: string; http: Http;
  model: () => string; state: () => Promise<unknown>; budget: () => { ok: true } | { ok: false; reason: string };
}) {
  return askCalls({
    role: o.role, now: () => new Date(),
    recall: (q) => {
      const all = o.notes(), now = new Date();
      // What a remote model may read: the brain's own choice for models (never private, never superseded, marked).
      const pub = notesForModel(all, q, { now, vault: o.vault, keyFile: o.noteKey, limit: 6 }).map((n) => ({ ...n, private: false }));
      // Private notes among the closest ones: they make the question private, and only Local AI reads them.
      const byPath = new Map(all.map((n) => [n.path, n]));
      const priv = recall(all, q, { now, limit: 6 }).map((h) => byPath.get(h.path)).filter((n): n is Note => !!n && isPrivate(n.path, n.frontmatter)).map((n) => ({ id: n.path, text: n.body, private: true, untrusted: untrustedSource(n.frontmatter) }));
      return [...priv, ...pub];
    },
    state: o.state,
    claude: {
      ready: () => credential(CREDENTIAL) !== null,
      model: () => { try { return o.model(); } catch { return "Claude"; } },
      answer: async (question, notes) => {
        const key = credential(CREDENTIAL); if (!key) return { ok: false, text: "No Claude key is sealed (Settings, Claude)." };
        const body = JSON.parse(buildAsk({ question, model: o.model(), state: await o.state(), notes }, [key])) as { system: string };
        body.system = `${body.system}\n${PROPOSE_RULE}`;
        // buildAsk minimised the body already; again here, so nothing added on this side goes unminimised (X-591-019).
        const r = await o.http({ method: "POST", url: `${API}/v1/messages`, headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": VERSION }, body: JSON.stringify(minimiseModelBody(body)) }).catch((e: Error) => ({ status: 0, body: e.message }));
        const a = parseAnswer(r.status, r.body, notes, [key]);
        return { ok: a.ok, text: a.text };
      },
    },
    local: {
      dir: ASK_PATHS.weights,
      model: () => MODELS.find((m) => active(`purser-llm-proxy@${m.id}.socket`) || active(`purser-llm@${m.id}.service`)) ?? null,
      running: (id) => active(`purser-llm@${id}.service`),
      meminfo: () => { try { return readFileSync("/proc/meminfo", "utf8"); } catch { return ""; } },
      stream: (messages, onText) => localStream(messages, onText),
      chat: async (prompt) => { const r = await localChat({ messages: [{ role: "user", content: prompt }], max_tokens: 256 }); return { tokens: r.tokens, perSecond: r.perSecond }; },
    },
    budget: o.budget,
    history: historyStore({ file: ASK_PATHS.history, keyFile: ASK_PATHS.historyKey }),
    records: modelRecords(ASK_PATHS.models),
  });
}
