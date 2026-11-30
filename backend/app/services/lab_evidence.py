from __future__ import annotations

import re
from typing import Literal
from urllib.parse import urljoin

from bs4 import BeautifulSoup

from app.clients.scrapingdog import ScrapingdogClient
from app.schemas.specpolice import LabEvidence, LabTestCategory


def _extract_dt_dd_map(soup: BeautifulSoup) -> dict[str, str]:
    fields: dict[str, str] = {}
    for dt in soup.find_all("dt"):
        key = re.sub(r"\s+", " ", dt.get_text(" ", strip=True)).strip().rstrip(":").lower()
        dd = dt.find_next_sibling("dd")
        if key and dd is not None:
            val = re.sub(r"\s+", " ", dd.get_text(" ", strip=True)).strip()
            if val:
                fields[key] = val
    return fields


def _extract_verdict(soup: BeautifulSoup, text_lines: list[str]) -> Literal["pass", "fail", "unknown"]:
    h1 = soup.find("h1")
    if h1:
        h1_text = h1.get_text(" ", strip=True).lower()
        if h1_text == "pass":
            return "pass"
        if h1_text == "fail":
            return "fail"

    for idx, line in enumerate(text_lines):
        low = line.lower()
        if low == "trustified verdict" and idx + 1 < len(text_lines):
            nxt = text_lines[idx + 1].lower()
            if nxt in {"pass", "fail"}:
                return nxt  # type: ignore[return-value]
        if low in {"pass", "fail"} and idx > 0 and any(
            k in " ".join(text_lines[max(0, idx - 12) : idx]).lower()
            for k in ("trustified", "pass & fail", "lab:")
        ):
            return low  # type: ignore[return-value]

    return "unknown"


def _resolve_batch_context(
    *,
    tested_batch: str | None,
    listing_batch: str | None,
) -> tuple[Literal["matched", "mismatch", "historical_context"], str]:
    clean_tested = tested_batch.strip() if tested_batch and tested_batch.strip() else None
    clean_listing = listing_batch.strip() if listing_batch and listing_batch.strip() else None

    if not clean_listing:
        if clean_tested:
            return (
                "historical_context",
                f"Historical context · Batch match unknown. Independent lab report tested batch {clean_tested} and does not override the listing label check or give a safety verdict.",
            )
        return (
            "historical_context",
            "Historical context · Batch match unknown. Independent lab report does not override the listing label check or give a safety verdict.",
        )

    if clean_tested and clean_listing.lower() == clean_tested.lower():
        return (
            "matched",
            f"Listing batch ({clean_listing}) matches Trustified tested batch {clean_tested}. Shown separately from the label check.",
        )

    return (
        "mismatch",
        f"Historical context · Batch mismatch (listing {clean_listing} vs tested {clean_tested or 'unspecified'}). Does not override the listing label check or give a safety verdict.",
    )


def _extract_test_summary(text_lines: list[str]) -> tuple[list[LabTestCategory], list[str]]:
    categories: list[LabTestCategory] = []
    seen_cats: set[str] = set()
    macro_highlights: list[str] = []

    wanted_sections: tuple[tuple[str, str], ...] = (
        ("macro accuracy", "Macro Accuracy"),
        ("heavy metals", "Heavy Metals"),
        ("amino spiking", "Amino Spiking"),
        ("aflatoxins", "Aflatoxins"),
        ("pesticides", "Pesticides"),
        ("microbiological", "Microbiological"),
    )

    for idx, line in enumerate(text_lines):
        low = line.lower()
        for key, display in wanted_sections:
            if low.startswith(key) and display not in seen_cats:
                window = text_lines[idx + 1 : idx + 5]
                status: Literal["pass", "fail", "unknown"] = "unknown"
                detail: str | None = None
                for w in window:
                    wl = w.lower()
                    if wl in {"pass", "fail"}:
                        status = wl  # type: ignore[assignment]
                        break
                    if "parameter" in wl or "below limit" in wl or "not detected" in wl:
                        detail = w
                if status != "unknown":
                    seen_cats.add(display)
                    categories.append(LabTestCategory(name=display, status=status, detail=detail))

        # Extract macro claimed vs tested lines (e.g. Protein | 20.9 | g | claimed 20g)
        if low in {"protein", "carbs", "fats"} and idx + 3 < len(text_lines):
            val = text_lines[idx + 1]
            if re.fullmatch(r"\d+(?:\.\d+)?", val):
                nxt2 = text_lines[idx + 2]
                nxt3 = text_lines[idx + 3]
                if nxt2.lower() in {"g", "mg", "kcal"} and "claimed" in nxt3.lower():
                    macro_highlights.append(f"{line}: {val}{nxt2} tested ({nxt3})")
                elif "claimed" in nxt2.lower():
                    macro_highlights.append(f"{line}: {val}g tested ({nxt2})")

    return categories, macro_highlights


def parse_trustified_report_html(
    html: str,
    *,
    source_url: str,
    listing_batch: str | None = None,
) -> LabEvidence | None:
    """
    Parse a rendered Trustified report page (/pass-fail/...?report_id=...) or
    product page (/products/...) into a grounded LabEvidence record.
    Returns None for unhydrated SPA shells or 404 pages without report fields.
    """
    soup = BeautifulSoup(html, "lxml")
    title_text = soup.title.get_text(" ", strip=True) if soup.title else ""
    if "page not found" in title_text.lower():
        return None

    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()

    text_lines = [line.strip() for line in soup.get_text("\n", strip=True).splitlines() if line.strip()]
    joined_text = "\n".join(text_lines)
    if "404 — this page failed the test" in joined_text.lower():
        return None

    dt_map = _extract_dt_dd_map(soup)

    tested_batch = dt_map.get("batch no.") or dt_map.get("batch no") or dt_map.get("batch")
    lab_name = dt_map.get("laboratory") or dt_map.get("lab")
    report_date = dt_map.get("tested date") or dt_map.get("report date")
    mfg_date = dt_map.get("mfg. date") or dt_map.get("mfg date")
    exp_date = dt_map.get("exp. date") or dt_map.get("exp date") or dt_map.get("valid till")

    # Fallback patterns for /products/<slug> summary cards
    if not tested_batch:
        m_batch = re.search(r"Trustified Report\s*[—\-–]\s*([A-Za-z0-9\-_/]+)", joined_text)
        if m_batch:
            tested_batch = m_batch.group(1).strip()

    if not report_date:
        m_date = re.search(r"Tested:\s*\n?\s*([0-9]{1,2}\s+[A-Za-z]{3,9}\s+[0-9]{4})", joined_text)
        if m_date:
            report_date = m_date.group(1).strip()

    if not lab_name:
        m_lab = re.search(r"Lab:\s*\n?\s*([A-Za-z0-9 .&\-]+)", joined_text)
        if m_lab:
            lab_name = m_lab.group(1).strip()

    if not exp_date:
        m_exp = re.search(r"Valid till:\s*\n?\s*([0-9]{1,2}\s+[A-Za-z]{3,9}\s+[0-9]{4})", joined_text)
        if m_exp:
            exp_date = m_exp.group(1).strip()

    # Must have at least one core report field (tested_batch or report_date)
    if not tested_batch and not report_date:
        return None

    # Resolve direct report link if parsed from a /products/<slug> page
    resolved_url = source_url
    for a in soup.find_all("a", href=True):
        href = str(a.get("href") or "").strip()
        if "/pass-fail/" in href and "report_id=" in href:
            resolved_url = urljoin(source_url, href)
            break

    # Product name & brand
    product_name: str | None = None
    brand: str | None = None
    if title_text:
        cleaned_title = re.sub(r"\s*[—|\-–]\s*Test Report.*$", "", title_text, flags=re.IGNORECASE)
        cleaned_title = re.sub(r"\s*\|\s*Trustified.*$", "", cleaned_title, flags=re.IGNORECASE).strip()
        if cleaned_title and cleaned_title.lower() != "trustified":
            product_name = cleaned_title

    if product_name:
        for idx, line in enumerate(text_lines):
            if line.lower() == product_name.lower():
                if idx + 1 < len(text_lines) and text_lines[idx + 1] not in {"Pass", "Fail", "FMCG"}:
                    brand = text_lines[idx + 1]
                elif idx > 0 and text_lines[idx - 1] not in {"Pass & Fail", "pass", "fail"}:
                    brand = text_lines[idx - 1]
                break

    verdict = _extract_verdict(soup, text_lines)
    test_summary, macro_highlights = _extract_test_summary(text_lines)
    batch_status, context_note = _resolve_batch_context(
        tested_batch=tested_batch,
        listing_batch=listing_batch,
    )

    return LabEvidence(
        source_name="Trustified",
        source_url=resolved_url,
        product_name=product_name,
        brand=brand,
        verdict=verdict,
        lab_name=lab_name,
        report_date=report_date,
        tested_batch=tested_batch,
        mfg_date=mfg_date,
        exp_date=exp_date,
        test_summary=test_summary,
        macro_highlights=macro_highlights,
        batch_match_status=batch_status,
        context_note=context_note,
    )


async def fetch_trustified_report_evidence(
    client: ScrapingdogClient,
    url: str,
    *,
    listing_batch: str | None = None,
    wait_ms: int = 5000,
) -> LabEvidence | None:
    """
    Fetch a Trustified report using Scrapingdog General Scraper:
    1) Static fetch first (dynamic=False)
    2) JS rendering (dynamic=True, wait_ms=5000) ONLY if report fields are missing
    """
    static_html = await client.fetch_product_page_html(url, dynamic=False)
    evidence = parse_trustified_report_html(
        static_html,
        source_url=url,
        listing_batch=listing_batch,
    )
    if evidence is not None:
        return evidence

    rendered_html = await client.fetch_product_page_html(
        url,
        dynamic=True,
        wait_ms=wait_ms,
    )
    return parse_trustified_report_html(
        rendered_html,
        source_url=url,
        listing_batch=listing_batch,
    )
