"""Tests for the per-chain promotion scorecard."""

from __future__ import annotations

import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from savecheck.pricing.aggregates import PricePoint  # noqa: E402
from savecheck.pricing.scorecard import (  # noqa: E402
    MIN_SCORED_PROMOS,
    find_promotions,
    score_chain,
)

REF = date(2026, 12, 14)


def days(price: str, span: range, promo: bool = False) -> list[PricePoint]:
    return [PricePoint.of(REF - timedelta(days=d), price, is_promo=promo) for d in span]


HONEST = days("3.00", range(10, 60)) + days("2.00", range(0, 10), promo=True)
MISLEADING = days("3.00", range(10, 60)) + days("3.50", range(0, 10), promo=True)
PROMO_ONLY = days("2.00", range(0, 60), promo=True)


def test_long_promotion_counts_once():
    assert [p.honest for p in find_promotions(HONEST)] == [True]
    card = score_chain("X", [HONEST], REF)
    assert (card["real"], card["fake"], card["total_promos"]) == (1, 0, 1)


def test_regular_price_between_promos_makes_two_promotions():
    points = (
        days("3.00", range(20, 60))
        + days("2.00", range(15, 20), promo=True)
        + days("3.00", range(5, 15))
        + days("2.50", range(0, 5), promo=True)
    )
    # The second is dearer than the first one 15 days earlier: no new low.
    assert [p.honest for p in find_promotions(points)] == [True, False]


def test_same_price_as_earlier_promo_is_still_honest():
    points = (
        days("3.00", range(20, 60))
        + days("2.00", range(15, 20), promo=True)
        + days("3.00", range(5, 15))
        + days("2.00", range(0, 5), promo=True)
    )
    assert [p.honest for p in find_promotions(points)] == [True, True]


def test_promotion_without_prior_price_is_unverified():
    gap = days("3.00", range(50, 60)) + days("2.00", range(0, 10), promo=True)
    assert [p.honest for p in find_promotions(PROMO_ONLY)] == [None]
    assert [p.honest for p in find_promotions(gap)] == [None]


def test_promo_only_chain_gets_no_score():
    card = score_chain("Kaufland", [PROMO_ONLY] * 100, REF)
    assert card["real_pct"] is None
    assert (card["real"], card["fake"], card["unverified"]) == (0, 0, 100)


def test_score_needs_enough_promotions():
    below = score_chain("X", [HONEST] * (MIN_SCORED_PROMOS - 1), REF)
    enough = score_chain("X", [HONEST] * 15 + [MISLEADING] * 5, REF)
    assert below["real_pct"] is None
    assert enough["real_pct"] == 75


def test_old_promotions_and_rare_products_are_skipped():
    ended = days("3.00", range(50, 80)) + days("2.00", range(40, 50), promo=True)
    ended += days("3.00", range(0, 40))
    rare = days("3.00", range(40, 60)) + days("2.00", range(0, 2), promo=True)
    card = score_chain("X", [ended, rare], REF)
    assert card["total_promos"] == 0
    assert card["products_tracked"] == 1
