"""Runs too-fast-touch.py against the Purser Key emulator, no key needed: a fake HID device frames each vendor-0x50
payload to `purser-key-emulator serve --simulated-clock`, and the prompts play the finger (wait: a press 2.4 s after
the request; "the moment": 0.3 s after; "ON the pad": no press, a timeout). Test money only.

    python3 too-fast-touch-on-emulator.py ../../target/debug/purser-key-emulator too-fast-touch.py out.json

Needs fido2 2.x and cryptography (pip install fido2==2.3.0 cryptography)."""
import builtins, getpass, importlib.util, struct, subprocess, sys, threading, queue

BIN, SCRIPT, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
p = subprocess.Popen([BIN, "serve", "--rp-id", "purser.localhost", "--origin", "https://purser.localhost",
                      "--simulated-clock", "--timeout-ms", "1500"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
answers, finger = queue.Queue(), {"next": None}

def send(ch, b):
    p.stdin.write(bytes([ch]) + struct.pack(">I", len(b)) + b); p.stdin.flush()

def reader():
    while True:
        h = p.stdout.read(5)
        if len(h) < 5: return
        n = struct.unpack(">I", h[1:])[0]; b = p.stdout.read(n)
        if h[0] == 1: answers.put(b)
        elif h[0] == 2:
            line = b.decode().split()
            if len(line) > 2 and line[2] in ("press-to-sign", "press-to-confirm") and finger["next"] is not None:
                send(2, f"press {finger['next']}".encode()); finger["next"] = None
threading.Thread(target=reader, daemon=True).start()

class FakeDev:
    def call(self, cmd, data=b"", event=None, on_keepalive=None):
        assert cmd == 0x50
        send(1, data); return answers.get(timeout=30)

spec = importlib.util.spec_from_file_location("tft", SCRIPT); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
m.CtapHidDevice.list_devices = staticmethod(lambda: iter([FakeDev()]))
m.SOLO2_AAGUID = "6c1a7e4d2f834b95a0d75e9c3b18f2a6"  # the emulator's AAGUID
def fake_input(prompt=""):
    print(prompt)
    finger["next"] = 300 if "moment" in prompt else None if "ON the pad" in prompt else 2400
    return ""
builtins.input = fake_input
m.getpass.getpass = lambda prompt="": "4071"
# set the PIN on the fresh emulator first (setPIN with the newPin in clear, emulator simplification)
send(1, bytes([0x06]) + m.cbor.encode({1: 2, 2: 3, 5: b"4071"})); assert answers.get(timeout=10)[0] == 0
sys.argv = ["too-fast-touch.py", "--held", "--out", OUT]
m.main()
p.terminate()
