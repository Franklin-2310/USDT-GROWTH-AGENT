# Service d'analytique Python (phase 25)

Service HTTP interne, sans etat, sans dependance externe. Il est appele
uniquement par le backend Express. Le frontend n'y accede jamais.

## Demarrage local

```bash
ANALYTICS_SERVICE_TOKEN=jeton-local ANALYTICS_PORT=8787 python analytics/service.py
```

## Endpoints

- `GET /health` : etat du service, sans jeton.
- `POST /v1/backtest` : metriques d'une courbe d'equite.
- `POST /v1/validate` : Monte Carlo, bootstrap Sharpe, walk-forward diagnostique, drapeaux de surapprentissage.
- `POST /v1/risk` : volatilite, VaR/ES historiques, episodes de drawdown, concentration, stress simple.
- `POST /v1/market` : rendement, volatilite, tendance, regime, anomalies, qualite des donnees.
- `POST /v1/report` : assemblage Markdown a partir de faits.

Tous les POST exigent l'en-tete `X-Analytics-Token`.

## Tests

```bash
python -m unittest discover -s analytics/tests -v
```

## Limites

- Aucun acces reseau, aucune base, aucun LLM.
- Aucun code genere par LLM n'est execute.
- Les resultats sont des simulations, jamais des conseils financiers.
