from __future__ import annotations

import re

from app.schemas.specpolice import (
    BuyerAlert,
    BuyerAlertSignal,
    ClaimCounts,
    CommunityNotes,
    FoodCheckResult,
    InternalContradiction,
    LabEvidence,
    ProductIdentity,
    SpecClaim,
)

# Deterministic counterfeit / scam / seller-fraud indicators in public Reddit/X posts.
# Deliberately excludes generic taste/price/stock complaints so normal reviews never
# trigger a false scam warning.
SCAM_SIGNAL_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("counterfeit/fake", re.compile(r"\b(?:fake|counterfeit|duplicate|knock[\s-]?off|not\s+genuine|not\s+original)\b", re.IGNORECASE)),
    ("scam/fraud", re.compile(r"\b(?:scam|fraud|fraudulent|cheated|dupe|ripped\s+off)\b", re.IGNORECASE)),
    ("tampered/broken seal", re.compile(r"\b(?:broken\s+seal|seal\s+broken|tampered|unsealed|resealed|opened\s+box)\b", re.IGNORECASE)),
    ("expired/adulterated", re.compile(r"\b(?:expired\s+(?:stock|product|batch)|adulterated|amino\s+spiking|spiked)\b", re.IGNORECASE)),
    ("wrong/used item", re.compile(r"\b(?:wrong\s+(?:item|product)|brick\s+in\s+box|soap\s+in\s+box|refurbished\s+sold\s+as\s+new|used\s+product\s+delivered)\b", re.IGNORECASE)),
)


def _detect_community_scam_evidence(
    notes: CommunityNotes | None,
) -> tuple[list[str], list[str]]:
    """
    Scan cited Reddit/X source links for recurring counterfeit/scam patterns.
    Returns (matching_source_urls, matched_labels).
    """
    if notes is None or not notes.sources:
        return [], []

    matching_urls: list[str] = []
    matched_labels: list[str] = []
    seen_labels: set[str] = set()

    for src in notes.sources:
        haystack = " ".join(part for part in (src.title, src.snippet or "") if part)
        hit_for_source = False
        for label, pattern in SCAM_SIGNAL_PATTERNS:
            if pattern.search(haystack):
                hit_for_source = True
                if label not in seen_labels:
                    seen_labels.add(label)
                    matched_labels.append(label)
        if hit_for_source and src.url not in matching_urls:
            matching_urls.append(src.url)

    # Also check watchouts ONLY if at least 2 distinct cited Reddit/X threads exist
    # (never elevate unlinked text without real Reddit/X citations).
    if not matching_urls and len(notes.sources) >= 2:
        watchout_text = " ".join(notes.watchouts)
        for label, pattern in SCAM_SIGNAL_PATTERNS:
            if pattern.search(watchout_text):
                if label not in seen_labels:
                    seen_labels.add(label)
                    matched_labels.append(label)
        if matched_labels:
            matching_urls = [s.url for s in notes.sources[:2]]

    return matching_urls, matched_labels


def evaluate_buyer_alert(
    *,
    identity: ProductIdentity,
    counts: ClaimCounts,
    claims: list[SpecClaim],
    internal_contradictions: list[InternalContradiction],
    food_check: FoodCheckResult | None = None,
    lab_evidence: LabEvidence | None = None,
    community_notes: CommunityNotes | None = None,
) -> BuyerAlert | None:
    """
    3-tier deterministic Buyer Warning / Scam Risk evaluator:
      - Tier 1 (verified_spec): Spec/label contradictions, internal listing
        self-contradictions, pack-size mismatches, or variant mismatch warnings.
      - Tier 2 (lab_report): Independent Trustified lab test failure (batch-scoped).
      - Tier 3 (community_pattern): Corroborated Reddit/X counterfeit/scam/tamper
        reports. Requires >=2 distinct cited Reddit/X posts (or >=1 post alongside
        a Tier-1/Tier-2 red flag) so a single unverified tweet never cries wolf.
    Returns None when no actionable risk signals are present.
    """
    signals: list[BuyerAlertSignal] = []
    recommended_checks: list[str] = []

    # --- Tier 1: Verified Spec / Label Red Flags ---
    if food_check is not None and food_check.pack_size_match == "mismatch":
        signals.append(
            BuyerAlertSignal(
                tier="verified_spec",
                category="pack_mismatch",
                title="Pack size mismatch against official label",
                detail=(
                    f"Listing states {food_check.pack_size or 'unknown pack'}, while the retrieved "
                    f"official label is for {food_check.official_pack_size or 'a different size'}."
                ),
                verified=True,
                evidence_urls=(
                    [food_check.official_label_url]
                    if food_check.official_label_url
                    else []
                ),
            )
        )
        recommended_checks.append(
            "Verify exact net quantity (g/mL) on the listing and physical pack before accepting delivery."
        )

    contradictions = [c for c in claims if c.status == "Contradiction"]
    if contradictions:
        attr_names = ", ".join(c.attribute for c in contradictions[:3])
        urls = list(
            dict.fromkeys(
                c.evidence_url for c in contradictions if c.evidence_url
            )
        )[:3]
        signals.append(
            BuyerAlertSignal(
                tier="verified_spec",
                category="spec_contradiction",
                title=f"{len(contradictions)} listing claim(s) contradict official specs",
                detail=f"Flagged: {attr_names}. Official manufacturer documentation disagrees with the listing.",
                verified=True,
                evidence_urls=urls,
            )
        )
        recommended_checks.append(
            "Cross-check the flagged specification(s) on the official manufacturer link before buying."
        )

    if internal_contradictions:
        attrs = ", ".join(ic.attribute for ic in internal_contradictions[:3])
        signals.append(
            BuyerAlertSignal(
                tier="verified_spec",
                category="internal_contradiction",
                title="Listing contradicts itself",
                detail=f"Conflicting {attrs} values appear in different parts of this marketplace page.",
                verified=True,
                evidence_urls=[],
            )
        )
        recommended_checks.append(
            "Confirm the exact variant/specification with the seller or check the model code on delivery."
        )

    if identity.variant_warning and (
        food_check is None or food_check.pack_size_match != "mismatch"
    ):
        signals.append(
            BuyerAlertSignal(
                tier="verified_spec",
                category="variant_risk",
                title="Possible model or regional variant mismatch",
                detail=identity.variant_warning,
                verified=True,
                evidence_urls=[],
            )
        )
        recommended_checks.append(
            "Confirm the exact India model number and official brand warranty before ordering."
        )

    # --- Tier 2: Independent Lab Report Failure ---
    if lab_evidence is not None and lab_evidence.verdict == "fail":
        batch_label = lab_evidence.tested_batch or "unknown batch"
        signals.append(
            BuyerAlertSignal(
                tier="lab_report",
                category="lab_failure",
                title=f"{lab_evidence.source_name} lab test reported FAIL",
                detail=(
                    f"Independent report for batch {batch_label} failed lab testing "
                    "(historical context when listing batch is unknown)."
                ),
                verified=True,
                evidence_urls=[lab_evidence.source_url],
            )
        )
        recommended_checks.append(
            "Inspect the linked independent lab report and compare the batch number on the physical pack."
        )

    has_verified_red_flag = len(signals) > 0

    # --- Tier 3: Corroborated Community Counterfeit / Scam Reports ---
    comm_urls, comm_labels = _detect_community_scam_evidence(community_notes)
    corroborated = len(comm_urls) >= 2 or (
        len(comm_urls) >= 1 and has_verified_red_flag
    )
    if corroborated and comm_labels:
        topics = ", ".join(comm_labels[:3])
        signals.append(
            BuyerAlertSignal(
                tier="community_pattern",
                category="counterfeit_scam_reports",
                title="Public posts mention counterfeit, tamper, or seller issues",
                detail=(
                    f"{len(comm_urls)} cited Reddit/X discussion(s) mention {topics} "
                    "for this product (unverified community reports)."
                ),
                verified=False,
                evidence_urls=comm_urls[:3],
            )
        )
        if identity.category == "packaged_food":
            recommended_checks.append(
                "Check tamper seal, expiry date, and authenticity code on delivery before consuming."
            )
        else:
            recommended_checks.append(
                "Verify seller rating and use open-box delivery inspection before sharing OTP."
            )

    if not signals:
        return None

    has_high_severity = any(
        s.category in ("spec_contradiction", "pack_mismatch", "lab_failure", "internal_contradiction")
        for s in signals
    )
    level = "high_risk" if (has_high_severity or len(signals) >= 2) else "caution"

    if has_verified_red_flag and any(s.tier == "community_pattern" for s in signals):
        headline = "High-risk buyer warning"
        summary = (
            "Verified listing discrepancies combined with public Reddit/X warnings "
            "were detected. Review evidence and verify authenticity before buying."
        )
    elif has_verified_red_flag:
        headline = (
            "Listing discrepancies detected"
            if has_high_severity
            else "Check variant details before buying"
        )
        summary = signals[0].detail
    else:
        headline = "Buyer warning · Unverified community reports"
        summary = (
            "Multiple public Reddit/X posts report counterfeit, tamper-seal, or seller "
            "issues for this product. Verify the seller and inspect on delivery."
        )

    # Deduplicate recommended checks preserving order
    dedup_checks = list(dict.fromkeys(recommended_checks))[:3]

    has_unverified_signal = any(not s.verified for s in signals)
    disclaimer = (
        "Includes unverified public Reddit/X buyer reports alongside automated checks. "
        "Does not prove this specific seller or listing is fraudulent — always inspect on delivery."
        if has_unverified_signal
        else "Generated from retrieved official manufacturer docs, listing text, and/or linked lab reports."
    )

    return BuyerAlert(
        level=level,
        headline=headline,
        summary=summary,
        signals=signals,
        recommended_checks=dedup_checks,
        disclaimer=disclaimer,
    )
