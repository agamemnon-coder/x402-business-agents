// The picture in Azure (infra/azure/services/monitor-board/), put together as monitor.bicep does, and its queries asked of rows in the
// stand-in for Kusto (./kql.ts). What Azure draws of it is not here, and neither is Azure.
import { readdirSync, readFileSync } from "node:fs";
import { kql, type Row } from "./kql.js";

export const BOARD = "infra/azure/services/monitor-board";
export type Lang = "en" | "nl";
export const WORDS = JSON.parse(readFileSync(`${BOARD}/words.json`, "utf8")) as Record<Lang, Record<string, string>>;
export const QUERIES: Record<string, string> = Object.fromEntries(readdirSync(BOARD).filter((f) => f.endsWith(".kql")).map((f) => [f.slice(0, -4), readFileSync(`${BOARD}/${f}`, "utf8")]));
export const PAGE = readFileSync(`${BOARD}/page.json`, "utf8");
const filled = (text: string, names: Record<string, string>): string => Object.entries(names).reduce((t, [k, v]) => t.replaceAll(`@@${k}@@`, v), text);

export interface Item {
  type: number; name: string; customWidth?: string; conditionalVisibility?: { parameterName: string; comparison: string; value: string };
  content: { json?: string; items?: Item[]; links?: { linkLabel: string; subTarget: string }[]; query?: string; queryType?: number; title?: string; noDataMessage?: string; visualization?: string;
    crossComponentResources?: string[]; chartSettings?: { xAxis: string; yAxis: string[]; seriesLabelSettings: { seriesName: string; label: string; color: string }[] };
    gridSettings?: { formatters: Formatter[]; labelSettings: { columnId: string; label: string }[] }; tileSettings?: Record<string, unknown> };
}
export interface Formatter { columnMatch: string; formatter: number; formatOptions?: { thresholdsGrid?: { operator: string; thresholdValue: string | null; representation: string }[] } }
export const told = { workspace: "/made-up/workspace", group: "/made-up/group", budget: "yes", budget_amount: "300" };
export function board(lang: Lang, given: Partial<typeof told> = {}): { items: Item[]; fallbackResourceIds: string[] } {
  const asked = Object.fromEntries(Object.entries(QUERIES).map(([k, q]) => [k, JSON.stringify(q).slice(1, -1)]));
  return JSON.parse(filled(filled(PAGE, asked), { ...WORDS[lang], ...told, ...given })) as ReturnType<typeof board>;
}
/** Every item, those inside a group too. */
export const all = (items: readonly Item[]): Item[] => items.flatMap((i) => [i, ...all(i.content.items ?? [])]);

export interface Logs { /** The server's lines, each with its age in minutes. */ lines?: readonly (readonly [minutesAgo: number, line: string])[]; security?: readonly Row[]; job?: readonly (readonly [minutesAgo: number, line: string])[] }
const HEAD: Row = { TimeGenerated: null, At: null, Source: null, Event: null, RowId: null, Kind: null, Ip: null, Route: null, Status: null, Company: null, Actor: null, Detail: null, Line: null };
/** What a query of the picture answers at this moment, in this language. */
export function asks(name: string, logs: Logs, now: number, lang: Lang = "en"): Row[] {
  const row = (app: string) => ([ago, line]: readonly [number, string]): Row => ({ TimeGenerated: new Date(now - ago * 60_000), ContainerAppName: app, JobName: app ? "" : "purser-fraud-lab", Log: line, Stream: "stderr" });
  return kql(filled(QUERIES[name]!, WORDS[lang]), {
    ContainerAppConsoleLogs: [...(logs.lines ?? []).map(row("purser")), ...(logs.job ?? []).map(row(""))],
    PurserSecurity_CL: (logs.security ?? []).map((r) => ({ ...HEAD, ...r })),
  }, now);
}
