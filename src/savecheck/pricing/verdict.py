"""The promotion "traffic light" verdict.

Given the rolling statistics for a product, decide whether a price is a real
deal (green), an unremarkable / cosmetic one (yellow), or a misleading "fake"
promotion (red). The fake-promo test follows the spirit of the EU Omnibus
directive: a discount must be measured against the lowest price applied in the
30 days *before* the promotion, not against an inflated "old price" on the tag.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from enum import Enum

from .aggregates import WINDOW_DAYS, PricePoint, PriceStats, compute_stats


class Verdict(str, Enum):
    """User-facing traffic-light states."""

    REAL = "green"  # genuinely cheap right now
    COSMETIC = "yellow"  # ordinary price or a trivial discount
    FAKE = "red"  # advertised as a promo but you are not actually saving
    UNKNOWN = "gray"  # not enough price history to judge


@dataclass(frozen=True)
class VerdictConfig:
    """Tunable thresholds. Defaults are sensible starting points, not gospel."""

    min_sample_90: int = 10  # need at least this many observations to judge
    real_discount: Decimal = Decimal("0.07")  # >=7% below the 90-day median
    cosmetic_discount: Decimal = Decimal("0.02")  # >=2% counts as a small real cut
    near_floor_pct: Decimal = Decimal("0.05")  # within 5% of the 90-day low


@dataclass(frozen=True)
class VerdictResult:
    verdict: Verdict
    reason: str  # short, user-facing (Bulgarian) explanation
    discount_vs_median: Decimal | None  # fraction, e.g. Decimal("0.12") == 12%
    stats: PriceStats


def evaluate(
    stats: PriceStats,
    is_promo: bool,
    cfg: VerdictConfig | None = None,
    has_regular_price: bool = True,
) -> VerdictResult:
    """Turn rolling stats + a promo flag into a verdict.

    ``is_promo`` is whether the item is currently advertised as a promotion
    (e.g. has a struck-through old price). It is what separates a misleading
    "fake" promo from a simply unremarkable everyday price.

    ``has_regular_price`` is whether the window holds at least one non-promo
    observation. Without one the 90-day median is itself a promo price, so it
    cannot show that a discount is missing.
    """
    cfg = cfg or VerdictConfig()

    # Cold start: not enough history to say anything trustworthy.
    if (
        stats.current_price is None
        or stats.median_90 is None
        or stats.min_90 is None
        or stats.median_90 <= 0
        or stats.sample_size_90 < cfg.min_sample_90
    ):
        return VerdictResult(
            verdict=Verdict.UNKNOWN,
            reason="Няма достатъчно история на цената, за да преценим.",
            discount_vs_median=None,
            stats=stats,
        )

    current = stats.current_price
    discount = (stats.median_90 - current) / stats.median_90
    near_floor = current <= stats.min_90 * (Decimal(1) + cfg.near_floor_pct)
    pct = (discount * 100).quantize(Decimal("1"))

    # ── the Omnibus reference ────────────────────────────────────────────
    # min_30_prior is the lowest price seen in [ref-30, ref-1].
    #
    # When it is None nothing was observed in that window at all — a product
    # that dropped out of the feed and reappeared. There is then no reference
    # to test against, and treating that as a pass would let a promotion we
    # cannot verify through as REAL on the 90-day median alone. Absence of a
    # reference is not evidence the discount is honest. Neither is it evidence
    # of fakery, so an advertised promo lands on UNKNOWN.
    if stats.min_30_prior is None:
        if is_promo:
            return VerdictResult(
                verdict=Verdict.UNKNOWN,
                reason="Няма цени от предходните 30 дни, за да проверим отстъпката.",
                discount_vs_median=discount,
                stats=stats,
            )
        # Not advertised as a promo: no verdict to overturn, but we also cannot
        # claim the price sits at a 30-day floor we have never observed.
        cheaper_than_prior = False
    else:
        # Deliberately <=, not <.
        #
        # The prior window includes promo days, so from the second day of any
        # multi-day promotion it already contains today's price and equality is
        # the normal case, not an edge case. A strict < looks like the stricter
        # and more honest test; it would in fact flip every week-long promotion
        # to FAKE on its second day. See test_ongoing_promo_stays_real_after_
        # first_day.
        cheaper_than_prior = current <= stats.min_30_prior

    beats_history = (
        discount >= cfg.real_discount and near_floor and cheaper_than_prior
    )

    # Only promo prices on record (Kaufland reports nothing else to KZP). The
    # promo would be compared with itself, come out at ~0% and be called fake
    # with no evidence. A price that beats even the earlier promos still
    # stands as REAL: the missing regular price could only make it better.
    if is_promo and not has_regular_price and not beats_history:
        return VerdictResult(
            verdict=Verdict.UNKNOWN,
            reason="Не сме виждали обичайната цена, за да проверим отстъпката.",
            discount_vs_median=None,
            stats=stats,
        )

    # Headline anti-fake-promo case: marketed as a deal, but you pay the same as
    # (or more than) the recent 30-day low.
    if is_promo and not cheaper_than_prior:
        return VerdictResult(
            verdict=Verdict.FAKE,
            reason="Фалшива промоция: не е по-евтино от обичайното за последните 30 дни.",
            discount_vs_median=discount,
            stats=stats,
        )

    if beats_history:
        return VerdictResult(
            verdict=Verdict.REAL,
            reason=f"Реално намаление: {pct}% под обичайната цена, близо до 90-дневното дъно.",
            discount_vs_median=discount,
            stats=stats,
        )

    if discount >= cfg.cosmetic_discount:
        return VerdictResult(
            verdict=Verdict.COSMETIC,
            reason=f"Малка реална отстъпка: {pct}% под обичайната цена.",
            discount_vs_median=discount,
            stats=stats,
        )

    # No meaningful discount. If it is being sold as a promo, that is misleading.
    if is_promo:
        return VerdictResult(
            verdict=Verdict.FAKE,
            reason="Фалшива промоция: цената е на нивото на обичайната.",
            discount_vs_median=discount,
            stats=stats,
        )

    return VerdictResult(
        verdict=Verdict.COSMETIC,
        reason="Обичайна цена — нищо особено в момента.",
        discount_vs_median=discount,
        stats=stats,
    )


def evaluate_series(
    points: list[PricePoint],
    reference_day: date,
    is_promo: bool,
    current_price: Decimal | None = None,
    cfg: VerdictConfig | None = None,
) -> VerdictResult:
    """Convenience wrapper: compute stats from raw points, then evaluate."""
    stats = compute_stats(points, reference_day, current_price=current_price)
    window_start = reference_day - timedelta(days=WINDOW_DAYS)
    has_regular_price = any(
        not p.is_promo and window_start <= p.day <= reference_day for p in points
    )
    return evaluate(
        stats, is_promo=is_promo, cfg=cfg, has_regular_price=has_regular_price
    )
