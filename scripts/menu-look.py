"""ADR-150, one-off: open one page once with the deal scraper's own browser settings and write down
what the browser saw. No retry, no secret, nothing sent anywhere. Used by menu-look.yml only."""
import asyncio
import json
import re
import sys
from importlib.metadata import version
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scraper-svc"))
from scraper.browser import BrowserManager  # noqa: E402

WAIT_S = 45  # the same as the live job
AWAITED = "GetSpecialMenuCards"
KEEP = ("content-type", "server", "cf-mitigated", "cf-ray", "location", "content-security-policy-report-only")


def short(url: str) -> str:
    """Address without its query, but with the name of the question asked (operationName)."""
    p = urlsplit(url)
    op = parse_qs(p.query).get("operationName", [""])[0]
    return f"{p.scheme}://{p.netloc}{p.path}"[:200] + (f" [{op}]" if op else "")


async def main(url: str, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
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
            try:
                (out / "page.html").write_text(await page.content(), encoding="utf-8")
                await page.screenshot(path=str(out / "page.png"), timeout=10000)
            except Exception as exc:
                note("no-picture", error=f"{type(exc).__name__}: {exc}"[:300])
    (out / "log.json").write_text(json.dumps(log, indent=1), encoding="utf-8")


asyncio.run(main(sys.argv[1], Path(sys.argv[2])))
