"""Unit tests for the Dutchie numbered-pagination walk (ADR-089).

Covers the pure URL/response helpers and the in-page walk's control flow
(page-count derivation from queryInfo.totalPages, empty-page terminator when the
total is unavailable, and mid-page fail-soft) using a fake Playwright page so no
browser/network is touched.
"""
import json
from urllib.parse import parse_qs, urlencode, urlparse

import pytest

from scraper.interceptor import (
    NetworkInterceptor,
    count_products,
    rank_templates,
    read_total_pages,
    rewrite_filtered_products_url,
)


def _template_url(dispensary_id="disp-1", category="Flower", page=0, per_page=25, extra_filter=None):
    variables = {
        "someOtherKey": True,  # a non-page variable that must survive untouched
        "productsFilter": {
            "dispensaryId": dispensary_id,
            "pricingType": "rec",
            "types": [category],
        },
        "page": page,
        "perPage": per_page,
    }
    if extra_filter:
        variables["productsFilter"].update(extra_filter)
    extensions = {"persistedQuery": {"version": 1, "sha256Hash": "abc123"}}
    query = urlencode({
        "operationName": "FilteredProducts",
        "variables": json.dumps(variables),
        "extensions": json.dumps(extensions),
    })
    return f"https://dutchie.com/api-0/graphql?{query}"


def _body(products, total_pages=None):
    query_info = {}
    if total_pages is not None:
        query_info["totalPages"] = total_pages
    return {"data": {"filteredProducts": {"products": products, "queryInfo": query_info}}}


# --- pure helpers -----------------------------------------------------------

def test_rewrite_sets_page_perpage_and_types_preserving_everything_else():
    out = rewrite_filtered_products_url(_template_url(), "Concentrate", 3, 100)
    variables = json.loads(parse_qs(urlparse(out).query)["variables"][0])
    assert variables["page"] == 3
    assert variables["perPage"] == 100
    assert variables["productsFilter"]["types"] == ["Concentrate"]
    # untouched fields survive verbatim
    assert variables["someOtherKey"] is True
    assert variables["productsFilter"]["dispensaryId"] == "disp-1"
    # operationName + persisted-query extensions are carried through unchanged
    q = parse_qs(urlparse(out).query)
    assert q["operationName"][0] == "FilteredProducts"
    assert json.loads(q["extensions"][0])["persistedQuery"]["sha256Hash"] == "abc123"


def test_rewrite_raises_on_malformed_template():
    # Tight error families, not bare Exception — a typo-level NameError must FAIL this test.
    with pytest.raises(json.JSONDecodeError):
        rewrite_filtered_products_url("https://dutchie.com/api-0/graphql?variables=notjson", "Flower", 1, 100)
    with pytest.raises(KeyError):
        rewrite_filtered_products_url("https://dutchie.com/api-0/graphql?operationName=FilteredProducts", "Flower", 1, 100)


def test_rewrite_clears_pinned_scoping_filters():
    # A productIds-pinned carousel template (live-confirmed shape) must come out
    # unconstrained — otherwise every walked page collapses to the pinned subset.
    url = _template_url(extra_filter={
        "productIds": ["id-1", "id-2"],
        "strainTypes": ["Hybrid"],
        "subcategories": ["gummies"],
    })
    out = rewrite_filtered_products_url(url, "Flower", 1, 100)
    pf = json.loads(parse_qs(urlparse(out).query)["variables"][0])["productsFilter"]
    assert pf["productIds"] == []
    assert pf["strainTypes"] == []
    assert pf["subcategories"] == []
    assert pf["types"] == ["Flower"]
    assert pf["dispensaryId"] == "disp-1"  # non-scoping keys untouched


# --- template selection ----------------------------------------

def _best(captured, pattern="FilteredProducts"):
    return next(iter(rank_templates(captured, pattern)), None)


def _capture(url):
    return {"url": url, "status": 200, "data": None}


def test_template_finder_prefers_unconstrained_over_earlier_pinned():
    pinned = _template_url(extra_filter={"productIds": ["a", "b", "c"]})
    clean = _template_url(category="Vaporizers")
    picked = _best([_capture(pinned), _capture(clean)], "FilteredProducts")
    assert picked == clean  # capture ORDER must not win over constraint-freedom


def test_template_finder_falls_back_to_pinned_when_no_unconstrained_exists():
    # The rewrite clears the pins, so a pinned template is usable as last resort.
    pinned = _template_url(extra_filter={"productIds": ["a"]})
    assert _best([_capture(pinned)], "FilteredProducts") == pinned


def test_template_finder_treats_empty_scoping_keys_as_unconstrained():
    clean = _template_url(extra_filter={"productIds": [], "subcategories": [], "strainTypes": []})
    assert _best([_capture(clean)], "FilteredProducts") == clean


def test_template_finder_rejects_unusable_candidates():
    # non-matching op, malformed variables, missing page, non-dict productsFilter
    other_op = "https://dutchie.com/api-0/graphql?operationName=GetSpecialMenuCards&variables=%7B%7D"
    bad_json = "https://dutchie.com/api-0/graphql?operationName=FilteredProducts&variables=notjson"
    no_page = "https://dutchie.com/api-0/graphql?operationName=FilteredProducts&variables=" + \
        json.dumps({"productsFilter": {}}).replace(" ", "")
    non_dict_pf = "https://dutchie.com/api-0/graphql?operationName=FilteredProducts&variables=" + \
        json.dumps({"productsFilter": "x", "page": 0}).replace(" ", "")
    captures = [_capture(u) for u in (other_op, bad_json, no_page, non_dict_pf)]
    assert _best(captures, "FilteredProducts") is None
    assert _best([]) is None


def test_read_total_pages():
    assert read_total_pages(_body([], total_pages=4)) == 4
    assert read_total_pages(_body([], total_pages=None)) is None  # queryInfo has no totalPages
    assert read_total_pages({"data": {}}) is None
    assert read_total_pages(None) is None
    assert read_total_pages({"data": {"filteredProducts": {"queryInfo": {"totalPages": "x"}}}}) is None


def test_count_products():
    assert count_products(_body([{"_id": "a"}, {"_id": "b"}])) == 2
    assert count_products(_body([])) == 0
    assert count_products({"data": {}}) == 0
    assert count_products(None) == 0


# --- walk control flow with a fake page -------------------------------------

class FakePage:
    """Returns scripted {status, data} dicts from evaluate() in order, recording the
    fetched (category, page) lifted back out of each rewritten URL."""

    def __init__(self, responses):
        self._responses = list(responses)
        self.fetched = []  # (category, page) tuples in call order

    async def evaluate(self, expression, arg=None):
        # arg is the rewritten URL string built by _fetch_page.
        variables = json.loads(parse_qs(urlparse(arg).query)["variables"][0])
        self.fetched.append((variables["productsFilter"]["types"][0], variables["page"]))
        if not self._responses:
            return {"status": 200, "data": _body([])}
        return self._responses.pop(0)


async def _walk(responses, types=("Flower",), max_pages=40):
    page = FakePage(responses)
    interceptor = NetworkInterceptor(page)  # type: ignore[arg-type]
    await interceptor.paginate_filtered_products(
        _template_url(), list(types), per_page=100, max_pages=max_pages, page_pause_ms=0
    )
    return interceptor, page


async def test_walk_uses_total_pages_to_fetch_exactly_that_many():
    # totalPages=3 → fetch pages 0,1,2 and stop (no page 3).
    interceptor, page = await _walk([
        {"status": 200, "data": _body([{"_id": "p0"}] * 100, total_pages=3)},
        {"status": 200, "data": _body([{"_id": "p1"}] * 100, total_pages=3)},
        {"status": 200, "data": _body([{"_id": "p2"}] * 27, total_pages=3)},
    ])
    assert page.fetched == [("Flower", 0), ("Flower", 1), ("Flower", 2)]
    assert len(interceptor._captured) == 3


async def test_walk_empty_page_terminator_when_total_unavailable():
    # No totalPages anywhere → walk until a page returns zero products.
    interceptor, page = await _walk([
        {"status": 200, "data": _body([{"_id": "p0"}] * 100)},
        {"status": 200, "data": _body([{"_id": "p1"}] * 100)},
        {"status": 200, "data": _body([])},  # empty → stop
    ])
    assert page.fetched == [("Flower", 0), ("Flower", 1), ("Flower", 2)]
    assert len(interceptor._captured) == 3  # the empty page is captured then loop stops


async def test_walk_midpage_failure_with_known_total_skips_and_continues():
    # totalPages=4; page 1 fails (non-200) → skipped, but the walk continues to 2,3.
    interceptor, page = await _walk([
        {"status": 200, "data": _body([{"_id": "p0"}] * 100, total_pages=4)},
        {"status": 500, "data": None},  # transient page failure
        {"status": 200, "data": _body([{"_id": "p2"}] * 100, total_pages=4)},
        {"status": 200, "data": _body([{"_id": "p3"}] * 60, total_pages=4)},
    ])
    assert page.fetched == [("Flower", 0), ("Flower", 1), ("Flower", 2), ("Flower", 3)]
    # page 1 contributed no capture; 0/2/3 did
    assert len(interceptor._captured) == 3


async def test_walk_skips_category_when_page0_unreadable():
    interceptor, page = await _walk([{"status": 403, "data": None}])
    assert page.fetched == [("Flower", 0)]
    assert interceptor._captured == []


async def test_walk_covers_every_category():
    # Each category returns a single page (totalPages=1).
    responses = [{"status": 200, "data": _body([{"_id": "x"}], total_pages=1)} for _ in range(3)]
    interceptor, page = await _walk(responses, types=("Flower", "Edible", "Concentrate"))
    assert [c for c, _ in page.fetched] == ["Flower", "Edible", "Concentrate"]
    assert len(interceptor._captured) == 3


async def test_walk_respects_max_pages_cap_with_larger_total():
    # totalPages=5 but max_pages=3 → fetch pages 0,1,2 only (silent-runaway guard).
    responses = [
        {"status": 200, "data": _body([{"_id": f"p{i}"}] * 100, total_pages=5)}
        for i in range(5)
    ]
    interceptor, page = await _walk(responses, max_pages=3)
    assert page.fetched == [("Flower", 0), ("Flower", 1), ("Flower", 2)]
    assert len(interceptor._captured) == 3


async def test_walk_blind_mode_tolerates_a_single_transient_failure():
    # No totalPages; page 1 fails once → probe page 2 anyway, then terminate on empty.
    interceptor, page = await _walk([
        {"status": 200, "data": _body([{"_id": "p0"}] * 100)},
        {"status": 500, "data": None},                     # transient blip
        {"status": 200, "data": _body([{"_id": "p2"}] * 40)},
        {"status": 200, "data": _body([])},                # empty → stop
    ])
    assert page.fetched == [("Flower", 0), ("Flower", 1), ("Flower", 2), ("Flower", 3)]
    assert len(interceptor._captured) == 3  # p0, p2, empty terminator


async def test_walk_blind_mode_stops_after_two_consecutive_failures():
    interceptor, page = await _walk([
        {"status": 200, "data": _body([{"_id": "p0"}] * 100)},
        {"status": 500, "data": None},
        {"status": 500, "data": None},
    ])
    assert page.fetched == [("Flower", 0), ("Flower", 1), ("Flower", 2)]
    assert len(interceptor._captured) == 1  # page 0 only


# --- templates narrowed by a filter we don't know (ADR-126) ------------------

def _filter_of(url):
    return json.loads(parse_qs(urlparse(url).query)["variables"][0])["productsFilter"]


def test_template_finder_ranks_an_unknown_filter_as_narrowed():
    carousel = _template_url(extra_filter={"brandId": "b-1"})
    clean = _template_url(category="Vaporizers", extra_filter={"brandId": None, "weights": []})
    assert rank_templates([_capture(carousel), _capture(clean)], "FilteredProducts") == [clean, carousel]


def test_real_capture_is_narrowed_only_by_its_product_ids():
    # The committed live capture: none of its other filters may count as narrowing.
    import pathlib
    from scraper.interceptor import scoping_filter_names, template_filter

    root = pathlib.Path(__file__).resolve().parents[2]
    text = (root / "server/scrapers/__fixtures__/dutchie-products.json").read_text(encoding="utf-8")
    urls = []

    def walk(node):
        if isinstance(node, dict):
            if isinstance(node.get("url"), str) and "FilteredProducts" in node["url"]:
                urls.append(node["url"])
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(json.loads(text))
    filters = [f for f in map(template_filter, urls) if f is not None]
    assert filters
    assert {name for f in filters for name in scoping_filter_names(f)} <= {"productIds"}


def test_rewrite_drops_unknown_filters_only_when_asked():
    url = _template_url(extra_filter={"brandId": "b-1", "Status": "Active", "preOrderType": None})
    assert _filter_of(rewrite_filtered_products_url(url, "Flower", 0, 100))["brandId"] == "b-1"
    dropped = _filter_of(rewrite_filtered_products_url(url, "Flower", 0, 100, drop_unknown_filters=True))
    assert "brandId" not in dropped
    assert dropped["Status"] == "Active" and dropped["preOrderType"] is None


class FilterPage:
    """Answers each fetch from its productsFilter, and records what was asked."""

    def __init__(self, answer):
        self._answer = answer
        self.asked = []

    async def evaluate(self, expression, arg=None):
        pf = _filter_of(arg)
        self.asked.append(pf)
        n = self._answer(pf)
        return {"status": 200, "data": _body([{"_id": str(i)} for i in range(n)], total_pages=1)}


async def test_walk_uses_the_bigger_menu_when_a_filter_is_unknown():
    page = FilterPage(lambda pf: 3 if "brandId" in pf else 80)
    added = await NetworkInterceptor(page).paginate_filtered_products(  # type: ignore[arg-type]
        _template_url(extra_filter={"brandId": "b-1"}), ["Flower", "Edible"], page_pause_ms=0
    )
    assert ["brandId" in pf for pf in page.asked] == [False, True, False]  # compared once
    assert added == {"pages": 2, "products": 160, "missed": 0}


async def test_walk_keeps_an_unknown_filter_the_menu_needs():
    page = FilterPage(lambda pf: 80 if "menuId" in pf else 0)
    added = await NetworkInterceptor(page).paginate_filtered_products(  # type: ignore[arg-type]
        _template_url(extra_filter={"menuId": "m-1"}), ["Flower", "Edible"], page_pause_ms=0
    )
    assert ["menuId" in pf for pf in page.asked] == [False, True, True]
    assert added["products"] == 160


async def test_walk_tries_the_second_template_only_when_the_first_returns_nothing():
    fallback = _template_url(dispensary_id="disp-2")
    page = FilterPage(lambda pf: 50 if pf["dispensaryId"] == "disp-2" else 0)
    added = await NetworkInterceptor(page).paginate_filtered_products(  # type: ignore[arg-type]
        _template_url(), ["Flower", "Edible"], page_pause_ms=0, fallback_url=fallback
    )
    assert [pf["dispensaryId"] for pf in page.asked] == ["disp-1", "disp-2", "disp-2"]
    assert added["products"] == 100

    page = FilterPage(lambda pf: 50)
    await NetworkInterceptor(page).paginate_filtered_products(  # type: ignore[arg-type]
        _template_url(), ["Flower"], page_pause_ms=0, fallback_url=fallback
    )
    assert len(page.asked) == 1  # a working template asks for nothing extra


async def test_wait_for_template_returns_the_plain_menu_request_when_it_arrives_late():
    import asyncio

    interceptor = NetworkInterceptor(FakePage([]))  # type: ignore[arg-type]
    carousel = _template_url(extra_filter={"productIds": ["a"]})
    clean = _template_url()
    interceptor._captured.append(_capture(carousel))

    async def later():
        await asyncio.sleep(0.05)
        interceptor._captured.append(_capture(clean))

    task = asyncio.create_task(later())
    assert await interceptor.wait_for_template("FilteredProducts", timeout_ms=3000) == [clean, carousel]
    await task


async def test_wait_for_template_gives_up_with_what_it_has():
    interceptor = NetworkInterceptor(FakePage([]))  # type: ignore[arg-type]
    assert await interceptor.wait_for_template("FilteredProducts", timeout_ms=0) == []
    carousel = _template_url(extra_filter={"productIds": ["a"]})
    interceptor._captured.append(_capture(carousel))
    assert await interceptor.wait_for_template("FilteredProducts", timeout_ms=0) == [carousel]


class BrokenPage:
    """Three pages per category; answers only the ones it is told to."""

    def __init__(self, fails):
        self._fails = fails

    async def evaluate(self, expression, arg=None):
        asked = json.loads(parse_qs(urlparse(arg).query)["variables"][0])
        if (asked["productsFilter"]["types"][0], asked["page"]) in self._fails:
            return {"status": 500, "data": None}
        return {"status": 200, "data": _body([{"_id": f"{asked['page']}"}], total_pages=3)}


async def test_walk_counts_what_it_could_not_read():
    # ADR-148: a store read with holes in it must not pass for a whole one
    page = BrokenPage({("Flower", 1), ("Edible", 0)})
    added = await NetworkInterceptor(page).paginate_filtered_products(  # type: ignore[arg-type]
        _template_url(), ["Flower", "Edible", "Concentrate"], page_pause_ms=0
    )
    assert added == {"pages": 5, "products": 5, "missed": 2}
