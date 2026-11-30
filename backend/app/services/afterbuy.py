from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from app.schemas.afterbuy import (
    AfterBuyResult,
    CostAssumption,
    CostLineItem,
    UsagePresetId,
    UsagePresetOption,
    YearlyCostPoint,
)
from app.schemas.specpolice import ProductCategory, SpecPoliceResult

DEFAULT_INDIA_TARIFF_INR_PER_KWH = 8.0


def _utcnow_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _r(value: float) -> float:
    return round(float(value), 2)


def _detect_printer_type(listing_snapshot: dict[str, Any]) -> str:
    haystack = " ".join(
        [
            str(listing_snapshot.get("title") or ""),
            " ".join(str(x) for x in (listing_snapshot.get("highlights") or [])),
            " ".join(
                f"{k} {v}"
                for k, v in (listing_snapshot.get("specs") or {}).items()
            ),
        ]
    ).lower()
    if any(tok in haystack for tok in ("ecotank", "smart tank", "ink tank", "inktank", "pixma g", "g2010", "g3010", "l3250", "l3210")):
        return "ink_tank"
    if any(tok in haystack for tok in ("laser", "laserjet", "toner")):
        return "laser"
    return "ink_cartridge"


def _has_specpolice_limitation(
    spec_result: SpecPoliceResult | dict[str, Any] | None,
    keywords: tuple[str, ...],
) -> bool:
    if spec_result is None:
        return False
    limitations = (
        spec_result.hidden_limitations
        if isinstance(spec_result, SpecPoliceResult)
        else spec_result.get("hidden_limitations") or []
    )
    for item in limitations:
        text = (
            f"{item.title} {item.explanation}".lower()
            if hasattr(item, "title")
            else f"{item.get('title', '')} {item.get('explanation', '')}".lower()
        )
        if any(kw in text for kw in keywords):
            return True
    return False


def _listing_mentions(listing_snapshot: dict[str, Any], keywords: tuple[str, ...]) -> bool:
    haystack = " ".join(
        [
            str(listing_snapshot.get("title") or ""),
            " ".join(str(x) for x in (listing_snapshot.get("highlights") or [])),
            " ".join(
                f"{k} {v}"
                for k, v in (listing_snapshot.get("specs") or {}).items()
            ),
        ]
    ).lower()
    return any(kw in haystack for kw in keywords)


def _presets_for_category(category: ProductCategory) -> list[UsagePresetOption]:
    if category == "printers":
        return [
            UsagePresetOption(
                id="light",
                label="Light",
                description="Home / student (~50 pages/month)",
                parameters={"pages_per_month": 50},
            ),
            UsagePresetOption(
                id="moderate",
                label="Moderate",
                description="Family / WFH (~200 pages/month)",
                parameters={"pages_per_month": 200},
            ),
            UsagePresetOption(
                id="heavy",
                label="Heavy",
                description="Small office (~600 pages/month)",
                parameters={"pages_per_month": 600},
            ),
        ]
    if category == "smartphones":
        return [
            UsagePresetOption(
                id="light",
                label="Light",
                description="Calls & messaging (~1 charge/1.5 days)",
                parameters={"charges_per_week": 5, "battery_swap_yr3": 0},
            ),
            UsagePresetOption(
                id="moderate",
                label="Moderate",
                description="Daily social, camera & streaming (1 charge/day)",
                parameters={"charges_per_week": 7, "battery_swap_yr3": 1},
            ),
            UsagePresetOption(
                id="heavy",
                label="Heavy",
                description="Power user / gaming (1.5 charges/day + battery swap)",
                parameters={"charges_per_week": 11, "battery_swap_yr3": 1},
            ),
        ]
    if category == "laptops":
        return [
            UsagePresetOption(
                id="light",
                label="Light",
                description="Browsing & study (~3 hrs/day)",
                parameters={"daily_hours": 3},
            ),
            UsagePresetOption(
                id="moderate",
                label="Moderate",
                description="Work / college daily (~7 hrs/day)",
                parameters={"daily_hours": 7},
            ),
            UsagePresetOption(
                id="heavy",
                label="Heavy",
                description="Dev / creator heavy load (~11 hrs/day)",
                parameters={"daily_hours": 11},
            ),
        ]
    if category == "air_conditioners":
        return [
            UsagePresetOption(
                id="light",
                label="Light",
                description="Nighttime summer use (~4 hrs/day, 6 mo/yr)",
                parameters={"daily_hours": 4, "active_months_per_year": 6},
            ),
            UsagePresetOption(
                id="moderate",
                label="Moderate",
                description="Home daily cooling (~8 hrs/day, 7 mo/yr)",
                parameters={"daily_hours": 8, "active_months_per_year": 7},
            ),
            UsagePresetOption(
                id="heavy",
                label="Heavy",
                description="WFH / hot climate (~12 hrs/day, 9 mo/yr)",
                parameters={"daily_hours": 12, "active_months_per_year": 9},
            ),
        ]
    if category == "water_purifiers":
        return [
            UsagePresetOption(
                id="light",
                label="Light",
                description="1–2 people (~8 L/day)",
                parameters={"liters_per_day": 8},
            ),
            UsagePresetOption(
                id="moderate",
                label="Moderate",
                description="Family of 3–4 (~15 L/day)",
                parameters={"liters_per_day": 15},
            ),
            UsagePresetOption(
                id="heavy",
                label="Heavy",
                description="Large family / high TDS (~25 L/day)",
                parameters={"liters_per_day": 25},
            ),
        ]
    return [
        UsagePresetOption(
            id="light",
            label="Light",
            description="Occasional household use",
            parameters={"multiplier": 0.65},
        ),
        UsagePresetOption(
            id="moderate",
            label="Moderate",
            description="Standard daily Indian household use",
            parameters={"multiplier": 1.0},
        ),
        UsagePresetOption(
            id="heavy",
            label="Heavy",
            description="Frequent / intensive daily use",
            parameters={"multiplier": 1.45},
        ),
    ]


class AfterBuyService:
    """
    Phase 3B AfterBuy long-term ownership cost analyzer (INR, India-calibrated).
    Combines real marketplace upfront price, SpecPolice hidden-limitation add-ons,
    and transparent category benchmarks across Light / Moderate / Heavy usage presets.
    """

    def estimate(
        self,
        *,
        listing_snapshot: dict[str, Any],
        spec_result: SpecPoliceResult | dict[str, Any] | None = None,
        preset: UsagePresetId = "moderate",
        electricity_tariff_inr: float | None = None,
    ) -> AfterBuyResult:
        tariff = electricity_tariff_inr or DEFAULT_INDIA_TARIFF_INR_PER_KWH
        price_raw = listing_snapshot.get("price_inr")
        upfront_price = float(price_raw) if isinstance(price_raw, (int, float)) and price_raw > 0 else None
        base_upfront = upfront_price or 0.0

        category: ProductCategory = "other"
        if isinstance(spec_result, SpecPoliceResult):
            category = spec_result.identity.category
        elif isinstance(spec_result, dict) and isinstance(spec_result.get("identity"), dict):
            cat_val = spec_result["identity"].get("category")
            if isinstance(cat_val, str):
                category = cat_val  # type: ignore[assignment]

        presets = _presets_for_category(category)
        breakdown: list[CostLineItem] = []
        assumptions: list[CostAssumption] = []

        # 1. Upfront listing price
        breakdown.append(
            CostLineItem(
                category="upfront",
                label="Marketplace Purchase Price",
                year_1_inr=_r(base_upfront),
                year_3_inr=_r(base_upfront),
                year_5_inr=_r(base_upfront),
                source_type="listing_price",
                note=(
                    f"Extracted directly from listing ({listing_snapshot.get('marketplace', 'marketplace')})."
                    if upfront_price is not None
                    else "Listing price was unavailable; upfront cost set to ₹0 (ongoing costs still shown)."
                ),
            )
        )

        # 2. Missing essentials surfaced by SpecPolice hidden limitations
        missing_essentials = 0.0
        if category == "smartphones" and (
            _has_specpolice_limitation(spec_result, ("power adapter", "charger"))
            or _listing_mentions(listing_snapshot, ("iphone 15", "iphone 16", "galaxy s24", "galaxy s25"))
        ):
            adapter_cost = 1900.0
            missing_essentials += adapter_cost
            source_t = (
                "specpolice_finding"
                if _has_specpolice_limitation(spec_result, ("power adapter", "charger"))
                else "india_benchmark"
            )
            breakdown.append(
                CostLineItem(
                    category="accessories",
                    label="USB-C Power Adapter (Not in Box)",
                    year_1_inr=adapter_cost,
                    year_3_inr=adapter_cost,
                    year_5_inr=adapter_cost,
                    source_type=source_t,
                    note="Official box excludes wall charger; budgeted at ₹1,900 India retail benchmark.",
                )
            )
            assumptions.append(
                CostAssumption(
                    key="Missing Wall Charger",
                    value="₹1,900 one-time",
                    source_type=source_t,
                    note="Flagged when official specs state power adapter is sold separately.",
                )
            )

        if category == "printers" and _has_specpolice_limitation(
            spec_result, ("usb cable", "cable not included", "cable sold separately")
        ):
            cable_cost = 350.0
            missing_essentials += cable_cost
            breakdown.append(
                CostLineItem(
                    category="accessories",
                    label="USB Printer Cable (Sold Separately)",
                    year_1_inr=cable_cost,
                    year_3_inr=cable_cost,
                    year_5_inr=cable_cost,
                    source_type="specpolice_finding",
                    note="Flagged by SpecPolice from official manufacturer documentation.",
                )
            )

        # 3. Category-specific recurring cost models
        summary = self._populate_category_costs(
            category=category,
            listing_snapshot=listing_snapshot,
            preset=preset,
            tariff=tariff,
            base_upfront=base_upfront,
            missing_essentials=missing_essentials,
            breakdown=breakdown,
            assumptions=assumptions,
        )

        # Aggregate totals
        yr1_total = _r(sum(item.year_1_inr for item in breakdown))
        yr3_total = _r(sum(item.year_3_inr for item in breakdown))
        yr5_total = _r(sum(item.year_5_inr for item in breakdown))
        ongoing_3yr = _r(max(0.0, yr3_total - base_upfront))
        ongoing_5yr = _r(max(0.0, yr5_total - base_upfront))
        monthly_3yr = _r(yr3_total / 36.0)

        # Build 5-year cumulative projection (interpolating Year 2 & Year 4 smoothly)
        ongoing_yr1 = max(0.0, yr1_total - base_upfront)
        ongoing_yr2 = ongoing_yr1 + (ongoing_3yr - ongoing_yr1) * 0.5
        ongoing_yr4 = ongoing_3yr + (ongoing_5yr - ongoing_3yr) * 0.5
        yearly_ongoing = [ongoing_yr1, ongoing_yr2, ongoing_3yr, ongoing_yr4, ongoing_5yr]

        yearly_projection: list[YearlyCostPoint] = []
        for idx, cum_ongoing in enumerate(yearly_ongoing, start=1):
            yearly_projection.append(
                YearlyCostPoint(
                    year=idx,
                    label=f"Year {idx}",
                    upfront_inr=_r(base_upfront),
                    ongoing_inr=_r(cum_ongoing),
                    cumulative_inr=_r(base_upfront + cum_ongoing),
                )
            )

        return AfterBuyResult(
            category=category,
            selected_preset=preset,
            available_presets=presets,
            upfront_price_inr=_r(upfront_price) if upfront_price is not None else None,
            missing_essentials_inr=_r(missing_essentials),
            year_1_total_inr=yr1_total,
            year_3_total_inr=yr3_total,
            year_5_total_inr=yr5_total,
            ongoing_3yr_inr=ongoing_3yr,
            ongoing_5yr_inr=ongoing_5yr,
            monthly_effective_3yr_inr=monthly_3yr,
            cost_driver_summary=summary,
            breakdown=breakdown,
            yearly_projection=yearly_projection,
            assumptions=assumptions,
            computed_at=_utcnow_iso(),
        )

    def _populate_category_costs(
        self,
        *,
        category: ProductCategory,
        listing_snapshot: dict[str, Any],
        preset: UsagePresetId,
        tariff: float,
        base_upfront: float,
        missing_essentials: float,
        breakdown: list[CostLineItem],
        assumptions: list[CostAssumption],
    ) -> str:
        if category == "printers":
            printer_type = _detect_printer_type(listing_snapshot)
            pages_per_month = {"light": 50, "moderate": 200, "heavy": 600}[preset]
            pages_per_year = pages_per_month * 12

            if printer_type == "ink_tank":
                cost_per_page = 0.20
                type_label = "Ink Tank"
                annual_maint = 400.0 if preset != "heavy" else 800.0
            elif printer_type == "laser":
                cost_per_page = 1.25
                type_label = "Laser Toner"
                annual_maint = 600.0 if preset != "heavy" else 1200.0
            else:
                cost_per_page = 3.50
                type_label = "Ink Cartridge"
                annual_maint = 500.0

            # Starter ink covers part of Year 1 (approx 200 pages for cartridge, 1500 for ink tank)
            starter_pages = 1500 if printer_type == "ink_tank" else (500 if printer_type == "laser" else 150)
            y1_ink = max(0.0, (pages_per_year - starter_pages)) * cost_per_page
            y3_ink = max(0.0, (pages_per_year * 3 - starter_pages)) * cost_per_page
            y5_ink = max(0.0, (pages_per_year * 5 - starter_pages)) * cost_per_page

            # Paper (~₹0.55/sheet A4 75gsm ream in India)
            paper_per_page = 0.55
            y1_paper = pages_per_year * paper_per_page
            y3_paper = pages_per_year * 3 * paper_per_page
            y5_paper = pages_per_year * 5 * paper_per_page

            # Electricity (modest standby + print ~12-30 kWh/yr)
            annual_kwh = {"light": 12.0, "moderate": 20.0, "heavy": 38.0}[preset]
            annual_energy = annual_kwh * tariff

            breakdown.extend(
                [
                    CostLineItem(
                        category="consumables",
                        label=f"{type_label} Ink / Toner",
                        year_1_inr=_r(y1_ink),
                        year_3_inr=_r(y3_ink),
                        year_5_inr=_r(y5_ink),
                        source_type="india_benchmark",
                        note=f"Estimated at ₹{cost_per_page:.2f}/page for {pages_per_month} pages/mo (net of starter ink).",
                    ),
                    CostLineItem(
                        category="consumables",
                        label="A4 Paper (75 GSM)",
                        year_1_inr=_r(y1_paper),
                        year_3_inr=_r(y3_paper),
                        year_5_inr=_r(y5_paper),
                        source_type="india_benchmark",
                        note="₹275 per 500-sheet A4 ream (~₹0.55/page).",
                    ),
                    CostLineItem(
                        category="energy",
                        label="Electricity Usage",
                        year_1_inr=_r(annual_energy),
                        year_3_inr=_r(annual_energy * 3),
                        year_5_inr=_r(annual_energy * 5),
                        source_type="india_benchmark",
                        note=f"~{annual_kwh:.0f} kWh/year at ₹{tariff:.1f}/kWh Indian residential tariff.",
                    ),
                    CostLineItem(
                        category="maintenance",
                        label="Printhead / Service Allowance",
                        year_1_inr=0.0,
                        year_3_inr=_r(annual_maint * 2),
                        year_5_inr=_r(annual_maint * 4),
                        source_type="india_benchmark",
                        note="Post-warranty cleaning / roller maintenance allowance.",
                    ),
                ]
            )
            assumptions.extend(
                [
                    CostAssumption(
                        key="Printer Architecture",
                        value=type_label,
                        source_type="india_benchmark",
                        note=f"Inferred from listing specs/title; benchmark ₹{cost_per_page:.2f}/page.",
                    ),
                    CostAssumption(
                        key="Monthly Print Volume",
                        value=f"{pages_per_month} pages/month ({preset})",
                        source_type="india_benchmark",
                        note="Switch usage preset above to recalculate instantly.",
                    ),
                    CostAssumption(
                        key="Electricity Tariff",
                        value=f"₹{tariff:.1f}/kWh",
                        source_type="india_benchmark",
                        note="Average Indian urban domestic electricity rate.",
                    ),
                ]
            )
            if printer_type == "ink_cartridge" and base_upfront > 0 and y3_ink > base_upfront:
                return (
                    f"High consumable alert: 3-year {type_label.lower()} ink costs (₹{y3_ink:,.0f}) "
                    f"exceed the printer's ₹{base_upfront:,.0f} sticker price at {pages_per_month} pages/month."
                )
            if printer_type == "ink_tank":
                return (
                    f"Low running cost: {type_label} ink averages ~₹{cost_per_page:.2f}/page "
                    f"(₹{y3_ink:,.0f} over 3 years at {pages_per_month} pages/month)."
                )
            return (
                f"Estimated 3-year ink/toner and paper spend is ₹{y3_ink + y3_paper:,.0f} "
                f"at {pages_per_month} pages/month ({preset} preset)."
            )

        if category == "smartphones":
            # Case + tempered glass replacement
            accessories_yr1 = 1200.0
            accessories_yr3 = 2000.0
            accessories_yr5 = 2800.0

            # Battery replacement in Year 3 for moderate/heavy, Year 4 for light
            is_flagship = base_upfront >= 45000
            battery_cost = 6500.0 if is_flagship else 2200.0
            batt_yr3 = battery_cost if preset in ("moderate", "heavy") else 0.0
            batt_yr5 = battery_cost

            # Charging electricity (~6-14 kWh/yr)
            annual_kwh = {"light": 6.0, "moderate": 9.0, "heavy": 14.0}[preset]
            annual_energy = annual_kwh * tariff

            breakdown.extend(
                [
                    CostLineItem(
                        category="accessories",
                        label="Case & Screen Protection",
                        year_1_inr=accessories_yr1,
                        year_3_inr=accessories_yr3,
                        year_5_inr=accessories_yr5,
                        source_type="india_benchmark",
                        note="Protective case + periodic tempered glass replacements.",
                    ),
                    CostLineItem(
                        category="maintenance",
                        label="Battery Replacement Allowance",
                        year_1_inr=0.0,
                        year_3_inr=batt_yr3,
                        year_5_inr=batt_yr5,
                        source_type="india_benchmark",
                        note=(
                            f"Authorized service battery swap benchmark (₹{battery_cost:,.0f} for "
                            f"{'flagship' if is_flagship else 'mid-range'} tier)."
                        ),
                    ),
                    CostLineItem(
                        category="energy",
                        label="Charging Electricity",
                        year_1_inr=_r(annual_energy),
                        year_3_inr=_r(annual_energy * 3),
                        year_5_inr=_r(annual_energy * 5),
                        source_type="india_benchmark",
                        note=f"~{annual_kwh:.0f} kWh/year at ₹{tariff:.1f}/kWh.",
                    ),
                ]
            )
            assumptions.extend(
                [
                    CostAssumption(
                        key="Battery Service Tier",
                        value=f"₹{battery_cost:,.0f} swap",
                        source_type="india_benchmark",
                        note="Expected after ~800–1000 charge cycles (Year 3 for Moderate/Heavy).",
                    ),
                    CostAssumption(
                        key="Electricity Tariff",
                        value=f"₹{tariff:.1f}/kWh",
                        source_type="india_benchmark",
                        note="Average Indian domestic electricity rate.",
                    ),
                ]
            )
            if missing_essentials > 0:
                return (
                    f"Upfront price dominates smartphone TCO, plus ₹{missing_essentials:,.0f} in "
                    f"missing box essentials and a projected ₹{batt_yr3:,.0f} Year-3 battery allowance."
                )
            return (
                f"Smartphone running costs are modest; main 3-year ongoing cost is accessories and "
                f"battery upkeep (~₹{accessories_yr3 + batt_yr3:,.0f})."
            )

        if category == "laptops":
            daily_hours = {"light": 3, "moderate": 7, "heavy": 11}[preset]
            avg_watts = 45.0 if preset != "heavy" else 65.0
            annual_kwh = (avg_watts * daily_hours * 320) / 1000.0
            annual_energy = annual_kwh * tariff

            # Flag DOS laptops (like HP Professional 15 DOS) transparently!
            is_dos = _listing_mentions(listing_snapshot, ("dos", "free dos", "freedos"))
            if is_dos:
                assumptions.append(
                    CostAssumption(
                        key="Operating System (DOS)",
                        value="No Windows license included",
                        source_type="listing_price",
                        note="Listing ships with DOS: ₹0 if using Linux, or ~₹8,000–₹11,000 if buying retail Windows 11 separately (not forced into total).",
                    )
                )

            battery_swap = 4500.0 if preset != "light" else 0.0
            service_cost = 1200.0  # thermal paste / fan cleaning every 2 yrs
            breakdown.extend(
                [
                    CostLineItem(
                        category="energy",
                        label="Electricity Usage",
                        year_1_inr=_r(annual_energy),
                        year_3_inr=_r(annual_energy * 3),
                        year_5_inr=_r(annual_energy * 5),
                        source_type="india_benchmark",
                        note=f"~{avg_watts:.0f}W average × {daily_hours} hrs/day at ₹{tariff:.1f}/kWh.",
                    ),
                    CostLineItem(
                        category="maintenance",
                        label="Battery & Thermal Servicing",
                        year_1_inr=0.0,
                        year_3_inr=_r(battery_swap + service_cost),
                        year_5_inr=_r(4500.0 + service_cost * 2),
                        source_type="india_benchmark",
                        note="Battery replacement around Year 3–4 plus dust/thermal servicing.",
                    ),
                ]
            )
            assumptions.append(
                CostAssumption(
                    key="Daily Laptop Usage",
                    value=f"{daily_hours} hrs/day ({preset})",
                    source_type="india_benchmark",
                    note=f"Power draw ~{avg_watts:.0f}W at ₹{tariff:.1f}/kWh.",
                )
            )
            dos_note = " Note: ships with DOS (add retail Windows cost if needed)." if is_dos else ""
            return (
                f"3-year laptop ongoing cost is ~₹{annual_energy * 3 + battery_swap + service_cost:,.0f} "
                f"(electricity + battery/service).{dos_note}"
            )

        if category == "air_conditioners":
            hours = {"light": 4, "moderate": 8, "heavy": 12}[preset]
            months = {"light": 6, "moderate": 7, "heavy": 9}[preset]
            avg_kw = 0.85 if _listing_mentions(listing_snapshot, ("5 star", "5-star")) else 1.1
            annual_kwh = avg_kw * hours * (months * 30)
            annual_energy = annual_kwh * tariff
            annual_service = 1400.0

            breakdown.extend(
                [
                    CostLineItem(
                        category="energy",
                        label="Cooling Electricity",
                        year_1_inr=_r(annual_energy),
                        year_3_inr=_r(annual_energy * 3),
                        year_5_inr=_r(annual_energy * 5),
                        source_type="india_benchmark",
                        note=f"~{annual_kwh:.0f} kWh/yr ({hours} hrs/day × {months} mo) at ₹{tariff:.1f}/kWh.",
                    ),
                    CostLineItem(
                        category="maintenance",
                        label="Annual AC Wet Servicing",
                        year_1_inr=annual_service,
                        year_3_inr=annual_service * 3,
                        year_5_inr=annual_service * 5,
                        source_type="india_benchmark",
                        note="2× jet-pump cleanings/year benchmark in India.",
                    ),
                ]
            )
            assumptions.append(
                CostAssumption(
                    key="Cooling Energy Model",
                    value=f"{annual_kwh:.0f} kWh/yr @ ₹{tariff:.1f}/kWh",
                    source_type="india_benchmark",
                    note="Electricity is the #1 ownership cost driver for Indian ACs.",
                )
            )
            return (
                f"Electricity is the biggest cost driver: ~₹{annual_energy * 3:,.0f} over 3 years "
                f"at {hours} hrs/day ({months} months/yr)."
            )

        if category == "water_purifiers":
            annual_filters = {"light": 3200.0, "moderate": 4200.0, "heavy": 5500.0}[preset]
            annual_energy = 15.0 * tariff
            breakdown.extend(
                [
                    CostLineItem(
                        category="consumables",
                        label="RO/UV Filter & Membrane Kits",
                        year_1_inr=0.0,
                        year_3_inr=_r(annual_filters * 2),
                        year_5_inr=_r(annual_filters * 4),
                        source_type="india_benchmark",
                        note="Annual sediment/carbon/RO filter kit starting Year 2.",
                    ),
                    CostLineItem(
                        category="energy",
                        label="Electricity Usage",
                        year_1_inr=_r(annual_energy),
                        year_3_inr=_r(annual_energy * 3),
                        year_5_inr=_r(annual_energy * 5),
                        source_type="india_benchmark",
                        note=f"~15 kWh/yr at ₹{tariff:.1f}/kWh.",
                    ),
                ]
            )
            assumptions.append(
                CostAssumption(
                    key="Filter Replacement Cycle",
                    value=f"₹{annual_filters:,.0f}/year (from Year 2)",
                    source_type="india_benchmark",
                    note="Standard Indian municipal/borewell TDS filter schedule.",
                )
            )
            return (
                f"Filter & membrane replacements dominate ownership cost: ~₹{annual_filters * 4:,.0f} "
                f"over 5 years ({preset} household usage)."
            )

        # Generic appliance / TV / refrigerator / washing machine / audio / other
        mult = {"light": 0.65, "moderate": 1.0, "heavy": 1.45}[preset]
        annual_kwh = {
            "refrigerators": 260.0,
            "televisions": 140.0,
            "washing_machines": 120.0,
            "audio_wearables": 4.0,
            "other": 60.0,
        }.get(category, 60.0) * mult
        annual_energy = annual_kwh * tariff
        annual_maint = (600.0 if category != "audio_wearables" else 300.0) * mult

        breakdown.extend(
            [
                CostLineItem(
                    category="energy",
                    label="Estimated Electricity",
                    year_1_inr=_r(annual_energy),
                    year_3_inr=_r(annual_energy * 3),
                    year_5_inr=_r(annual_energy * 5),
                    source_type="india_benchmark",
                    note=f"~{annual_kwh:.0f} kWh/yr at ₹{tariff:.1f}/kWh.",
                ),
                CostLineItem(
                    category="maintenance",
                    label="Upkeep & Wear Allowance",
                    year_1_inr=0.0,
                    year_3_inr=_r(annual_maint * 2),
                    year_5_inr=_r(annual_maint * 4),
                    source_type="india_benchmark",
                    note="Post-warranty servicing / consumables benchmark.",
                ),
            ]
        )
        assumptions.append(
            CostAssumption(
                key="Electricity Tariff",
                value=f"₹{tariff:.1f}/kWh",
                source_type="india_benchmark",
                note=f"Scaled by {preset} usage preset ({mult:.2f}×).",
            )
        )
        return (
            f"Estimated 3-year ongoing electricity and upkeep cost is "
            f"₹{annual_energy * 3 + annual_maint * 2:,.0f} ({preset} preset)."
        )
