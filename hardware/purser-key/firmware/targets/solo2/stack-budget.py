#!/usr/bin/env python3
"""The RAM budget of a Purser Solo 2 image, from its ELF: static RAM, the stack it leaves in the LPC55S69's 272 KiB
contiguous RAM (SRAM0-4, the runner's memory.x), and the worst stack of each piece of the approval's call chain,
by static analysis of the disassembly (each function's push + sub sp, the deepest chain of direct calls).

    python3 stack-budget.py build/solo2/target/thumbv8m.main-none-eabi/release/runner

Static analysis: indirect calls (trait objects: the CTAPHID dispatch into the app, usb-device into its classes) are
not followed, so the chain is summed by entry point below; recursion is cut. The ML-DSA signer's figure agrees with
the stack painted on an emulated Cortex-M33 (../../stack-probe) to within 0.4 %. Not a measurement on the board.
"""
import json
import re
import subprocess
import sys

RAM = 272 * 1024
ELF = sys.argv[1]

sections = {}
for line in subprocess.run(["arm-none-eabi-size", "-A", ELF], capture_output=True, text=True, check=True).stdout.splitlines():
    p = line.split()
    if len(p) >= 3 and p[0] in (".vector_table", ".text", ".rodata", ".data", ".bss", ".uninit"):
        sections[p[0]] = int(p[1])

dis = subprocess.run(["arm-none-eabi-objdump", "-d", "--no-show-raw-insn", "-C", ELF], capture_output=True, text=True, check=True).stdout
funcs, at, cur = {}, {}, None
for line in dis.splitlines():
    m = re.match(r"^([0-9a-f]+) <(.*)>:$", line)
    if m:
        cur = m.group(2)
        funcs[cur] = {"frame": 0, "calls": set()}
        at[int(m.group(1), 16)] = cur
        continue
    if cur is None:
        continue
    f = funcs[cur]
    m = re.search(r"\t(?:push|stmdb)(?:\.w)?\s+(?:sp!, )?\{([^}]*)\}", line)
    if m:
        f["frame"] += 4 * len(m.group(1).split(","))
    m = re.search(r"\tvpush\s+\{d(\d+)(?:-d(\d+))?\}", line)
    if m:
        f["frame"] += 8 * (int(m.group(2) or m.group(1)) - int(m.group(1)) + 1)
    m = re.search(r"\tsub(?:\.w|w)?\s+sp, (?:sp, )?#(\d+)", line)
    if m:
        f["frame"] += int(m.group(1))
    m = re.search(r"\t(?:bl|b\.w|b)\s+([0-9a-f]+) <", line)
    if m:
        f["calls"].add(int(m.group(1), 16))

memo = {}


def worst(name, seen=()):
    if name in memo:
        return memo[name]
    best = 0
    for a in funcs[name]["calls"]:
        c = at.get(a)
        if c and c != name and c not in seen:
            best = max(best, worst(c, seen + (name,)))
    memo[name] = funcs[name]["frame"] + best
    return memo[name]


def entry(pattern):
    names = [n for n in funcs if re.search(pattern, n)]
    return max((worst(n) for n in names), default=0)


static = sections.get(".data", 0) + sections.get(".bss", 0) + sections.get(".uninit", 0)
chain = {
    # Thread mode (RTIC idle): the CTAPHID dispatch, then (through a trait object) the Purser app.
    "idle_ctaphid_dispatch": entry(r"Apps>::ctaphid_dispatch::<"),
    "purser_app_call": entry(r"PurserHid<.*as ctaphid_app::App>::call$"),
    # The Trussed service, pended by the app's syscall (priority 5), down to the ML-DSA signer.
    "os_event_trussed_service": worst("OS_EVENT"),
    "of_which_mldsa65_sign_mut": entry(r"ml_dsa_65::sign_mut$"),
}
interrupts = {
    "USB1 (priority 6, direct calls only)": worst("USB1"),
    "usbd_ctaphid dispatch_request (USB1, if a whole message arrives meanwhile)": entry(r"usbd_ctaphid::pipe::Pipe<.*>::dispatch_request$"),
    "PIN_INT0 (priority 7, NFC)": worst("PIN_INT0"),
}
peak = chain["idle_ctaphid_dispatch"] + chain["purser_app_call"] + chain["os_event_trussed_service"]
print(json.dumps({
    "elf_sections_bytes": sections,
    "flash_bytes": sections.get(".vector_table", 0) + sections.get(".text", 0) + sections.get(".rodata", 0) + sections.get(".data", 0),
    "ram_bytes": RAM,
    "static_ram_bytes": static,
    "stack_available_bytes": RAM - static,
    "approval_chain_worst_bytes": chain,
    "approval_peak_without_interrupts_bytes": peak,
    "margin_without_interrupts_bytes": RAM - static - peak,
    "interrupts_that_can_nest_bytes": interrupts,
}, indent=1))
