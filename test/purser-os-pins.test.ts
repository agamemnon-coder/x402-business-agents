// The image's inputs (P06-027, X-591-079): a minimal package set from signed, pinned Fedora repositories, and every
// shell script the image runs at least parses. verify-pins.sh checks the Fedora key's fingerprint against
// appliance/pins/inputs.env and writes repositories that check every package's signature; the package list holds no
// compiler, no SSH or other remote-login server and no package manager front end beyond what the image needs.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const A = (p: string) => join("appliance", p);
const read = (p: string) => readFileSync(p, "utf8");
const packages = (): string[] => /^Packages=\n((?:[ \t]+.*\n)+)/m.exec(read(A("mkosi.conf")))![1]!.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

describe("the image's packages: signed repositories, a pinned key, a minimal set", () => {
  it("every repository verify-pins.sh writes checks package signatures with the pinned Fedora key", () => {
    const pins = read(A("scripts/verify-pins.sh"));
    const repo = /<<EOF\n([\s\S]*?)\nEOF/.exec(pins)![1]!;
    const sections = repo.split(/^\[/m).slice(1);
    expect(sections.length).toBeGreaterThanOrEqual(2);
    for (const s of sections) {
      expect(s).toMatch(/^gpgcheck=1$/m);
      expect(s).toMatch(/^gpgkey=file:\/\/\/usr\/share\/pki\/rpm-gpg\/RPM-GPG-KEY-fedora-45-primary$/m);
      expect(s).toMatch(/^skip_if_unavailable=0$/m);
    }
    // repo_gpgcheck=0 is fine: the repository metadata (repomd.xml) is pinned by its SHA-256 in inputs.env instead.
    expect(repo).not.toMatch(/^gpgcheck=0/m);
    expect(pins).toMatch(/repomd\.xml/);
    // The key's fingerprint is compared with the pin before anything is written.
    expect(pins).toMatch(/\[ "\$fpr" = "\$FEDORA_KEY_FPR" \] \|\| die/);
    expect(read(A("pins/inputs.env"))).toMatch(/^FEDORA_KEY_FPR=[0-9A-F]{40}$/m);
    expect(read(A("scripts/mirror-composes.sh"))).toMatch(/gpgcheck=1/);
  });

  it("the package list is small and holds no compiler, remote-login server or second package manager", () => {
    const p = packages();
    expect(p.length).toBeGreaterThan(30);
    expect(p.length).toBeLessThanOrEqual(80);
    for (const banned of [/^gcc/, /^clang/, /^make$/, /^openssh-server$/, /^telnet/, /^rsh/, /^vsftpd$/, /^dnf/, /^python3-pip$/, /^git$/]) {
      expect(p.filter((x) => banned.test(x)), String(banned)).toEqual([]);
    }
    expect(new Set(p).size).toBe(p.length);
  });
});

describe("the image's own scripts parse (Scorecard's Pinned-Dependencies parse warning, X-591-079)", () => {
  it("every bash script under /usr/libexec/purser passes bash -n", () => {
    const dir = A("mkosi.extra/usr/libexec/purser");
    const scripts = readdirSync(dir).filter((f) => read(join(dir, f)).startsWith("#!/usr/bin/env bash") || read(join(dir, f)).startsWith("#!/bin/bash"));
    expect(scripts).toContain("purser-boot-check");
    for (const f of scripts) expect(() => execFileSync("bash", ["-n", join(dir, f)], { stdio: "pipe" }), f).not.toThrow();
  });
});
