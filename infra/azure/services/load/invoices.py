"""Hands in made-up invoices at Purser's own sandbox on Azure while that server is replaced (load.md beside this folder).

Azure Load Testing runs this file with Locust, started by the owner alone (bash owner.sh load). It hands in LOAD_INVOICES invoices, numbered
from 1, each until Purser says that it has it, and stops by itself. The same file again is answered with the invoice it was the first time, so
asking twice files nothing twice: that is what is tried here, with a server that goes away in the middle. Who counts afterwards is owner.sh.

It goes to one address and one made-up company, checked before anything is sent; it signs nothing, pays nothing, and follows no redirect.
"""
import base64
import itertools
import os
import re
import threading
import time

from locust import HttpUser, events, task
from locust.exception import StopUser

ADDRESS = re.compile(r"^https://purser\.[a-z0-9-]{1,60}\.[a-z0-9]{1,30}\.azurecontainerapps\.io$")
COMPANY = "load-test"
RUN = os.environ.get("LOAD_RUN", "")
HOW_MANY = int(os.environ.get("LOAD_INVOICES", "0"))
KEY = os.environ.get("PURSER_LOAD_KEY", "")
WAITS = (1, 2, 4, 8, 15)
turn = itertools.count(1)
done = set()


def number(n):
    return f"LOAD-{RUN}-{n:04d}"


def lines(n):
    """One made-up bill. Every amount is another one, so that no two look like copies."""
    net = 10_000 + n * 737
    vat = round(net * 21 / 100)
    money = lambda c: f"{c // 100}.{c % 100:02d}"
    return ["Made-Up Load Supplies B.V.", "VAT number: NL123456789B01", "Invoice", f"Invoice number: {number(n)}", "Invoice date: 2026-12-30", "Due date: 2027-01-29",
            "Bill to: Load Test B.V.", f"Test paper {n} x 1  {money(net)}", f"Subtotal EUR {money(net)}", f"VAT 21% EUR {money(vat)}", f"Total due EUR {money(net + vat)}",
            "IBAN: NL91 ABNA 0417 1643 00", "BIC: ABNANL2A"]


def pdf(text):
    """The smallest PDF with these lines on one page: no library of others, and the same bytes each time."""
    show = "BT /F1 11 Tf 60 780 Td 18 TL " + " ".join("(" + re.sub(r"([\\()])", r"\\\1", t) + ") Tj T*" for t in text) + " ET"
    parts = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
             "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
             f"<< /Length {len(show)} >>\nstream\n{show}\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, at = "%PDF-1.4\n", []
    for i, p in enumerate(parts, 1):
        at.append(len(out))
        out += f"{i} 0 obj\n{p}\nendobj\n"
    start = len(out)
    out += f"xref\n0 {len(parts) + 1}\n0000000000 65535 f \n" + "".join(f"{a:010d} 00000 n \n" for a in at)
    return (out + f"trailer\n<< /Size {len(parts) + 1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n").encode("ascii")


def over(environment, code):
    """Ends the run. Beside the user that says so and not in it: Locust ends its users first, and the stop would die with this one."""
    environment.process_exit_code = code
    threading.Thread(target=environment.runner.quit, daemon=True).start()


def refused(host):
    """Why nothing may be sent, or None."""
    if not ADDRESS.match(host or ""):
        return "the address is not that of Purser's own sandbox on Azure"
    if not re.fullmatch(r"[a-z0-9]{6,12}", RUN) or not 1 <= HOW_MANY <= 500:
        return "it was not told which run this is, or how many invoices: 1 to 500"
    if not re.fullmatch(r"pck_[A-Za-z0-9_-]{20,200}", KEY):
        return "it was given no key of a company"
    return None


@events.test_start.add_listener
def before(environment, **_):
    why = refused(environment.host)
    if why:
        print(f"STOPPED: {why}. Nothing was sent.")
        over(environment, 2)


class HandsIn(HttpUser):
    def on_start(self):
        self.client.headers.update({"authorization": f"Bearer {KEY}", "accept": "application/json"})
        # Whose key is it? A company that is no sandbox, or a pilot, is somebody's.
        for path, right in (("/v1/me", lambda j: j["tenant"]["slug"] == COMPANY), ("/v1/sandbox", lambda j: j["sandbox"] is True and j["pilot"] is False)):
            j = self.ask("GET", path)
            if not (isinstance(j, dict) and right(j)):
                self.halt("the key is not that of the made-up company load-test")

    def halt(self, why):
        print(f"STOPPED: {why}.")
        over(self.environment, 2)
        raise StopUser()

    def ask(self, method, path, body=None):
        """The answer, asked for until there is one. A key that is refused, or a full month, ends the run."""
        for again in itertools.count():
            with self.client.request(method, path, json=body, name=path, timeout=60, allow_redirects=False, catch_response=True) as r:
                if r.status_code == 200:
                    try:
                        return r.json()
                    except ValueError:
                        r.failure("no JSON")
                elif r.status_code in (401, 403, 422) or "invoice_quota" in (r.text or ""):
                    r.failure(f"refused: {r.status_code}")
                    self.halt(f"Purser refused {path} with {r.status_code}")
                else:
                    # 0: no answer at all. While the server is replaced that is what is expected.
                    r.failure(f"no answer yet: {r.status_code}")
            time.sleep(WAITS[min(again, len(WAITS) - 1)])

    @task
    def hand_in(self):
        n = next(turn)
        if n > HOW_MANY:
            # The others finish what they have; the last one of them ends the run.
            time.sleep(1)
            return
        j = self.ask("POST", "/v1/engine/documents", {"filename": f"{number(n)}.pdf", "mime": "application/pdf", "base64": base64.b64encode(pdf(lines(n))).decode("ascii")})
        inv = j.get("invoice") if isinstance(j, dict) else None
        if not inv or inv.get("invoice_no") != number(n):
            print(f"NOT AS EXPECTED {number(n)}: {j.get('kind') if isinstance(j, dict) else 'no object'}")
        else:
            print(f"has {number(n)}")
        done.add(n)
        if len(done) >= HOW_MANY:
            print(f"all {HOW_MANY} handed in")
            # Questions without an answer are what was asked for, and no fault of the run.
            over(self.environment, 0)
