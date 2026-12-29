"""ADR-150, one-off, used by menu-look.yml only. No secret, nothing sent anywhere.
  menu-look.py headers OUT       which of the scraper's forced headers does this browser reject? Own test page.
  menu-look.py menu REJECTED URL open URL once without the headers listed in REJECTED and write down what came."""
import asyncio
import json
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.metadata import version
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scraper-svc"))
from scraper import browser as scraper_browser  # noqa: E402
from scraper.browser import BrowserManager  # noqa: E402

WAIT_S = 45  # the same as the live job
AWAITED = "GetSpecialMenuCards"
KEEP = ("content-type", "server", "cf-mitigated", "cf-ray", "location", "content-security-policy-report-only")


def short(url: str) -> str:
    """Address without its query, but with the name of the question asked (operationName)."""
    p = urlsplit(url)
    op = parse_qs(p.query).get("operationName", [""])[0]
    return f"{p.scheme}://{p.netloc}{p.path}"[:200] + (f" [{op}]" if op else "")


async def menu(url: str) -> None:
    log: list[dict] = []
    clock = asyncio.get_running_loop().time
    start = clock()

    def note(kind: str, **facts) -> None:
        entry = {"t": round(clock() - start, 2), "kind": kind, **facts}
        log.append(entry)
        print(json.dumps(entry), flush=True)

    seen = asyncio.Event()

    def on_response(r) -> None:
        note("response", status=r.status, type=r.request.resource_type, method=r.request.method, url=short(r.url),
             **{k: v[:200] for k, v in r.headers.items() if k in KEEP})
        if re.search(AWAITED, r.url):
            seen.set()

    async with BrowserManager(timeout=WAIT_S * 1000) as mgr:
        note("setup", playwright=version("playwright"), stealth=version("playwright-stealth"), browser=mgr._browser.version)
        async with mgr.new_page() as page:
            page.on("response", on_response)
            page.on("requestfailed", lambda r: note("requestfailed", type=r.resource_type, url=short(r.url), why=r.failure))
            page.on("console", lambda m: m.type in ("error", "warning") and note("console", level=m.type, text=m.text[:600]))
            page.on("pageerror", lambda e: note("pageerror", text=str(e)[:600], stack=(getattr(e, "stack", "") or "")[:1200]))
            page.on("crash", lambda *_: note("crash"))
            try:
                await page.goto(url, wait_until="domcontentloaded", timeout=WAIT_S * 1000)
                note("opened", url=short(page.url))
                await asyncio.wait_for(seen.wait(), WAIT_S)
                await asyncio.sleep(1)
            except Exception as exc:
                note("gave-up", error=f"{type(exc).__name__}: {exc}"[:600])
            note("result", specials_seen=seen.is_set())
            for name, js in {
                "title": "document.title",
                "text": "(document.body?.innerText || '').slice(0, 1500)",
                "state": "document.readyState",
                "frames": "[...document.querySelectorAll('iframe')].map(f => f.src.split('?')[0])",
                "browser": "({ua: navigator.userAgent, brands: navigator.userAgentData?.brands, platform: navigator.platform, "
                           "webdriver: navigator.webdriver, plugins: navigator.plugins.length, languages: navigator.languages})",
            }.items():
                try:
                    note("page", what=name, value=await asyncio.wait_for(page.evaluate(js), 10))
                except Exception as exc:
                    note("page", what=name, error=f"{type(exc).__name__}: {exc}"[:600])


FILES = {
    "/": ("text/html", '<link rel="stylesheet" href="/a.css"><script src="/a.js"></script>'
                       '<script src="http://localhost:8099/other-site.js"></script>'),
    "/a.css": ("text/css", "body{color:red}"),
    "/a.js": ("text/javascript", "window.own=1;fetch('/data.json').then(r=>r.json()).then(()=>window.asked=1)"),
    "/other-site.js": ("text/javascript", "window.other=1"),
    "/data.json": ("application/json", "{}"),
}
got: dict[str, dict] = {}


class TestPage(BaseHTTPRequestHandler):
    def do_GET(self):
        got[self.path] = {k.lower(): v for k, v in self.headers.items()}
        kind, body = FILES.get(self.path, ("text/plain", ""))
        self.send_response(200)
        self.send_header("content-type", kind)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body.encode())

    def log_message(self, *_):
        pass


async def one_try(name: str, headers: dict) -> bool:
    """True when the browser loads the test page with all its files while these headers are forced."""
    scraper_browser._STEALTH_HEADERS = headers
    got.clear()
    failed: list[str] = []
    async with BrowserManager(timeout=10000) as mgr:
        browser = mgr._browser.version
        async with mgr.new_page() as page:
            page.on("requestfailed", lambda r: failed.append(f"{r.resource_type}: {r.failure}"))
            try:
                await page.goto("http://127.0.0.1:8099/", wait_until="load")
                await asyncio.sleep(0.5)
                ran = await page.evaluate("[window.own, window.asked, window.other].map(Boolean)")
            except Exception as exc:
                ran, failed = [False] * 3, [f"{type(exc).__name__}: {exc}"[:300]]
    sent = {path: {k: v for k, v in h.items() if k.startswith("sec-fetch")} for path, h in got.items()}
    print(json.dumps({"try": name, "browser": browser, "loaded": all(ran), "failed": failed, "sent": sent}), flush=True)
    return all(ran)


async def headers(out: Path) -> None:
    server = ThreadingHTTPServer(("0.0.0.0", 8099), TestPage)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    forced = dict(scraper_browser._STEALTH_HEADERS)
    await one_try("all, as the live job", forced)
    await one_try("none", {})
    rejected = [h for h, v in forced.items() if not await one_try(f"only {h}: {v}", {h: v})]
    if not await one_try("all but the rejected", {h: v for h, v in forced.items() if h not in rejected}):
        rejected = []  # not explained by single headers, so no menu is opened
    print(json.dumps({"rejected": rejected}), flush=True)
    out.write_text(json.dumps(rejected), encoding="utf-8")


if sys.argv[1] == "headers":
    asyncio.run(headers(Path(sys.argv[2])))
else:
    leave_out = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))
    if not leave_out:
        sys.exit("The test page did not single out a header, so no menu is opened.")
    scraper_browser._STEALTH_HEADERS = {h: v for h, v in scraper_browser._STEALTH_HEADERS.items() if h not in leave_out}
    asyncio.run(menu(sys.argv[3]))
