# Attributions — service d'analytique

Le moteur `engine.py` adapte des methodes du projet open source
Vibe-Trading (HKUDS), sous licence MIT.

- Depot : https://github.com/HKUDS/Vibe-Trading
- Commit audite : `7a67074c100804d692bb666776c65bf72702bea1`
- Methodes adaptees : metriques de backtest (`agent/backtest/metrics.py`),
  test Monte Carlo, bootstrap Sharpe CI, diagnostic walk-forward
  (`agent/backtest/validation.py`), episodes de drawdown (`agent/backtest/risk_xray*`).

Copyright (c) 2026 Vibe-Trading Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
