"""Moteur analytique deterministe pour USDT Growth Agent.

Methodes adaptees de Vibe-Trading (HKUDS/Vibe-Trading, licence MIT) :
metriques de backtest, test de permutation Monte Carlo, intervalle de
confiance bootstrap du Sharpe, diagnostic de coherence walk-forward,
episodes de drawdown et mesure de risque. Le code est reecrit avec la
bibliotheque standard Python uniquement (aucune dependance externe).

Aucun resultat n'est un conseil financier. Tous les calculs sont des
simulations sur des donnees historiques.
"""

from __future__ import annotations

import hashlib
import json
import math
import random
import statistics
from datetime import datetime
from typing import Any

ENGINE_VERSION = "1.0.0"
SCHEMA_VERSION = "1.0"

BARS_PER_YEAR = {
    "15m": 35040,
    "1h": 8760,
    "4h": 2190,
    "1d": 365,
}


class InputError(ValueError):
    """Erreur de validation des entrees (HTTP 422)."""


def _bars_per_year(timeframe: str | None) -> int:
    return BARS_PER_YEAR.get(str(timeframe or "1d"), 365)


def _f(value: Any) -> float | None:
    try:
        x = float(value)
    except (TypeError, ValueError):
        return None
    return x if math.isfinite(x) else None


def _r(value: float | None, digits: int = 4) -> float | None:
    if value is None or not math.isfinite(value):
        return None
    return round(float(value), digits)


def data_hash(payload: Any) -> str:
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _parse_ts(value: Any) -> float | None:
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _equity_points(raw: Any, key: str = "equity") -> list[tuple[str | None, float]]:
    if not isinstance(raw, list):
        raise InputError(f"{key} doit etre une liste")
    if len(raw) > 5000:
        raise InputError(f"{key} depasse 5000 points")
    out: list[tuple[str | None, float]] = []
    for item in raw:
        if isinstance(item, dict):
            eq = _f(item.get("equity", item.get("value")))
            ts = item.get("timestampUtc") or item.get("timestamp")
        else:
            raise InputError(f"{key} contient un element invalide")
        if eq is None or eq <= 0:
            raise InputError(f"{key} doit contenir des valeurs positives finies")
        out.append((ts if isinstance(ts, str) else None, eq))
    if len(out) < 2:
        raise InputError(f"{key} doit contenir au moins 2 points")
    return out


def _returns_from_equity(equity: list[float], initial: float | None) -> list[float]:
    base = initial if initial is not None and initial > 0 else equity[0]
    if base <= 0:
        raise InputError("capital initial invalide")
    out: list[float] = []
    prev = base
    for eq in equity:
        out.append(eq / prev - 1.0)
        prev = eq
    return out


def _sharpe(returns: list[float], bpy: int) -> float:
    if len(returns) < 2:
        return 0.0
    std = statistics.pstdev(returns)
    if std <= 1e-12:
        return 0.0
    mean = statistics.fmean(returns)
    return (mean / std) * math.sqrt(bpy)


def _max_drawdown(equity: list[float]) -> float:
    """Retourne le drawdown maximal en valeur negative (convention Vibe)."""
    peak = equity[0]
    worst = 0.0
    for eq in equity:
        if eq > peak:
            peak = eq
        dd = eq / peak - 1.0 if peak > 0 else 0.0
        if dd < worst:
            worst = dd
    return worst


def compute_metrics(equity_raw: Any, timeframe: str = "1d", initial_capital: float | None = None,
                    trades: Any = None) -> dict[str, Any]:
    points = _equity_points(equity_raw, "equityCurve")
    equity = [p[1] for p in points]
    base = _f(initial_capital)
    if base is None or base <= 0:
        base = equity[0]
    returns = _returns_from_equity(equity, base)
    bpy = _bars_per_year(timeframe)
    total_return_pct = (equity[-1] / base - 1.0) * 100.0
    periods = len(returns)
    growth = equity[-1] / base
    ann_return_pct: float | None = None
    if growth > 0 and periods > 0:
        try:
            ann_return_pct = (growth ** (bpy / periods) - 1.0) * 100.0
            if abs(ann_return_pct) > 1e9:
                ann_return_pct = None
        except OverflowError:
            ann_return_pct = None
    mean = statistics.fmean(returns)
    std = statistics.pstdev(returns) if len(returns) > 1 else 0.0
    volatility_pct = std * math.sqrt(bpy) * 100.0
    sharpe = _sharpe(returns, bpy)
    downside = math.sqrt(sum(min(r, 0.0) ** 2 for r in returns) / len(returns)) if returns else 0.0
    sortino = (mean / downside) * math.sqrt(bpy) if downside > 1e-12 else None
    max_dd_pct = _max_drawdown(equity) * 100.0
    calmar = (ann_return_pct / abs(max_dd_pct)) if ann_return_pct is not None and abs(max_dd_pct) > 1e-9 else None

    trade_stats: dict[str, Any] = {"tradesCount": None, "winRatePct": None, "profitFactor": None}
    if isinstance(trades, list):
        pnls = [_f(t.get("pnl", t.get("pnlUsdt"))) for t in trades if isinstance(t, dict)]
        pnls_ok = [p for p in pnls if p is not None]
        if pnls_ok:
            wins = [p for p in pnls_ok if p > 0]
            losses = [p for p in pnls_ok if p < 0]
            gross_loss = abs(sum(losses))
            pf = (sum(wins) / gross_loss) if gross_loss > 1e-12 else None
            trade_stats = {
                "tradesCount": len(pnls_ok),
                "winRatePct": _r(len(wins) / len(pnls_ok) * 100.0, 2),
                "profitFactor": _r(pf, 4),
            }

    return {
        "periods": periods,
        "barsPerYear": bpy,
        "initialCapitalUsdt": _r(base, 2),
        "finalEquityUsdt": _r(equity[-1], 4),
        "netPnlPct": _r(total_return_pct, 4),
        "annualizedReturnPct": _r(ann_return_pct, 4),
        "volatilityPct": _r(volatility_pct, 4),
        "sharpe": _r(sharpe, 4),
        "sortino": _r(sortino, 4),
        "calmar": _r(calmar, 4),
        "maxDrawdownPct": _r(max_dd_pct, 4),
        **trade_stats,
    }


def _path_metrics(returns: list[float], bpy: int) -> dict[str, float]:
    equity = [1.0]
    for r in returns:
        equity.append(equity[-1] * (1.0 + r))
    return {"sharpe": _sharpe(returns, bpy), "maxDrawdown": _max_drawdown(equity)}


def monte_carlo_test(returns: list[float], n_simulations: int = 500, seed: int = 42,
                     bpy: int = 365) -> dict[str, Any]:
    """Permutation des rendements (test de significativite du chemin)."""
    n = max(20, min(2000, int(n_simulations)))
    if len(returns) < 5:
        return {"error": "il faut au moins 5 observations"}
    actual = _path_metrics(returns, bpy)
    rng = random.Random(int(seed))
    sh_values: list[float] = []
    sharpe_count = 0
    dd_count = 0
    for _ in range(n):
        shuffled = returns[:]
        rng.shuffle(shuffled)
        sim = _path_metrics(shuffled, bpy)
        sh_values.append(sim["sharpe"])
        if sim["sharpe"] >= actual["sharpe"]:
            sharpe_count += 1
        if sim["maxDrawdown"] >= actual["maxDrawdown"]:
            dd_count += 1
    sh_values.sort()
    def pct(p: float) -> float:
        idx = min(len(sh_values) - 1, max(0, int(round(p * (len(sh_values) - 1)))))
        return sh_values[idx]
    return {
        "actualSharpe": _r(actual["sharpe"], 4),
        "pValueSharpe": _r(sharpe_count / n, 4),
        "actualMaxDrawdownPct": _r(actual["maxDrawdown"] * 100.0, 4),
        "pValueMaxDrawdown": _r(dd_count / n, 4),
        "simulatedSharpeMean": _r(statistics.fmean(sh_values), 4),
        "simulatedSharpeStd": _r(statistics.pstdev(sh_values), 4),
        "simulatedSharpeP5": _r(pct(0.05), 4),
        "simulatedSharpeP95": _r(pct(0.95), 4),
        "nSimulations": n,
        "observations": len(returns),
        "seed": int(seed),
    }


def bootstrap_sharpe_ci(returns: list[float], n_bootstrap: int = 500, confidence: float = 0.95,
                        seed: int = 42, bpy: int = 365) -> dict[str, Any]:
    n = max(50, min(2000, int(n_bootstrap)))
    if len(returns) < 5:
        return {"error": "il faut au moins 5 observations"}
    conf = min(0.999, max(0.5, float(confidence)))
    rng = random.Random(int(seed))
    size = len(returns)
    values: list[float] = []
    for _ in range(n):
        sample = [returns[rng.randrange(size)] for _ in range(size)]
        values.append(_sharpe(sample, bpy))
    values.sort()
    alpha = (1.0 - conf) / 2.0
    def q(p: float) -> float:
        idx = min(len(values) - 1, max(0, int(round(p * (len(values) - 1)))))
        return values[idx]
    return {
        "observedSharpe": _r(_sharpe(returns, bpy), 4),
        "ciLower": _r(q(alpha), 4),
        "ciUpper": _r(q(1.0 - alpha), 4),
        "medianSharpe": _r(q(0.5), 4),
        "confidence": conf,
        "nBootstrap": n,
        "seed": int(seed),
    }


def walk_forward_analysis(equity: list[float], n_windows: int = 5, bpy: int = 365) -> dict[str, Any]:
    k = max(2, min(10, int(n_windows)))
    if len(equity) < k * 2:
        return {"error": "pas assez de points pour les fenetres"}
    size = len(equity) // k
    windows: list[dict[str, Any]] = []
    profitable = 0
    returns_list: list[float] = []
    sharpes: list[float] = []
    for i in range(k):
        start = i * size
        end = (i + 1) * size if i < k - 1 else len(equity)
        seg = equity[start:end + 1] if end < len(equity) else equity[start:end]
        if len(seg) < 2:
            continue
        ret = seg[-1] / seg[0] - 1.0
        seg_returns = [seg[j] / seg[j - 1] - 1.0 for j in range(1, len(seg))]
        sh = _sharpe(seg_returns, bpy)
        if ret > 0:
            profitable += 1
        returns_list.append(ret)
        sharpes.append(sh)
        windows.append({"index": i + 1, "returnPct": _r(ret * 100.0, 4), "sharpe": _r(sh, 4)})
    if not windows:
        return {"error": "aucune fenetre exploitable"}
    return {
        "analysisType": "window_consistency",
        "includesBoundaryReturns": True,
        "note": "Diagnostic de coherence des fenetres, pas un entrainement hors echantillon.",
        "nWindows": len(windows),
        "windows": windows,
        "profitableWindows": profitable,
        "consistencyRate": _r(profitable / len(windows), 4),
        "returnMeanPct": _r(statistics.fmean(returns_list) * 100.0, 4),
        "returnStdPct": _r(statistics.pstdev(returns_list) * 100.0, 4),
        "sharpeMean": _r(statistics.fmean(sharpes), 4),
        "sharpeStd": _r(statistics.pstdev(sharpes), 4),
    }


def drawdown_episodes(equity: list[float], timestamps: list[str | None]) -> list[dict[str, Any]]:
    episodes: list[dict[str, Any]] = []
    peak = equity[0]
    peak_idx = 0
    in_dd = False
    trough = equity[0]
    trough_idx = 0
    for i, eq in enumerate(equity):
        if eq >= peak:
            if in_dd:
                episodes.append({
                    "peakIndex": peak_idx, "troughIndex": trough_idx, "recoveryIndex": i,
                    "peakUtc": timestamps[peak_idx], "troughUtc": timestamps[trough_idx],
                    "recoveryUtc": timestamps[i],
                    "depthPct": _r((trough / peak - 1.0) * 100.0, 4),
                    "durationBars": i - peak_idx, "recovered": True,
                })
                in_dd = False
            peak = eq
            peak_idx = i
            trough = eq
            trough_idx = i
        else:
            if not in_dd:
                in_dd = True
                trough = eq
                trough_idx = i
            elif eq < trough:
                trough = eq
                trough_idx = i
    if in_dd:
        episodes.append({
            "peakIndex": peak_idx, "troughIndex": trough_idx, "recoveryIndex": None,
            "peakUtc": timestamps[peak_idx], "troughUtc": timestamps[trough_idx],
            "recoveryUtc": None,
            "depthPct": _r((trough / peak - 1.0) * 100.0, 4),
            "durationBars": len(equity) - 1 - peak_idx, "recovered": False,
        })
    episodes.sort(key=lambda e: e["depthPct"] or 0.0)
    return episodes[:5]


def _data_quality_candles(candles: list[dict[str, Any]]) -> dict[str, Any]:
    times = [_parse_ts(c.get("timestampUtc") or c.get("timestamp")) for c in candles]
    valid = [t for t in times if t is not None]
    duplicates = len(times) - len(set(times))
    nonpositive = sum(1 for c in candles if any((_f(c.get(k)) or 0) <= 0 for k in ("open", "high", "low", "close")))
    gaps = 0
    median_step = None
    if len(valid) >= 3:
        diffs = sorted(valid[i] - valid[i - 1] for i in range(1, len(valid)) if valid[i] > valid[i - 1])
        if diffs:
            median_step = diffs[len(diffs) // 2]
            gaps = sum(1 for d in diffs if median_step > 0 and d > median_step * 1.5)
    return {"bars": len(candles), "duplicateTimestamps": duplicates, "missingTimestamps": len(times) - len(valid),
            "gaps": gaps, "nonPositivePrices": nonpositive,
            "isSynthetic": bool(any(c.get("synthetic") for c in candles))}


def analyze_market(candles_raw: Any, timeframe: str = "1d", symbol: str = "", benchmark_candles: Any = None) -> dict[str, Any]:
    if not isinstance(candles_raw, list) or len(candles_raw) < 5:
        raise InputError("candles doit contenir au moins 5 bougies")
    if len(candles_raw) > 5000:
        raise InputError("candles depasse 5000 bougies")
    candles: list[dict[str, Any]] = []
    for c in candles_raw:
        if not isinstance(c, dict):
            raise InputError("bougie invalide")
        o, h, l, cl, v = (_f(c.get(k)) for k in ("open", "high", "low", "close", "volume"))
        if cl is None or cl <= 0 or o is None or h is None or l is None:
            raise InputError("bougie avec prix invalide")
        candles.append({"timestampUtc": c.get("timestampUtc") or c.get("timestamp"), "open": o, "high": h,
                        "low": l, "close": cl, "volume": v if v is not None else 0.0,
                        "synthetic": bool(c.get("synthetic"))})
    closes = [c["close"] for c in candles]
    bpy = _bars_per_year(timeframe)
    returns = [closes[i] / closes[i - 1] - 1.0 for i in range(1, len(closes))]
    std = statistics.pstdev(returns) if len(returns) > 1 else 0.0
    mean = statistics.fmean(returns) if returns else 0.0
    def sma(period: int) -> float | None:
        if len(closes) < period:
            return None
        return statistics.fmean(closes[-period:])
    sma20 = sma(20)
    sma50 = sma(50)
    last = closes[-1]
    if sma20 is not None and sma50 is not None:
        trend = "UPTREND" if last > sma20 > sma50 else "DOWNTREND" if last < sma20 < sma50 else "RANGE"
    elif sma20 is not None:
        trend = "UPTREND" if last > sma20 else "DOWNTREND"
    else:
        trend = "INSUFFICIENT_HISTORY"
    vol_pct = std * math.sqrt(bpy) * 100.0
    if trend == "INSUFFICIENT_HISTORY":
        regime = "INSUFFICIENT_HISTORY"
    elif vol_pct >= 80:
        regime = "HIGH_VOLATILITY"
    elif vol_pct >= 40:
        regime = "ELEVATED_VOLATILITY"
    else:
        regime = "NORMAL_VOLATILITY"
    anomalies: list[dict[str, Any]] = []
    threshold = max(3.0 * std, 0.02)
    for i, r in enumerate(returns):
        if abs(r) >= threshold:
            anomalies.append({"timestampUtc": candles[i + 1]["timestampUtc"], "returnPct": _r(r * 100.0, 4)})
    result: dict[str, Any] = {
        "symbol": symbol,
        "timeframe": timeframe,
        "bars": len(candles),
        "lastPrice": _r(last, 8),
        "periodReturnPct": _r((last / closes[0] - 1.0) * 100.0, 4),
        "annualizedVolatilityPct": _r(vol_pct, 4),
        "meanBarReturnPct": _r(mean * 100.0, 4),
        "sma20": _r(sma20, 8),
        "sma50": _r(sma50, 8),
        "trend": trend,
        "regime": regime,
        "maxDrawdownPct": _r(_max_drawdown(closes) * 100.0, 4),
        "anomalies": anomalies[:10],
        "dataQuality": _data_quality_candles(candles),
    }
    if isinstance(benchmark_candles, list) and len(benchmark_candles) >= 5:
        try:
            bcloses = [float(c["close"]) for c in benchmark_candles if isinstance(c, dict) and (_f(c.get("close")) or 0) > 0]
            n = min(len(returns), len(bcloses) - 1)
            if n >= 5:
                br = [bcloses[i] / bcloses[i - 1] - 1.0 for i in range(len(bcloses) - n, len(bcloses))]
                sr = returns[-n:]
                mb, ms = statistics.fmean(br), statistics.fmean(sr)
                cov = sum((sr[i] - ms) * (br[i] - mb) for i in range(n)) / n
                sb = statistics.pstdev(br)
                ss = statistics.pstdev(sr)
                corr = cov / (sb * ss) if sb > 1e-12 and ss > 1e-12 else None
                result["benchmarkCorrelation"] = _r(corr, 4)
                result["benchmarkBarsUsed"] = n
        except (TypeError, KeyError, ValueError):
            result["benchmarkCorrelation"] = None
    return result


def analyze_validation(equity_raw: Any, timeframe: str = "1d", initial_capital: float | None = None,
                       n_simulations: int = 500, n_bootstrap: int = 500, n_windows: int = 5,
                       seed: int = 42, trades: Any = None, data_quality: Any = None) -> dict[str, Any]:
    points = _equity_points(equity_raw, "equityCurve")
    equity = [p[1] for p in points]
    base = _f(initial_capital) or equity[0]
    returns = _returns_from_equity(equity, base)
    bpy = _bars_per_year(timeframe)
    metrics = compute_metrics(equity_raw, timeframe, base, trades)
    mc = monte_carlo_test(returns, n_simulations, seed, bpy)
    bs = bootstrap_sharpe_ci(returns, n_bootstrap, 0.95, seed, bpy)
    wf = walk_forward_analysis(equity, n_windows, bpy)
    flags: list[str] = []
    if len(returns) < 30:
        flags.append("INSUFFICIENT_DATA")
    if isinstance(data_quality, dict) and data_quality.get("isSynthetic"):
        flags.append("SYNTHETIC_DATA")
    if not isinstance(trades, list) or len(trades) < 10:
        flags.append("FEW_OR_MISSING_TRADES")
    if not mc.get("error") and (mc.get("pValueSharpe") or 1.0) > 0.10:
        flags.append("LOW_STATISTICAL_SIGNIFICANCE")
    if not bs.get("error") and bs.get("ciLower") is not None and bs["ciLower"] <= 0:
        flags.append("SHARPE_CI_INCLUDES_ZERO")
    if not wf.get("error") and (wf.get("consistencyRate") or 0.0) < 0.6:
        flags.append("INCONSISTENT_WINDOWS")
    severe = {"LOW_STATISTICAL_SIGNIFICANCE", "SHARPE_CI_INCLUDES_ZERO", "INCONSISTENT_WINDOWS", "SYNTHETIC_DATA"}
    severe_count = sum(1 for f in flags if f in severe)
    if severe_count >= 2:
        overfit = "HIGH"
    elif severe_count == 1:
        overfit = "MEDIUM"
    else:
        overfit = "LOW"
    return {
        "metrics": metrics,
        "monteCarlo": mc,
        "bootstrap": bs,
        "walkForward": wf,
        "overfitRisk": overfit,
        "flags": flags,
        "reproducible": True,
        "seed": int(seed),
        "dataQuality": data_quality if isinstance(data_quality, dict) else {"provided": False},
    }


def analyze_risk(equity_raw: Any, timeframe: str = "1d", initial_capital: float | None = None,
                 allocations: Any = None) -> dict[str, Any]:
    points = _equity_points(equity_raw, "equityCurve")
    equity = [p[1] for p in points]
    timestamps = [p[0] for p in points]
    base = _f(initial_capital) or equity[0]
    returns = _returns_from_equity(equity, base)
    sorted_r = sorted(returns)
    def quantile(p: float) -> float:
        idx = min(len(sorted_r) - 1, max(0, int(math.floor(p * (len(sorted_r) - 1)))))
        return sorted_r[idx]
    var95 = quantile(0.05)
    var99 = quantile(0.01)
    tail95 = [r for r in returns if r <= var95]
    tail99 = [r for r in returns if r <= var99]
    result: dict[str, Any] = {
        "bars": len(equity),
        "volatilityPct": _r(statistics.pstdev(returns) * math.sqrt(_bars_per_year(timeframe)) * 100.0, 4),
        "var95Pct": _r(abs(var95) * 100.0, 4),
        "es95Pct": _r(abs(statistics.fmean(tail95)) * 100.0, 4) if tail95 else None,
        "var99Pct": _r(abs(var99) * 100.0, 4),
        "es99Pct": _r(abs(statistics.fmean(tail99)) * 100.0, 4) if tail99 else None,
        "worstBarPct": _r(min(returns) * 100.0, 4) if returns else None,
        "bestBarPct": _r(max(returns) * 100.0, 4) if returns else None,
        "maxDrawdownPct": _r(_max_drawdown(equity) * 100.0, 4),
        "drawdowns": drawdown_episodes(equity, timestamps),
        "concentration": None,
        "stressScenarios": [],
    }
    if isinstance(allocations, list) and allocations:
        weights: list[float] = []
        for a in allocations:
            if not isinstance(a, dict):
                continue
            w = _f(a.get("weightPct"))
            if w is not None and w >= 0:
                weights.append(w)
        total = sum(weights)
        if total > 0 and weights:
            norm = [w / total for w in weights]
            hhi = sum(w * w for w in norm)
            result["concentration"] = {"holdings": len(norm), "hhi": _r(hhi, 4),
                                       "effectiveHoldings": _r(1.0 / hhi, 2) if hhi > 0 else None,
                                       "maxWeightPct": _r(max(norm) * 100.0, 2)}
        risky_pct = _f((allocations[0] or {}).get("riskyWeightPct")) if isinstance(allocations[0], dict) else None
        risky = (risky_pct if risky_pct is not None else 100.0) / 100.0
        for shock in (-10.0, -20.0, -30.0):
            result["stressScenarios"].append({"marketShockPct": shock, "estimatedPortfolioLossPct": _r(shock * risky, 4)})
    return result


def compose_report(title: str, sections: Any, disclaimer: str = "") -> dict[str, Any]:
    if not isinstance(sections, list):
        raise InputError("sections doit etre une liste")
    lines: list[str] = [f"# {str(title)[:200]}", ""]
    for sec in sections[:20]:
        if not isinstance(sec, dict):
            continue
        heading = str(sec.get("heading") or "Section")[:200]
        lines.append(f"## {heading}")
        lines.append("")
        facts = sec.get("lines") or []
        if isinstance(facts, list):
            for fact in facts[:40]:
                lines.append(f"- {str(fact)[:600]}")
        lines.append("")
    if disclaimer:
        lines.append("---")
        lines.append(str(disclaimer)[:1000])
    return {"markdown": "\n".join(lines).strip() + "\n", "title": str(title)[:200], "sections": len(sections)}
