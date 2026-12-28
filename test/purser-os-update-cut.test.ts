// P07-011, P07-007: an update cut off at every step leaves a system that starts. The image's own transfer files
// (appliance/mkosi.extra/usr/lib/sysupdate.d) are given to systemd's own systemd-sysupdate on a small disk in a file: two
// /usr slots, an ESP that is a folder, versions 1 and 2 installed, 2 running, 3 coming. The process is killed before
// each of its writes, syncs, renames and removals, and halfway the data of each part; after every cut the test reads
// what systemd-boot would start and whether that version is all there, and lets the next run finish.
// What this does not show: a disk that lost what it was told to keep. That needs the laptop and a switch.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SYSUPDATE = "/usr/lib/systemd/systemd-sysupdate", TRANSFERS = "appliance/mkosi.extra/usr/lib/sysupdate.d";
const has = (c: string) => spawnSync("sh", ["-c", `command -v ${c}`]).status === 0;
const ready = existsSync(SYSUPDATE) && ["strace", "systemd-repart", "zstd"].every(has) && spawnSync("strace", ["-o", "/dev/null", "true"]).status === 0;
const PARTS = ["usr", "usr-verity", "usr-verity-sig"] as const;
const labelOf = (v: number, p: (typeof PARTS)[number]) => `purser-appliance_${v}${p === "usr" ? "" : `_${p.slice(4).replace("-", "_")}`}`;
const contentOf = (v: number, p: string) => Buffer.alloc(300_000, `version ${v}, ${p}\n`);
const CUTS = "sync,fsync,renameat,renameat2,rename,unlink,unlinkat,ftruncate,write,pwrite64";

const dir = ready ? mkdtempSync(join(existsSync("/dev/shm") ? "/dev/shm" : tmpdir(), "purser-cut-")) : "";
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
const at = (...p: string[]) => join(dir, ...p);

/** The partitions of a disk: from the first GPT copy that is whole, as the firmware and the kernel read it. */
function partitions(disk: Buffer): Map<string, Buffer> {
  for (const lba of [1, disk.length / 512 - 1]) {
    const h = Buffer.from(disk.subarray(lba * 512, lba * 512 + 92));
    if (h.toString("latin1", 0, 8) !== "EFI PART") continue;
    const sum = h.readUInt32LE(16); h.writeUInt32LE(0, 16);
    const from = Number(h.readBigUInt64LE(72)) * 512, n = h.readUInt32LE(80), size = h.readUInt32LE(84), table = disk.subarray(from, from + n * size);
    if (crc32(h) !== sum || crc32(table) !== h.readUInt32LE(88)) continue;
    const out = new Map<string, Buffer>();
    for (let i = 0; i < n; i++) {
      const e = table.subarray(i * size, (i + 1) * size);
      if (e.subarray(0, 16).every((b) => b === 0)) continue;
      out.set(e.toString("utf16le", 56, 128).replace(/\0.*$/s, ""), disk.subarray(Number(e.readBigUInt64LE(32)) * 512, (Number(e.readBigUInt64LE(40)) + 1) * 512));
    }
    return out;
  }
  throw new Error("no whole partition table is left");
}
/** What systemd-boot starts first: the highest version that has tries left (or was kept). */
function firstChoice(esp: string): number {
  const found = readdirSync(esp).map((f) => /^purser-appliance_(\d+)(?:\+(\d+)(?:-\d+)?)?\.efi$/.exec(f)).filter((m) => m !== null).map((m) => ({ v: Number(m[1]), left: m[2] === undefined ? 9 : Number(m[2]), name: m[0] }));
  const best = found.filter((f) => f.left > 0).sort((a, b) => b.v - a.v)[0]!;
  expect(readFileSync(join(esp, best.name), "utf8")).toBe(`uki ${best.v}\n`);
  return best.v;
}
const whole = (disk: string, v: number) => { const p = partitions(readFileSync(disk)); return PARTS.every((x) => { const have = p.get(labelOf(v, x)), want = contentOf(v, x); return have !== undefined && have.subarray(0, want.length).equals(want); }); };

const env = (half = 0) => ({ PATH: process.env.PATH!, SYSTEMD_ESP_PATH: at("now/esp"), SYSTEMD_RELAX_ESP_CHECKS: "1", SYSTEMD_IMPORT_PATH: at("import"), SYSTEMD_OS_RELEASE: at("os-release"), SYSTEMD_LOG_LEVEL: "warning", HALF: String(half), COUNT: at("count") });
function update(defs: string, v: number, o: { call?: string; cut?: number; half?: number; trace?: string } = {}) {
  writeFileSync(at("count"), "0");
  const envs = env(o.half);
  const args = [SYSUPDATE, `--definitions=${defs}`, "update", String(v)];
  // strace counts each kind of call by itself, and delivers the signal when that call begins: the cut is before that write, and so after the one before it.
  const how = o.cut ? ["-e", `inject=${o.call}:signal=SIGKILL:when=${o.cut}`] : [];
  return o.cut || o.trace ? spawnSync("strace", ["-qq", "-o", o.trace ?? "/dev/null", "-e", `trace=${CUTS}`, ...how, ...args], { env: envs, encoding: "utf8" }) : spawnSync(args[0]!, args.slice(1), { env: envs, encoding: "utf8" });
}
/** The next run as purser-update does it: its own two calls, with this test's paths. */
const LINES = readFileSync("appliance/mkosi.extra/usr/libexec/purser/purser-update", "utf8").match(/^systemd-sysupdate .*$/gm)!;
const nextRun = (v: number) => spawnSync("bash", ["-euc", LINES.join("\n").replaceAll("systemd-sysupdate", SYSUPDATE).replaceAll("/usr/lib/sysupdate.d", at("defs"))], { env: { ...env(), new: String(v) }, encoding: "utf8" });
const reset = () => { rmSync(at("now"), { recursive: true, force: true }); cpSync(at("before"), at("now"), { recursive: true }); };
/** The transfer files with this test's paths in them; `rename`: how the files were called in another order. */
function definitions(name: string, rename = (f: string) => f): string {
  mkdirSync(at(name));
  for (const f of readdirSync(TRANSFERS)) writeFileSync(at(name, rename(f).replace(/\.transfer$/, ".conf")), readFileSync(join(TRANSFERS, f), "utf8").replace("Path=auto", `Path=${at("now/disk")}`).replace("/run/purser-update/staging", at("staging")));
  return at(name);
}

describe.skipIf(!ready)("an update cut off at every step (systemd-sysupdate on a disk in a file)", () => {
  let defs = "";
  beforeAll(() => {
    mkdirSync(at("before/esp/EFI/Linux"), { recursive: true }); mkdirSync(at("repart")); mkdirSync(at("staging"));
    // Stands in for systemd-import: the data at its place in the partition, synced. HALF=n: the n-th one stops halfway,
    // and the machine with it.
    writeFileSync(at("import"), `#!/bin/bash
to="\${*: -1}"; from="\${*: -2:1}"; at=0; for ((i = 1; i < $#; i++)); do [ "\${!i}" = --offset ] && { j=$((i + 1)); at=\${!j}; }; done
n=$(( $(cat "$COUNT") + 1 )); echo $n > "$COUNT"
case "$from" in *.zst) get="zstd -dcq";; *) get=cat;; esac
if [ "$n" = "$HALF" ]; then $get "$from" | head -c 100000 | dd of="$to" bs=64k seek="$at" oflag=seek_bytes conv=notrunc,fsync status=none; kill -9 $PPID; exit 1; fi
$get "$from" | dd of="$to" bs=64k seek="$at" oflag=seek_bytes conv=notrunc,fsync status=none
`); chmodSync(at("import"), 0o755);
    [...PARTS, ...PARTS].forEach((p, i) => writeFileSync(at("repart", `${i}.conf`), `[Partition]\nType=${p}\nLabel=${i < 3 ? labelOf(1, p) : "_empty"}\nSizeMinBytes=1M\nSizeMaxBytes=1M\n`));
    expect(spawnSync("systemd-repart", ["--dry-run=no", "--empty=create", "--size=8M", `--definitions=${at("repart")}`, at("before/disk")]).status).toBe(0);
    const disk = readFileSync(at("before/disk"));
    for (const p of PARTS) contentOf(1, p).copy(partitions(disk).get(labelOf(1, p))!);
    writeFileSync(at("before/disk"), disk);
    writeFileSync(at("before/esp/EFI/Linux/purser-appliance_1.efi"), "uki 1\n");
    writeFileSync(at("os-release"), "ID=purser\nIMAGE_ID=purser-appliance\nIMAGE_VERSION=1\n");
    let id = 0;
    for (const v of [2, 3]) {
      writeFileSync(at("staging", `purser-appliance_${v}.efi`), `uki ${v}\n`);
      for (const p of PARTS) {
        const uuid = `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`, name = `purser-appliance_${v}.usr-x86-64${p.slice(3)}.${uuid}.raw`;
        writeFileSync(at("raw"), contentOf(v, p));
        expect(spawnSync("zstd", ["-q", "-f", at("raw"), "-o", at("staging", `${name}.zst`)]).status).toBe(0);
      }
    }
    // Version 2 arrives undisturbed and is kept: the counter leaves its name, as systemd-bless-boot does it.
    defs = definitions("defs");
    reset();
    const r = update(defs, 2);
    expect(r.status, r.stderr).toBe(0);
    expect(whole(at("now/disk"), 1) && whole(at("now/disk"), 2)).toBe(true);
    rmSync(at("before"), { recursive: true }); cpSync(at("now"), at("before"), { recursive: true });
    const esp = at("before/esp/EFI/Linux");
    copyFileSync(join(esp, "purser-appliance_2+3-0.efi"), join(esp, "purser-appliance_2.efi")); rmSync(join(esp, "purser-appliance_2+3-0.efi"));
    writeFileSync(at("os-release"), "ID=purser\nIMAGE_ID=purser-appliance\nIMAGE_VERSION=2\n");
  }, 60_000);

  it("undisturbed: version 3 is on trial with three tries, 2 stays whole, 1 made room", () => {
    reset();
    const r = update(defs, 3, { trace: at("trace") });
    expect(r.status, r.stderr).toBe(0);
    expect(readdirSync(at("now/esp/EFI/Linux")).sort()).toEqual(["purser-appliance_2.efi", "purser-appliance_3+3-0.efi"]);
    expect([firstChoice(at("now/esp/EFI/Linux")), whole(at("now/disk"), 3), whole(at("now/disk"), 2)]).toEqual([3, true, true]);
  });

  it("at every cut the first choice is a version that is all there, the running one is never touched, and the next run finishes", () => {
    const steps = new Map<string, number>();
    for (const l of readFileSync(at("trace"), "utf8").split("\n")) { const c = /^(\w+)\(/.exec(l)?.[1]; if (c) steps.set(c, (steps.get(c) ?? 0) + 1); }
    const cuts: { call?: string; cut?: number; half?: number }[] = [...[...steps].flatMap(([call, n]) => Array.from({ length: n }, (_, i) => ({ call, cut: i + 1 }))), { half: 1 }, { half: 2 }, { half: 3 }, { half: 4 }];
    expect(cuts.length).toBeGreaterThan(40);
    const chosen: number[] = [];
    for (const c of cuts) {
      reset();
      const r = update(defs, 3, c), esp = at("now/esp/EFI/Linux"), what = JSON.stringify(c);
      // The program's own last lines on the screen count as writes too, and not in every run as many.
      if (r.status === 0) { expect(c.call, what).toBe("write"); expect(c.cut, what).toBeGreaterThan(steps.get("write")! - 4); continue; }
      const first = firstChoice(esp);
      chosen.push(first);
      expect([first, whole(at("now/disk"), first)], what).toEqual([first, true]);
      expect(whole(at("now/disk"), 2), what).toBe(true);
      const again = nextRun(3);
      expect(again.status, `${what}: ${again.stderr}`).toBe(0);
      expect([firstChoice(esp), whole(at("now/disk"), 3), whole(at("now/disk"), 2)], `${what}, next run`).toEqual([3, true, true]);
    }
    // Until the last rename the running version is the first choice.
    expect(chosen.filter((v) => v === 2).length).toBeGreaterThan(20);
    expect(chosen.slice(-4)).toEqual([2, 2, 2, 2]);
  }, 180_000);

  it("the order is what does it: with the boot file first, a cut leaves a first choice whose /usr is not there", () => {
    const wrong = definitions("wrong", (f) => f.replace(/^\d+-purser-uki/, "10-purser-uki"));
    const broken: number[] = [];
    for (let cut = 1; cut <= 40; cut++) {
      reset();
      if (update(wrong, 3, { call: "write", cut }).status === 0) break;
      if (!whole(at("now/disk"), firstChoice(at("now/esp/EFI/Linux")))) broken.push(cut);
    }
    expect(broken.length).toBeGreaterThan(0);
  }, 120_000);
});

describe("purser-update around it", () => {
  it("writes nothing while the running version is on trial: the other slot is then the only one known to be good", () => {
    const s = readFileSync("appliance/mkosi.extra/usr/libexec/purser/purser-update", "utf8");
    const step = /^for f in "\$\{PURSER_ESP[\s\S]*?\ndone$/m.exec(s)![0];
    expect(s.indexOf(step)).toBeLessThan(s.indexOf("--instances-max=1 vacuum"));
    expect(LINES).toHaveLength(2);
    const d = mkdtempSync(join(tmpdir(), "trial-")), linux = join(d, "EFI/Linux");
    try {
      mkdirSync(linux, { recursive: true }); writeFileSync(join(d, "os"), 'IMAGE_VERSION="2.1"\n'); writeFileSync(join(linux, "purser-appliance_2.efi"), "");
      const go = () => spawnSync("bash", ["-euc", `die() { echo "$*"; exit 1; }\n${step}\necho goes on`], { env: { PATH: process.env.PATH!, PURSER_ESP: d, PURSER_OS_RELEASE: join(d, "os") }, encoding: "utf8" });
      writeFileSync(join(linux, "purser-appliance_2.1.efi"), ""); writeFileSync(join(linux, "purser-appliance_2.2+3-0.efi"), "");
      expect(go()).toMatchObject({ status: 0, stdout: "goes on\n" });
      writeFileSync(join(linux, "purser-appliance_2.1+2-1.efi"), "");
      expect(go()).toMatchObject({ status: 1, stdout: expect.stringMatching(/on trial/) as string });
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});

describe("the boot file goes last", () => {
  it("in the image: the transfers run in the order of their names, and the UKI is what makes a version start", () => {
    const names = readdirSync(TRANSFERS).sort();
    expect(names).toHaveLength(4);
    expect(names.at(-1)).toMatch(/uki\.transfer$/);
    for (const f of names) expect(readFileSync(join(TRANSFERS, f), "utf8")).toMatch(/^ProtectVersion=%A$/m);
  });
});
