import math
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import engine  # noqa: E402
import service  # noqa: E402


def make_equity(n=120, start=100.0):
    points = []
    price = start
    for i in range(n):
        drift = 0.006 if i % 3 else -0.004
        price = price * (1 + drift + 0.002 * math.sin(i / 3))
        points.append({"timestampUtc": f"2026-01-{(i % 28) + 1:02d}T00:00:00Z", "equity": round(price, 4)})
    return points


def make_candles(n=90):
    out = []
    price = 100.0
    for i in range(n):
        price = price * (1 + 0.002 * math.sin(i / 4) + 0.001)
        out.append({"timestampUtc": f"2026-02-{(i % 28) + 1:02d}T00:00:00Z", "open": price * 0.995,
                    "high": price * 1.01, "low": price * 0.99, "close": price, "volume": 1000 + i})
    return out


class EngineTests(unittest.TestCase):
    def test_metrics_are_deterministic_and_finite(self):
        eq = make_equity()
        m1 = engine.compute_metrics(eq, "4h", 100.0)
        m2 = engine.compute_metrics(eq, "4h", 100.0)
        self.assertEqual(m1, m2)
        self.assertEqual(m1["barsPerYear"], 2190)
        self.assertGreater(m1["periods"], 0)
        self.assertLessEqual(m1["maxDrawdownPct"], 0)
        self.assertTrue(math.isfinite(m1["sharpe"]))

    def test_validation_reproducible(self):
        eq = make_equity()
        a = engine.analyze_validation(eq, "4h", 100.0, n_simulations=100, n_bootstrap=100, seed=7)
        b = engine.analyze_validation(eq, "4h", 100.0, n_simulations=100, n_bootstrap=100, seed=7)
        self.assertEqual(a, b)
        self.assertEqual(a["monteCarlo"]["nSimulations"], 100)
        self.assertIn(a["overfitRisk"], ("LOW", "MEDIUM", "HIGH"))
        self.assertIn("walkForward", a)
        self.assertNotIn("error", a["walkForward"])

    def test_synthetic_data_flag(self):
        eq = make_equity()
        r = engine.analyze_validation(eq, "4h", 100.0, 50, 50, 3, 1, data_quality={"isSynthetic": True})
        self.assertIn("SYNTHETIC_DATA", r["flags"])
        self.assertIn(r["overfitRisk"], ("MEDIUM", "HIGH"))

    def test_risk_drawdowns_and_var(self):
        eq = [
            {"timestampUtc": "2026-01-01T00:00:00Z", "equity": 100},
            {"timestampUtc": "2026-01-02T00:00:00Z", "equity": 110},
            {"timestampUtc": "2026-01-03T00:00:00Z", "equity": 88},
            {"timestampUtc": "2026-01-04T00:00:00Z", "equity": 95},
            {"timestampUtc": "2026-01-05T00:00:00Z", "equity": 112},
        ]
        r = engine.analyze_risk(eq, "1d", 100.0, [{"symbol": "BTC", "weightPct": 80}, {"symbol": "USDT", "weightPct": 20}])
        self.assertEqual(len(r["drawdowns"]), 1)
        self.assertAlmostEqual(r["drawdowns"][0]["depthPct"], -20.0, places=2)
        self.assertTrue(r["drawdowns"][0]["recovered"])
        self.assertEqual(r["concentration"]["holdings"], 2)
        self.assertEqual(len(r["stressScenarios"]), 3)
        self.assertGreaterEqual(r["var95Pct"], 0)

    def test_market_analysis(self):
        r = engine.analyze_market(make_candles(), "1d", "BTC/USDT")
        self.assertEqual(r["bars"], 90)
        self.assertIn(r["trend"], ("UPTREND", "DOWNTREND", "RANGE"))
        self.assertIn("dataQuality", r)
        self.assertEqual(r["dataQuality"]["nonPositivePrices"], 0)

    def test_invalid_input_rejected(self):
        with self.assertRaises(engine.InputError):
            engine.compute_metrics([{"equity": -1}], "1d")
        with self.assertRaises(engine.InputError):
            engine.analyze_market([], "1d", "BTC/USDT")

    def test_route_envelope(self):
        body = {"equityCurve": make_equity(), "timeframe": "4h", "initialCapitalUsdt": 100}
        r = service._route("/v1/validate", body)
        self.assertEqual(r["schemaVersion"], "1.0")
        self.assertEqual(r["isSimulationOnly"], True)
        self.assertEqual(len(r["dataHash"]), 64)


if __name__ == "__main__":
    unittest.main()
