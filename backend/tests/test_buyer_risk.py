from __future__ import annotations

from app.schemas.specpolice import (
    ClaimCounts,
    CommunityNotes,
    CommunitySourceLink,
    LabEvidence,
    ProductIdentity,
    SpecClaim,
)
from app.services.buyer_risk import evaluate_buyer_alert


def _base_identity(category: str = "packaged_food") -> ProductIdentity:
    return ProductIdentity(
        brand="Amul",
        model="High Protein Blueberry Shake",
        category=category,  # type: ignore[arg-type]
        variant_match_status="exact",
    )


def test_clean_product_with_normal_reviews_produces_no_buyer_alert() -> None:
    notes = CommunityNotes(
        summary="Buyers like the taste and value, though it goes out of stock often.",
        positives=["Great taste and budget friendly."],
        watchouts=["Frequently out of stock on quick-commerce apps."],
        sources=[
            CommunitySourceLink(
                title="Amul Blueberry Shake review",
                url="https://www.reddit.com/r/Fitness_India/comments/1/review/",
                platform="reddit",
                snippet="Tastes smooth and hits 20g protein easily.",
            ),
            CommunitySourceLink(
                title="Amul shake thread",
                url="https://x.com/user1/status/111",
                platform="twitter",
                snippet="Always out of stock in my PIN code.",
            ),
        ],
        retrieved_at="2026-12-01T00:00:00Z",
    )
    alert = evaluate_buyer_alert(
        identity=_base_identity(),
        counts=ClaimCounts(matched=2),
        claims=[],
        internal_contradictions=[],
        community_notes=notes,
    )
    assert alert is None


def test_single_uncorroborated_scam_post_never_triggers_alert() -> None:
    notes = CommunityNotes(
        summary="Mixed feedback.",
        watchouts=["One comment claimed their pack seemed fake."],
        sources=[
            CommunitySourceLink(
                title="Is this shake fake?",
                url="https://www.reddit.com/r/Fitness_India/comments/2/single/",
                platform="reddit",
                snippet="Felt fake to me, not sure.",
            ),
            CommunitySourceLink(
                title="Good protein shake",
                url="https://x.com/user2/status/222",
                platform="twitter",
                snippet="Solid 20g protein drink.",
            ),
        ],
        retrieved_at="2026-12-01T00:00:00Z",
    )
    alert = evaluate_buyer_alert(
        identity=_base_identity(),
        counts=ClaimCounts(matched=2),
        claims=[],
        internal_contradictions=[],
        community_notes=notes,
    )
    assert alert is None


def test_two_distinct_reddit_x_scam_posts_trigger_caution_buyer_warning() -> None:
    notes = CommunityNotes(
        summary="Multiple buyers warned about counterfeit units and broken seals.",
        watchouts=["Buyers reported broken seals and counterfeit sellers."],
        sources=[
            CommunitySourceLink(
                title="Warning: fake whey delivered with broken seal",
                url="https://www.reddit.com/r/Fitness_India/comments/3/fake_whey/",
                platform="reddit",
                snippet="Received a counterfeit tub with tampered seal from marketplace seller.",
            ),
            CommunitySourceLink(
                title="Scam alert on this supplement listing",
                url="https://x.com/buyer99/status/333",
                platform="twitter",
                snippet="Total scam, expired stock delivered with fake hologram.",
            ),
        ],
        retrieved_at="2026-12-01T00:00:00Z",
    )
    alert = evaluate_buyer_alert(
        identity=_base_identity(),
        counts=ClaimCounts(matched=1),
        claims=[],
        internal_contradictions=[],
        community_notes=notes,
    )
    assert alert is not None
    assert alert.level == "caution"
    assert "unverified" in alert.headline.lower()
    assert len(alert.signals) == 1
    assert alert.signals[0].tier == "community_pattern"
    assert alert.signals[0].verified is False
    assert len(alert.signals[0].evidence_urls) == 2
    assert "does not prove" in alert.disclaimer.lower()


def test_verified_spec_contradiction_plus_community_report_escalates_to_high_risk() -> None:
    contradiction = SpecClaim(
        attribute="Connectivity",
        marketplace_value="Wi-Fi 6",
        official_value="USB 2.0 Only",
        status="Contradiction",
        severity="high",
        explanation="Official HP datasheet states USB-only connectivity.",
        evidence_url="https://support.hp.com/in-en/doc",
        evidence_snippet="USB 2.0 only",
        retrieved_at="2026-12-01T00:00:00Z",
    )
    notes = CommunityNotes(
        summary="One thread reported a seller scam sending refurbished units.",
        sources=[
            CommunitySourceLink(
                title="Marketplace scam: refurbished printer sold as new",
                url="https://www.reddit.com/r/IndianGaming/comments/4/printer_scam/",
                platform="reddit",
                snippet="Seller shipped a refurbished sold as new unit with broken seal.",
            )
        ],
        retrieved_at="2026-12-01T00:00:00Z",
    )
    alert = evaluate_buyer_alert(
        identity=_base_identity(category="printers"),
        counts=ClaimCounts(contradiction=1),
        claims=[contradiction],
        internal_contradictions=[],
        community_notes=notes,
    )
    assert alert is not None
    assert alert.level == "high_risk"
    assert len(alert.signals) == 2
    assert alert.signals[0].verified is True
    assert alert.signals[1].verified is False
    assert any("open-box" in tip.lower() for tip in alert.recommended_checks)


def test_trustified_lab_fail_triggers_high_risk_lab_failure_signal() -> None:
    failed_lab = LabEvidence(
        source_name="Trustified",
        source_url="https://trustified.in/pass-fail/sample?report_id=999",
        product_name="Sample Protein",
        brand="SampleBrand",
        verdict="fail",
        lab_name="Eurofins",
        report_date="24 Nov 2026",
        tested_batch="BAD123",
        batch_match_status="historical_context",
        context_note="Historical context",
    )
    alert = evaluate_buyer_alert(
        identity=_base_identity(),
        counts=ClaimCounts(matched=1),
        claims=[],
        internal_contradictions=[],
        lab_evidence=failed_lab,
    )
    assert alert is not None
    assert alert.level == "high_risk"
    assert alert.signals[0].tier == "lab_report"
    assert alert.signals[0].category == "lab_failure"
    assert "BAD123" in alert.signals[0].detail
