// The land mask the trust globe draws its dot-matrix continents from (4 December 2026, security-visuals).
// Source: Natural Earth 1:50m "land" polygons, v5.1.2 (public domain: https://www.naturalearthdata.com/about/terms-of-use/),
// rasterized here to a 0.5-degree equirectangular grid (720 x 360 cells, a cell is land when its centre is inside a
// land polygon, even-odd rule) and stored run-length encoded in land-mask.json beside this file. No texture, no
// copyrighted image: the globe is drawn from this mask alone.
//
//   curl -o ne_50m_land.geojson https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_50m_land.geojson
//   npx tsx scripts/security-visuals/land-mask.ts <path to ne_50m_land.geojson>
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const COLS = 720, ROWS = 360, STEP = 0.5;
const HERE = dirname(fileURLToPath(import.meta.url));
export const MASK_FILE = join(HERE, "land-mask.json");

type Ring = [number, number][];
interface Geo { features: { geometry: { type: string; coordinates: unknown } }[] }

/** Every ring of every polygon in the collection. */
function rings(geo: Geo): Ring[] {
  const out: Ring[] = [];
  for (const f of geo.features) {
    const g = f.geometry;
    if (g.type === "Polygon") out.push(...(g.coordinates as Ring[]));
    else if (g.type === "MultiPolygon") for (const p of g.coordinates as Ring[][]) out.push(...p);
  }
  return out;
}

/** Scanline rasterization: per row, the longitudes where an edge crosses the row's centre latitude, filled even-odd. */
export function rasterize(geo: Geo): Uint8Array {
  const grid = new Uint8Array(COLS * ROWS), rs = rings(geo);
  for (let r = 0; r < ROWS; r++) {
    const lat = 90 - (r + 0.5) * STEP, xs: number[] = [];
    for (const ring of rs) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, y1] = ring[j]!, [x2, y2] = ring[i]!;
      if ((y1 > lat) !== (y2 > lat)) xs.push(x1 + ((lat - y1) / (y2 - y1)) * (x2 - x1));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.ceil((xs[k]! + 180) / STEP - 0.5), c1 = Math.floor((xs[k + 1]! + 180) / STEP - 0.5);
      for (let c = Math.max(0, c0); c <= Math.min(COLS - 1, c1); c++) grid[r * COLS + c] = grid[r * COLS + c]! ^ 1;
    }
  }
  return grid;
}

/** Run-length encoding per row: run lengths in base 36, starting with water, joined by "," (rows by "|"). */
export function encode(grid: Uint8Array): string {
  const rows: string[] = [];
  for (let r = 0; r < ROWS; r++) {
    const runs: number[] = []; let cur = 0, n = 0;
    for (let c = 0; c < COLS; c++) { const v = grid[r * COLS + c]!; if (v === cur) n++; else { runs.push(n); cur = v; n = 1; } }
    runs.push(n); rows.push(runs.map((x) => x.toString(36)).join(","));
  }
  return rows.join("|");
}

export function decode(s: string): Uint8Array {
  const grid = new Uint8Array(COLS * ROWS);
  s.split("|").forEach((row, r) => { let c = 0, v = 0; for (const t of row.split(",")) { const n = parseInt(t, 36); if (v) grid.fill(1, r * COLS + c, r * COLS + c + n); c += n; v ^= 1; } });
  return grid;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const src = process.argv[2];
  if (!src) { console.error("usage: npx tsx scripts/security-visuals/land-mask.ts <ne_50m_land.geojson>"); process.exit(2); }
  const grid = rasterize(JSON.parse(readFileSync(src, "utf8")) as Geo);
  const rle = encode(grid);
  if (decode(rle).some((v, i) => v !== grid[i])) throw new Error("round trip failed");
  const land = grid.reduce((a, b) => a + b, 0);
  writeFileSync(MASK_FILE, JSON.stringify({
    source: "Natural Earth 1:50m land, v5.1.2 (public domain), nvkelso/natural-earth-vector geojson/ne_50m_land.geojson",
    grid: { cols: COLS, rows: ROWS, step_deg: STEP, origin: "north-west corner (90N, 180W); a cell is land when its centre is" },
    encoding: "rows north to south joined by '|'; each row run lengths in base 36 joined by ',', starting with water",
    rle,
  }) + "\n");
  console.log(`land-mask.json: ${land} of ${COLS * ROWS} cells land (${((100 * land) / (COLS * ROWS)).toFixed(1)}%), ${rle.length} bytes`);
}
