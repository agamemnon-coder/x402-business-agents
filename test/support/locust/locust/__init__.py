"""The little of Locust (docs.locust.io) that infra/azure/services/load/invoices.py uses, so that its test needs no package: users in threads,
one client each, the start event, and a runner that is told to quit. What the real one does beside this is not here."""
import json as _json
import threading
import time
import urllib.error
import urllib.request

from .exception import StopUser


class _Hook:
    def __init__(self):
        self.of = []

    def add_listener(self, f):
        self.of.append(f)
        return f


class events:
    test_start = _Hook()


def task(f):
    f.is_task = True
    return f


class _NoWay(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a):
        return None


class _Answer:
    def __init__(self, status, text):
        self.status_code, self.text = status, text

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def json(self):
        return _json.loads(self.text)

    def failure(self, why):
        pass


class _Client:
    def __init__(self, base):
        self.base, self.headers = base, {}

    def request(self, method, path, json=None, name=None, timeout=60, allow_redirects=False, catch_response=True):
        data = None if json is None else _json.dumps(json).encode()
        q = urllib.request.Request(self.base + path, data=data, method=method, headers={**self.headers, **({} if data is None else {"content-type": "application/json"})})
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoWay).open(q, timeout=timeout) as r:
                return _Answer(r.status, r.read().decode())
        except urllib.error.HTTPError as e:
            return _Answer(e.code, e.read().decode())
        except Exception:
            return _Answer(0, None)


class HttpUser:
    def __init__(self, environment):
        self.environment, self.client = environment, _Client(environment.host)


class _Runner:
    def __init__(self):
        self.over = threading.Event()

    def quit(self):
        self.over.set()


class _Environment:
    def __init__(self, host):
        self.host, self.runner, self.process_exit_code = host, _Runner(), 0


def run(user, host, users, seconds):
    """Runs this kind of user, as many at once, until the runner is told to quit or the time is over. Answers the exit code."""
    env = _Environment(host)
    for f in events.test_start.of:
        f(environment=env)

    def life():
        u = user(env)
        try:
            u.on_start()
            jobs = [getattr(u, k) for k in dir(type(u)) if getattr(getattr(type(u), k), "is_task", False)]
            while not env.runner.over.is_set():
                for j in jobs:
                    j()
        except StopUser:
            pass

    if not env.runner.over.is_set():
        for _ in range(users):
            threading.Thread(target=life, daemon=True).start()
        env.runner.over.wait(seconds)
        time.sleep(0.2)
    return env.process_exit_code
