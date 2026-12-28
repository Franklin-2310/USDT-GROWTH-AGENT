"""Service HTTP interne pour les analyses quantitatives.

Bibliotheque standard uniquement. Aucune base de donnees, aucun LLM,
aucun acces reseau sortant. Le service recoit des donnees JSON et renvoie
des resultats deterministes. Il doit rester injoignable depuis le frontend.
"""

from __future__ import annotations

import hmac
import json
import os
import sys
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import engine

SCHEMA_VERSION = engine.SCHEMA_VERSION
ENGINE_VERSION = engine.ENGINE_VERSION
MAX_BODY_BYTES = 2_000_000


def _now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class PayloadTooLarge(Exception):
    pass


def _route(path: str, body: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise engine.InputError("corps JSON objet attendu")
    if path == "/v1/backtest":
        candles = body.get("candles")
        quality = body.get("dataQuality")
        if isinstance(candles, list):
            quality = engine._data_quality_candles(candles)
            if isinstance(body.get("dataQuality"), dict) and body["dataQuality"].get("isSynthetic"):
                quality["isSynthetic"] = True
        result = engine.compute_metrics(
            body.get("equityCurve"), str(body.get("timeframe") or "1d"),
            body.get("initialCapitalUsdt"), body.get("trades"),
        )
        result["dataQuality"] = quality or {"provided": False}
    elif path == "/v1/validate":
        result = engine.analyze_validation(
            body.get("equityCurve"), str(body.get("timeframe") or "1d"),
            body.get("initialCapitalUsdt"),
            n_simulations=body.get("nSimulations", 500),
            n_bootstrap=body.get("nBootstrap", 500),
            n_windows=body.get("nWindows", 5),
            seed=body.get("seed", 42),
            trades=body.get("trades"),
            data_quality=body.get("dataQuality"),
        )
    elif path == "/v1/risk":
        result = engine.analyze_risk(
            body.get("equityCurve"), str(body.get("timeframe") or "1d"),
            body.get("initialCapitalUsdt"), body.get("allocations"),
        )
    elif path == "/v1/market":
        result = engine.analyze_market(
            body.get("candles"), str(body.get("timeframe") or "1d"),
            str(body.get("symbol") or ""), body.get("benchmarkCandles"),
        )
    elif path == "/v1/report":
        result = engine.compose_report(
            str(body.get("title") or "Rapport analytique"),
            body.get("sections"), str(body.get("disclaimer") or ""),
        )
    else:
        raise KeyError(path)
    return {
        "schemaVersion": SCHEMA_VERSION,
        "engineVersion": ENGINE_VERSION,
        "computedAtUtc": _now(),
        "dataHash": engine.data_hash(body),
        "isSimulationOnly": True,
        **result,
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "AnalyticsService/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        # Pas de corps, pas de jeton, pas de donnee utilisateur dans les logs.
        sys.stderr.write("[analytics] %s %s\n" % (self.command, self.path.split("?", 1)[0]))

    def _send(self, status: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(raw)

    def _error(self, status: int, code: str, message: str) -> None:
        self._send(status, {"error": {"code": code, "message": message}})

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path == "/health":
            self._send(200, {"status": "ok", "service": "analytics", "version": ENGINE_VERSION,
                             "schemaVersion": SCHEMA_VERSION})
            return
        self._error(404, "NOT_FOUND", "route inconnue")

    def do_POST(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        expected = os.environ.get("ANALYTICS_SERVICE_TOKEN", "")
        if not expected:
            self._error(503, "ANALYTICS_TOKEN_NOT_CONFIGURED", "jeton du service non configure")
            return
        provided = self.headers.get("X-Analytics-Token", "")
        if not provided or not hmac.compare_digest(provided, expected):
            self._error(401, "UNAUTHORIZED", "jeton invalide")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = -1
        if length < 0:
            self._error(400, "BAD_REQUEST", "Content-Length invalide")
            return
        if length > MAX_BODY_BYTES:
            self._error(413, "PAYLOAD_TOO_LARGE", "corps trop volumineux")
            return
        try:
            raw = self.rfile.read(length) if length else b"{"
            body = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._error(400, "BAD_REQUEST", "JSON invalide")
            return
        try:
            result = _route(path, body)
        except KeyError:
            self._error(404, "NOT_FOUND", "route inconnue")
            return
        except engine.InputError as exc:
            self._error(422, "VALIDATION_ERROR", str(exc))
            return
        except (ValueError, TypeError, OverflowError, ZeroDivisionError) as exc:
            sys.stderr.write(f"[analytics] erreur de calcul: {type(exc).__name__}\n")
            self._error(422, "VALIDATION_ERROR", "donnees invalides pour le calcul")
            return
        except Exception as exc:  # noqa: BLE001
            sys.stderr.write(f"[analytics] erreur interne: {type(exc).__name__}\n")
            self._error(500, "INTERNAL_ERROR", "erreur interne")
            return
        self._send(200, result)


def main() -> None:
    port = int(os.environ.get("ANALYTICS_PORT", os.environ.get("PORT", "8787")))
    host = os.environ.get("ANALYTICS_HOST", "127.0.0.1")
    server = ThreadingHTTPServer((host, port), Handler)
    sys.stderr.write(f"[analytics] ecoute sur {host}:{port}\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
