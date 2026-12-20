/**
 * Purser Meet: video calls from a closed-off place. The camera and the microphone are off for every app (GNOME's
 * privacy switches, org.gnome.desktop.privacy disable-camera / disable-microphone) until a meeting starts; a meeting
 * opens only an https link of a known service, in its own Chromium profile (Purser Browser's engine and managed
 * policies, so only the extensions they list, uBlock Origin Lite among them; no history, cookie or login shared with
 * your everyday Purser Browser), and when that window closes both are switched off again. The page shows, live, which
 * program holds the camera open (/proc's file descriptors), so nothing films you unseen.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { join } from "node:path";

const SERVICES = [/^meet\.jit\.si$/, /^meet\.google\.com$/, /^teams\.microsoft\.com$/, /^teams\.live\.com$/, /^([a-z0-9-]+\.)?zoom\.us$/, /^app\.whereby\.com$/, /^whereby\.com$/];
export function meetingUrl(s: string): string | null {
  let u: URL; try { u = new URL(s.trim()); } catch { return null; }
  return u.protocol === "https:" && !u.username && !u.password && SERVICES.some((r) => r.test(u.hostname)) ? u.toString() : null;
}
export function cameraUsers(root = "/"): { pid: number; name: string; device: string }[] {
  const out: { pid: number; name: string; device: string }[] = [];
  let pids: string[] = []; try { pids = readdirSync(join(root, "proc")).filter((x) => /^\d+$/.test(x)).slice(0, 5000); } catch { /* none */ }
  for (const p of pids) {
    let fds: string[]; try { fds = readdirSync(join(root, "proc", p, "fd")); } catch { continue; }
    for (const fd of fds.slice(0, 4000)) { let t: string; try { t = readlinkSync(join(root, "proc", p, "fd", fd)); } catch { continue; } if (/^\/dev\/video\d+$/.test(t)) { let name = p; try { name = readFileSync(join(root, "proc", p, "comm"), "utf8").trim().slice(0, 40); } catch { /* gone */ } out.push({ pid: Number(p), name, device: t }); break; } }
  }
  return out;
}
export function devices(root = "/"): { cameras: string[]; microphones: string[] } {
  const cams: string[] = []; try { for (const d of readdirSync(join(root, "sys/class/video4linux")).sort()) { try { const n = readFileSync(join(root, "sys/class/video4linux", d, "name"), "utf8").trim(); if (n && !cams.includes(n)) cams.push(n.slice(0, 80)); } catch { /* none */ } } } catch { /* none */ }
  let mics: string[] = []; try { mics = [...readFileSync(join(root, "proc/asound/cards"), "utf8").matchAll(/^\s*\d+\s+\[[^\]]*\]:\s*(.+?)\s+-\s+/gm)].map((m) => m[1]!.trim().slice(0, 80)); } catch { /* none */ }
  return { cameras: cams, microphones: mics };
}

const gs = (key: string, value?: boolean) => { const r = spawnSync("gsettings", value === undefined ? ["get", "org.gnome.desktop.privacy", key] : ["set", "org.gnome.desktop.privacy", key, String(value)], { encoding: "utf8", timeout: 5000 }); return r.status === 0 ? r.stdout.trim() : null; };
export function meetControl(profileDir: string) {
  let running: { pid: number; url: string; since: string } | null = null;
  const lock = () => { gs("disable-camera", true); gs("disable-microphone", true); };
  return {
    state() { return { camera: gs("disable-camera") === "false", microphone: gs("disable-microphone") === "false", meeting: running, users: cameraUsers(), devices: devices() }; },
    lock,
    start(url: string) {
      const u = meetingUrl(url); if (!u) throw new Error("only an https link of Jitsi, Google Meet, Teams, Zoom or Whereby");
      if (running) throw new Error("a meeting is already open");
      mkdirSync(profileDir, { recursive: true, mode: 0o700 });
      gs("disable-camera", false); gs("disable-microphone", false);
      const c = spawn("chromium-browser", [`--user-data-dir=${profileDir}`, "--class=os.purser.Meet", process.env.WAYLAND_DISPLAY ? "--ozone-platform=wayland" : "--ozone-platform-hint=auto", "--no-first-run", "--no-default-browser-check", "--new-window", u], { stdio: "ignore" });
      running = { pid: c.pid ?? 0, url: new URL(u).hostname, since: new Date().toISOString() };
      const end = () => { running = null; lock(); };
      c.on("exit", end); c.on("error", end);
      return running;
    },
  };
}
