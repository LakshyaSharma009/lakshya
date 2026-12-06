# Lakshya: supply targets farmer collectives can actually hit

**Problem 6.4 · Agriculture & Food Processing.** Food processors cannot rely on Farmer Producer Organisations (FPOs) for steady supply, because FPOs don't know how much they will have, how good it will be, or how much members will actually deliver.

Lakshya doesn't just predict yield. It tells the FPO board **how much it can safely promise a buyer**, how confident it is (90% safe, 70% safe, most likely), and **what falling short would cost in rupees**. It also proves, on past seasons, that its confidence is honest. The board makes the final decision.

![stack](https://img.shields.io/badge/Python-LightGBM%20%C2%B7%20NumPy%20%C2%B7%20FastAPI-1f5a40) ![stack](https://img.shields.io/badge/React-Recharts%20%C2%B7%20Vite-e9a43a) ![tests](https://img.shields.io/badge/tests-24%20passing-2b7a55)

## What's in the app

| Screen | What the board / team gets |
|---|---|
| **Season outlook** | Safe promise levels for each crop and grade, how the number is built (harvest → grade → delivery → shared-shock margin), how the range narrows by stage, week-by-week deliveries with buyer windows, mandi vs FPO price, early-warning alerts |
| **Board decision room** | For any buyer request: *Safe / Balanced / Aggressive / Split contract* options, each with chance of shortfall, expected and bad-year penalty, and expected revenue. A live "if we promise X t" slider. Records the board's decision (the tool never signs) |
| **Side-selling & price** | Drag the mandi price: how many members still deliver, and what a ₹/kg top-up buys in extra safe tonnes (and what it costs) |
| **Contracts** | All buyers checked together: each simulated season's deliveries are allocated week by week, so the same tonne is never promised twice. Shows remaining safe headroom |
| **Season replay** | Re-run any past season stage by stage (sowing → mid-season → before harvest), then reveal what actually happened |
| **Honesty check** | Backtest over 16 crop-seasons: how often "90% safe" was really met, plot-level calibration curves, side-selling model check, automatic widening, and the comparison with naively adding up plot forecasts |
| **Buyer trust report** | A printable, shareable track record of promises vs deliveries, with FPO-level totals only |
| **Field & WhatsApp** | Agronomist visit list (plots that add most uncertainty) and a working WhatsApp/voice prototype in **Kannada and English**. A sowing report updates the forecast instantly |

## How the forecast works

1. **Yield:** LightGBM quantile models (9 quantiles) give a yield range for each member plot at each stage. Stage features: sowing records and history at sowing; plus IMD rainfall and Sentinel-2 NDVI (village-cluster level) mid-season; plus agronomist field checks before harvest.
2. **Honest ranges:** cross-fitted, **Mondrian split-conformal calibration** (implemented in `engine.py`). Members with no history and incomplete records get their own calibration groups, so missing data makes ranges wider, never narrower.
3. **Grade:** LightGBM regressors for the Grade A and A+B shares. Grade is learned only from produce that reached the collection point.
4. **Delivery / side-selling:** a logistic model of each member's chance to deliver, from the mandi-vs-FPO price gap, past delivery record and last season's payment delay.
5. **Combine:** 10,000 simulated seasons with a Gaussian copula. The district and village-cluster correlations are **estimated from past forecast errors**, not assumed. The same district shock moves the mandi price (bad harvest → higher prices → more side-selling). Harvest timing is simulated too, so contracts with delivery windows are counted correctly.
6. **Promise levels:** the 90%-safe volume is the 10th percentile of simulated deliveries. Each option gets its rupee cost from the contract's penalty, price and distress-sale terms.
7. **Honesty check:** a rolling-origin backtest (each season forecast only from earlier seasons). Ranges are widened automatically **only when misses are statistically too frequent** (binomial test), and the factor for season *Y* is learned only from seasons before *Y*.

### Backtest results (synthetic FPO, 2018–2025, tomato + onion = 16 seasons)

| Stage | "90% safe" kept | "70% safe" kept | Median error | Naive sum of plots: 90% kept |
|---|---|---|---|---|
| At sowing | 81% | 69% | 36% | 75% |
| Mid-season | 88% | 69% | 29% | 81% |
| Before harvest | 81% | 75% | 22% | 69% |

Plot-level calibration for members with history is within ±2 points of nominal at every quantile (e.g. stated 10% → observed 9.8%). With 16 seasons, 2–3 misses of a 90% promise is statistically consistent with an honest forecast. One of them is the 2019 tomato price spike, when members sold almost everything outside the FPO.

## Data: important

Real FPO records were not available, so **all data is synthetic**. It comes from `backend/lakshya/synth.py`: one FPO with 308 members in 12 village clusters, 2012–2026, tomato and onion, plus green chilli as a new crop in 2026. The generator deliberately includes the hard parts:

- shared rain and pest shocks, some visible only late in the season
- small plots, with satellite data at cluster level only
- missing sowing dates
- grades observed only for delivered produce
- price-driven side-selling, where bad seasons raise mandi prices

The current season also includes a **demo scenario**: tomato mandi prices are rising, which triggers the side-selling and "contracts at risk" alerts. The table schemas mirror the real sources (member sowing records, collection-point history, IMD weather, Sentinel-2 NDVI, Agmarknet prices, field visits), so real data can replace the generator without changing the models.

## Run it

**Requirements:** Python 3.11+ and Node 18+.

```powershell
.\run.ps1            # Windows: sets up, seeds (about 2 min the first time) and serves http://127.0.0.1:8000
.\run.ps1 -Reset     # regenerate data and models; resets demo contracts and WhatsApp reports
```

Manual setup on any OS:

```bash
python -m venv .venv && .venv/bin/pip install -r backend/requirements.txt   # Windows: .venv\Scripts\...
cd frontend && npm install && npx vite build && cd ..
cd backend && ../.venv/bin/python -m lakshya.seed        # data -> backtest -> models
../.venv/bin/python -m uvicorn lakshya.api:app --port 8000
```

- **Frontend dev mode:** `cd frontend && npm run dev` serves http://localhost:5173 and proxies `/api` to port 8000.
- **Tests:** `cd backend && ../.venv/bin/python -m pytest -q`. The tests run against a temporary copy of the database.
- **API docs:** http://127.0.0.1:8000/docs
- **PostgreSQL:** set `DATABASE_URL=postgresql+psycopg://...` and install `psycopg[binary]`. SQLite is the default.
- **Docker / deploy:** `docker build -t lakshya . && docker run -p 8000:8000 lakshya`. A single container serves both the app and the API. Works on Render, Railway, Fly.io and similar.

## Project layout

```
backend/lakshya/
  synth.py       synthetic FPO generator
  features.py    stage-aware features (no look-ahead)
  engine.py      yield / grade / delivery / price / timing models + Monte Carlo
  decisions.py   promise levels, rupee options, split contracts, ledger, top-ups
  backtest.py    honesty check + automatic widening
  reports.py     WhatsApp / voice parser (Kannada + English)
  service.py     caching service      api.py   FastAPI
  seed.py        build everything      db.py    schema (SQLAlchemy)
frontend/src/    React app (pages/, styles.css, i18n.jsx)
```

## Boundaries respected

- Every forecast states its confidence.
- The tool shows options and costs, never a single "do this". The board records its own decision.
- Buyers see FPO-level totals only. Member data stays with the FPO and is used with consent.
- Kannada interface strings are a first pass and should be reviewed by a native speaker before field use.
