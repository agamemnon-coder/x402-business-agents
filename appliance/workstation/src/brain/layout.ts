// Purser Brain's arrangements: where each note sits in one view. Pure and deterministic (the same notes, in any order,
// give the same picture), in a frame of -1..1 on both axes; the page scales it to the screen. Five forms:
//   wheel    time runs round the circle (a spoke per month, or year or week), each group (space, author, ...) a ring;
//            the undated wait in their own sector;
//   spheres  each group a sphere, sized by its notes, the notes packed inside on a golden-angle spiral;
//   bars     a column per time bucket, its notes stacked, so the busy months stand out;
//   grid     every note in one square grid, ordered by group, then date;
//   stream   time left to right, a lane per group;
//   clusters a cell per group (down) and time bucket (across), its notes packed inside: where each space was busy.
// Size: by links (both ways), by words, or all equal. Colour is a key the page maps to its palette.

import type { BrainNote } from "./model.js";

export type Form = "wheel" | "spheres" | "bars" | "grid" | "stream" | "clusters";
export type GroupBy = "space" | "author" | "status" | "kind" | "confidence";
export interface LayoutOptions { form: Form; colour: GroupBy; size: "links" | "words" | "equal"; time: "month" | "year" | "week"; group: GroupBy }
export interface Point { id: string; x: number; y: number; r: number; colour: string; group: string; faded: boolean }
export interface Label { text: string; x: number; y: number; kind: "time" | "group" | "axis" }
export interface Layout { points: Point[]; labels: Label[]; groups: { name: string; count: number }[]; buckets: string[] }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const UNDATED = "undated";
const clamp = (v: number) => Math.max(-1, Math.min(1, v));
/** FNV-1a over the id: a stable 0..1 for jitter, so no layout uses Math.random. */
export function unit(id: string, salt = 0): number {
  let h = 0x811c9dc5 ^ salt;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0) / 0x100000000;
}

function bucketOf(date: string | null, time: LayoutOptions["time"]): string {
  if (!date) return UNDATED;
  if (time === "year") return date.slice(0, 4);
  if (time === "month") return date.slice(0, 7);
  const d = new Date(`${date}T00:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - day * 86_400_000).toISOString().slice(0, 10);
}
export function bucketLabel(b: string, time: LayoutOptions["time"]): string {
  if (b === UNDATED) return UNDATED;
  if (time === "month") return `${MONTHS[Number(b.slice(5, 7)) - 1]} ${b.slice(0, 4)}`;
  return b;
}
const groupOf = (n: BrainNote, g: GroupBy): string => String(n[g]);

export function layout(input: readonly BrainNote[], o: LayoutOptions): Layout {
  const notes = [...input].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const counts = new Map<string, number>();
  for (const n of notes) counts.set(groupOf(n, o.group), (counts.get(groupOf(n, o.group)) ?? 0) + 1);
  const groups = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([name, count]) => ({ name, count }));
  const gi = new Map(groups.map((g, i) => [g.name, i]));
  const dated = [...new Set(notes.map((n) => bucketOf(n.date, o.time)).filter((b) => b !== UNDATED))].sort();
  const buckets = notes.some((n) => !n.date) ? [...dated, UNDATED] : dated;
  const bi = new Map(buckets.map((b, i) => [b, i]));
  const maxDeg = Math.max(1, ...notes.map((n) => n.links.length + n.backlinks));
  const maxWords = Math.max(1, ...notes.map((n) => n.words));
  const radius = (n: BrainNote) => o.size === "equal" ? 0.006 : 0.004 + 0.016 * Math.sqrt((o.size === "links" ? n.links.length + n.backlinks : n.words) / (o.size === "links" ? maxDeg : maxWords));
  const point = (n: BrainNote, x: number, y: number): Point => ({ id: n.id, x: clamp(x), y: clamp(y), r: radius(n), colour: groupOf(n, o.colour), group: groupOf(n, o.group), faded: n.status !== "current" });
  const labels: Label[] = [];
  const points: Point[] = [];
  const G = Math.max(1, groups.length), B = Math.max(1, buckets.length);
  /** Along a straight axis at most about a dozen time labels fit: every step-th bucket, and always the last. */
  const step = Math.max(1, Math.ceil(B / 12));
  // Every step-th bucket, and the last one only when it does not crowd the one before it.
  const shown = (i: number) => i % step === 0 || (i === B - 1 && (B - 1) % step > step / 2);

  if (o.form === "wheel") {
    for (const n of notes) {
      const b = bi.get(bucketOf(n.date, o.time))!, g = gi.get(groupOf(n, o.group))!;
      const theta = ((b + 0.08 + 0.84 * unit(n.id, 1)) / B) * 2 * Math.PI;
      const r = 0.2 + 0.72 * ((g + 0.1 + 0.8 * unit(n.id, 2)) / G);
      points.push(point(n, r * Math.sin(theta), -r * Math.cos(theta)));
    }
    buckets.forEach((b, i) => { const t = ((i + 0.5) / B) * 2 * Math.PI; labels.push({ text: bucketLabel(b, o.time), x: 0.97 * Math.sin(t), y: -0.97 * Math.cos(t), kind: "time" }); });
    groups.forEach((g, i) => labels.push({ text: g.name, x: 0, y: -(0.2 + 0.72 * ((i + 0.5) / G)), kind: "group" }));
  } else if (o.form === "spheres") {
    const total = notes.length || 1;
    const centre = groups.map((g, i) => {
      const t = (i / G) * 2 * Math.PI;
      const ring = G === 1 ? 0 : 0.55;
      return { x: ring * Math.cos(t), y: ring * Math.sin(t), r: Math.min(0.42, 0.12 + 0.5 * Math.sqrt(g.count / total)) };
    });
    const seen = new Map<string, number>();
    for (const n of notes) {
      const g = gi.get(groupOf(n, o.group))!, k = seen.get(groupOf(n, o.group)) ?? 0;
      seen.set(groupOf(n, o.group), k + 1);
      const c = centre[g]!, count = groups[g]!.count;
      const rr = c.r * Math.sqrt((k + 0.5) / count), t = k * 2.399963229728653;
      points.push(point(n, c.x + rr * Math.cos(t), c.y + rr * Math.sin(t)));
    }
    groups.forEach((g, i) => labels.push({ text: `${g.name} · ${g.count}`, x: centre[i]!.x, y: centre[i]!.y - centre[i]!.r - 0.04, kind: "group" }));
  } else if (o.form === "bars") {
    const per = new Map<string, BrainNote[]>();
    for (const n of notes) { const b = bucketOf(n.date, o.time); per.set(b, [...(per.get(b) ?? []), n]); }
    const max = Math.max(1, ...[...per.values()].map((x) => x.length));
    for (const [b, ns] of per) {
      const x = -0.9 + 1.8 * ((bi.get(b)! + 0.5) / B);
      ns.sort((a, c) => gi.get(groupOf(a, o.group))! - gi.get(groupOf(c, o.group))! || (a.id < c.id ? -1 : 1))
        .forEach((n, k) => points.push(point(n, x + (unit(n.id, 3) - 0.5) * (1.4 / B), 0.9 - 1.75 * ((k + 0.5) / max))));
    }
    buckets.forEach((b, i) => { if (shown(i)) labels.push({ text: bucketLabel(b, o.time), x: -0.9 + 1.8 * ((i + 0.5) / B), y: 0.97, kind: "time" }); });
  } else if (o.form === "grid") {
    const side = Math.max(1, Math.ceil(Math.sqrt(notes.length)));
    [...notes].sort((a, b) => gi.get(groupOf(a, o.group))! - gi.get(groupOf(b, o.group))! || (a.date ?? "9999").localeCompare(b.date ?? "9999") || (a.id < b.id ? -1 : 1))
      .forEach((n, k) => points.push(point(n, -0.9 + 1.8 * ((k % side) + 0.5) / side, -0.9 + 1.8 * (Math.floor(k / side) + 0.5) / side)));
  } else if (o.form === "clusters") {
    const cellW = 1.8 / B, cellH = 1.8 / G;
    const per = new Map<string, number>();
    for (const n of notes) { const k = `${gi.get(groupOf(n, o.group))}:${bi.get(bucketOf(n.date, o.time))}`; per.set(k, (per.get(k) ?? 0) + 1); }
    const seen = new Map<string, number>();
    for (const n of notes) {
      const g = gi.get(groupOf(n, o.group))!, b = bi.get(bucketOf(n.date, o.time))!, k = `${g}:${b}`;
      const i = seen.get(k) ?? 0; seen.set(k, i + 1);
      // A square-ish pack inside the cell, with a margin, so each cell reads as one block of points.
      const count = per.get(k)!, cols = Math.max(1, Math.ceil(Math.sqrt(count * (cellW / cellH)))), rows = Math.max(1, Math.ceil(count / cols));
      const cx = -0.9 + cellW * (b + 0.1 + 0.8 * (((i % cols) + 0.5 + (unit(n.id, 6) - 0.5) * 0.6) / cols));
      const cy = -0.9 + cellH * (g + 0.12 + 0.76 * ((Math.floor(i / cols) + 0.5 + (unit(n.id, 7) - 0.5) * 0.6) / rows));
      points.push(point(n, cx, cy));
    }
    buckets.forEach((b, i) => { if (shown(i)) labels.push({ text: bucketLabel(b, o.time), x: -0.9 + cellW * (i + 0.5), y: 0.97, kind: "time" }); });
    groups.forEach((g, i) => labels.push({ text: g.name, x: -0.98, y: -0.9 + cellH * (i + 0.5), kind: "group" }));
  } else {
    for (const n of notes) {
      const b = bi.get(bucketOf(n.date, o.time))!, g = gi.get(groupOf(n, o.group))!;
      points.push(point(n, -0.9 + 1.8 * ((b + 0.1 + 0.8 * unit(n.id, 4)) / B), -0.9 + 1.8 * ((g + 0.15 + 0.7 * unit(n.id, 5)) / G)));
    }
    buckets.forEach((b, i) => { if (shown(i)) labels.push({ text: bucketLabel(b, o.time), x: -0.9 + 1.8 * ((i + 0.5) / B), y: 0.97, kind: "time" }); });
    groups.forEach((g, i) => labels.push({ text: g.name, x: -0.98, y: -0.9 + 1.8 * ((i + 0.5) / G), kind: "group" }));
  }
  return { points, labels, groups, buckets };
}
