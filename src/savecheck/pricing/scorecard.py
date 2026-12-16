"""Per-chain promotion scorecard ("Battle of the Titans").

Counts promotions, not promo days. A promotion is an unbroken run of promo
observations for one offering, however many days it lasts. It is judged once,
on its first day: honest if that price is at or below the lowest price of the
30 days before it started, which is the Omnibus reference.

A promotion we never saw start, or with nothing observed in the 30 days before
it, has no reference. It is counted as ``unverified`` and stays out of the
score. Kaufland reports only promo prices, so all of its promotions land here.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, timedelta

from .aggregates import PRIOR_DAYS, PricePoint

SCORECARD_DAYS = 30
MIN_RECENT_OBS = 3  # same "regular assortment" filter as products.js
MIN_SCORED_PROMOS = 20  # below this a percentage says nothing about a chain


@dataclass(frozen=True)
class Promotion:
    """One promotion: an unbroken run of promo observations."""

    start: date
    end: date
    honest: bool | None  # None when there is no reference price


def find_promotions(points: Iterable[PricePoint]) -> list[Promotion]:
    """Split one offering's history into promotions and judge each one."""
    pts = sorted(points, key=lambda p: p.day)
    promotions: list[Promotion] = []
    i = 0
    while i < len(pts):
        if not pts[i].is_promo:
            i += 1
            continue
        first = i
        while i + 1 < len(pts) and pts[i + 1].is_promo:
            i += 1
        start = pts[first]
        prior_start = start.day - timedelta(days=PRIOR_DAYS)
        prior = [p.price for p in pts[:first] if prior_start <= p.day < start.day]
        honest = start.price <= min(prior) if prior else None
        promotions.append(Promotion(start.day, pts[i].day, honest))
        i += 1
    return promotions


def score_chain(
    chain: str, histories: Iterable[list[PricePoint]], ref: date
) -> dict:
    """Score one chain on the promotions active in the last 30 days.

    ``real_pct`` is None when fewer than ``MIN_SCORED_PROMOS`` promotions could
    be checked. The UI then shows "not enough data" instead of a rank.
    """
    window_start = ref - timedelta(days=SCORECARD_DAYS)
    real = fake = unverified = tracked = 0
    for points in histories:
        points = [p for p in points if p.day <= ref]
        if sum(1 for p in points if p.day >= window_start) < MIN_RECENT_OBS:
            continue
        tracked += 1
        for promo in find_promotions(points):
            if promo.end < window_start:
                continue
            if promo.honest is None:
                unverified += 1
            elif promo.honest:
                real += 1
            else:
                fake += 1
    total = real + fake
    return {
        "chain": chain,
        "real": real,
        "fake": fake,
        "unverified": unverified,
        "total_promos": total,
        "real_pct": round(100 * real / total) if total >= MIN_SCORED_PROMOS else None,
        "products_tracked": tracked,
    }
