// Purser Meet: camera and microphone off unless a meeting runs, in its own browser profile; who uses the camera, live.
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { meetingUrl, cameraUsers, devices } from "../appliance/workstation/src/meet.js";

describe("Purser Meet", () => {
  it("opens only https meeting links of the known services", () => {
    expect(meetingUrl("https://meet.jit.si/PurserBoard")).toBe("https://meet.jit.si/PurserBoard");
    expect(meetingUrl("https://meet.google.com/abc-defg-hij")).toBe("https://meet.google.com/abc-defg-hij");
    expect(meetingUrl("https://teams.microsoft.com/l/meetup-join/x")).toBeTruthy();
    expect(meetingUrl("https://us02web.zoom.us/j/123")).toBeTruthy();
    for (const u of ["http://meet.jit.si/x", "https://meet.jit.si.evil.example/x", "https://evil.example/meet.google.com", "javascript:alert(1)", "file:///etc/passwd"]) expect(meetingUrl(u), u).toBeNull();
  });
  it("finds which processes hold the camera open, and the devices there are", () => {
    const root = mkdtempSync(join(tmpdir(), "meet-"));
    mkdirSync(join(root, "proc/42/fd"), { recursive: true }); writeFileSync(join(root, "proc/42/comm"), "firefox\n"); symlinkSync("/dev/video0", join(root, "proc/42/fd/7"));
    mkdirSync(join(root, "proc/43/fd"), { recursive: true }); writeFileSync(join(root, "proc/43/comm"), "bash\n"); symlinkSync("/dev/null", join(root, "proc/43/fd/0"));
    mkdirSync(join(root, "sys/class/video4linux/video0"), { recursive: true }); writeFileSync(join(root, "sys/class/video4linux/video0/name"), "Integrated Camera: Integrated C\n");
    mkdirSync(join(root, "proc/asound"), { recursive: true }); writeFileSync(join(root, "proc/asound/cards"), " 0 [sofhdadsp      ]: sof-hda-dsp - sof-hda-dsp\n                      LENOVO-21KC\n");
    expect(cameraUsers(root)).toEqual([{ pid: 42, name: "firefox", device: "/dev/video0" }]);
    expect(devices(root)).toEqual({ cameras: ["Integrated Camera: Integrated C"], microphones: ["sof-hda-dsp"] });
  });
});
