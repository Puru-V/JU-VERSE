from __future__ import annotations

import httpx
import pytest

from app.clients.scrapingdog import ScrapingdogClient
from app.services.lab_evidence import (
    fetch_trustified_report_evidence,
    parse_trustified_report_html,
)

STATIC_SPA_SHELL = """<!doctype html>
<html lang="en">
  <head><title>Trustified — India's Independent Testing & Certification</title></head>
  <body><div id="root"></div></body>
</html>"""

NOT_FOUND_SPA_HTML = """<!doctype html>
<html lang="en">
  <head><title>Page not found | Trustified</title></head>
  <body><main><h1>404 — this page failed the test</h1></main></body>
</html>"""

RENDERED_PASS_FAIL_HTML = """<!doctype html>
<html lang="en">
  <head><title>Protein Blueberry Shake — Test Report | Trustified</title></head>
  <body>
    <main>
      <div>Trustified Verdict</div>
      <h1>pass</h1>
      <div>Protein Blueberry Shake</div>
      <div>Amul</div>
      <dl>
        <dt>Batch No.</dt><dd>GAF2391</dd>
        <dt>Laboratory</dt><dd>Eurofins</dd>
        <dt>Mfg. Date</dt><dd>26 Aug 2026</dd>
        <dt>Exp. Date</dt><dd>22 Feb 2027</dd>
        <dt>Tested Date</dt><dd>24 Nov 2026</dd>
      </dl>
      <a href="/pass-fail/protein-blueberry-shake?report_id=470">Trustified Report — GAF2391</a>
    </main>
  </body>
</html>"""

RENDERED_PRODUCT_HTML = """<!doctype html>
<html lang="en">
  <head><title>Protein Blueberry Shake | Trustified</title></head>
  <body>
    <main>
      <div>Pass &amp; Fail</div>
      <div>Amul</div>
      <h1>Protein Blueberry Shake</h1>
      <div>Pass</div>
      <a href="/pass-fail/protein-blueberry-shake?report_id=470">
        Trustified Report — GAF2391
        <span>Tested:</span><span>24 Nov 2026</span>
        <span>Valid till:</span><span>22 Feb 2027</span>
        <span>Lab:</span><span>Eurofins</span>
      </a>
    </main>
  </body>
</html>"""


def test_parse_trustified_pass_fail_report_defaults_to_historical_context_when_batch_unknown() -> None:
    url = "https://trustified.in/pass-fail/protein-blueberry-shake?report_id=470"
    ev = parse_trustified_report_html(RENDERED_PASS_FAIL_HTML, source_url=url, listing_batch=None)
    assert ev is not None
    assert ev.source_name == "Trustified"
    assert ev.source_url == url
    assert ev.product_name == "Protein Blueberry Shake"
    assert ev.brand == "Amul"
    assert ev.verdict == "pass"
    assert ev.lab_name == "Eurofins"
    assert ev.report_date == "24 Nov 2026"
    assert ev.tested_batch == "GAF2391"
    assert ev.mfg_date == "26 Aug 2026"
    assert ev.exp_date == "22 Feb 2027"
    assert ev.batch_match_status == "historical_context"
    assert "historical context" in ev.context_note.lower()


def test_parse_trustified_product_page_resolves_direct_report_link_and_batch_match() -> None:
    ev = parse_trustified_report_html(
        RENDERED_PRODUCT_HTML,
        source_url="https://trustified.in/products/protein-blueberry-shake",
        listing_batch="gaf2391",
    )
    assert ev is not None
    assert ev.source_url == "https://trustified.in/pass-fail/protein-blueberry-shake?report_id=470"
    assert ev.tested_batch == "GAF2391"
    assert ev.report_date == "24 Nov 2026"
    assert ev.lab_name == "Eurofins"
    assert ev.verdict == "pass"
    assert ev.batch_match_status == "matched"


def test_parse_trustified_rejects_empty_spa_shell_and_404_page() -> None:
    assert (
        parse_trustified_report_html(
            STATIC_SPA_SHELL,
            source_url="https://trustified.in/pass-fail/protein-blueberry-shake?report_id=470",
        )
        is None
    )
    assert (
        parse_trustified_report_html(
            NOT_FOUND_SPA_HTML,
            source_url="https://www.trustified.in/passandfail/saffolaoats",
        )
        is None
    )


@pytest.mark.asyncio
async def test_fetch_trustified_report_tries_static_first_then_js_render_only_when_needed() -> None:
    seen_calls: list[dict[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_calls.append(dict(request.url.params))
        if request.url.params.get("dynamic") == "false":
            return httpx.Response(200, text=STATIC_SPA_SHELL)
        return httpx.Response(200, text=RENDERED_PASS_FAIL_HTML)

    async with ScrapingdogClient(
        api_key="mock-key",
        transport=httpx.MockTransport(handler),
        max_retries=1,
    ) as client:
        ev = await fetch_trustified_report_evidence(
            client,
            "https://trustified.in/pass-fail/protein-blueberry-shake?report_id=470",
        )

    assert len(seen_calls) == 2
    assert seen_calls[0]["dynamic"] == "false"
    assert "wait" not in seen_calls[0]
    assert seen_calls[1]["dynamic"] == "true"
    assert seen_calls[1]["wait"] == "5000"
    assert ev is not None
    assert ev.tested_batch == "GAF2391"
    assert ev.report_date == "24 Nov 2026"
    assert ev.batch_match_status == "historical_context"
