# Lakshya: supply promises farmer collectives can actually keep

**Problem 6.4 · Agriculture & Food Processing.** Food processors cannot rely on Farmer Producer Organisations (FPOs) for steady supply, because FPOs don't know how much they will have, how good it will be, or how much members will actually deliver.

Lakshya tells an FPO **how much it can safely promise a buyer**, at three levels (Safe: met in 9 of 10 seasons; Balanced: 7 of 10; Risky: 1 of 2), and **what falling short would cost in rupees**. It checks on past seasons that "9 of 10" is honest. The board decides and signs; Lakshya never marks a contract signed by itself.

![This season: how much the FPO can still safely promise](docs/screenshots/home.jpg)

| A buyer is asking | Track record | Buyer report |
|---|---|---|
| ![Slider with the firm and optional split](docs/screenshots/buyer-asking.jpg) | ![Safe kept in 14 of 16 past seasons](docs/screenshots/track-record.jpg) | ![Printable report with FPO totals only](docs/screenshots/buyer-report.jpg) |

## Try it in 3 minutes

1. Start it (`.\run.ps1` on Windows, `./run.sh` on macOS or Linux; see [Run it](#run-it)), open http://127.0.0.1:8000 and enter the staff PIN `2468`.
2. **This season**: the big number is how much tomato the FPO can still promise and meet in 9 of 10 seasons. Drag the "A buyer is asking for" slider past it and watch the advice change from a firm promise to a firm part plus an optional part.
3. **Buyer requests › A buyer is asking**: enter a buyer and tonnes, compare Safe, Balanced, Risky and a split contract, each with its expected penalty in rupees, then see the effect on every other contract before recording it.
4. **Record › Delivery**: log a delivery by grade. Contract progress on Buyer requests updates straight away.
5. **Track record**: was "9 in 10" honest on past seasons? Step through a season with the replay.
6. **Share with buyer**: the printable report a processor sees, with FPO totals only.
7. Switch the language to ಕನ್ನಡ at the top right at any point.

## What's in the app

| Area | Who uses it | What it does |
|---|---|---|
| **This season** | Manager | Quick-read tiles: Safe to sell (Grade A or A or B), Balanced, Risky, signed, still safe, and the change since last week. A season timeline bar, a mandi vs FPO price tile, and up to three things that need attention. Charts (how sure we are by stage, deliveries week by week, price history) stay folded away. |
| **Buyer requests** | Board | Every contract with how often it would be met and what has been delivered so far, filtered by status and sorted by delivery window, tonnes, buyer or price. A 4-step flow for a new request: terms, options (Safe, Balanced, Risky, Split contract, the buyer's ask, or your own number) with one loss box each, the effect on all other contracts, then "Record as proposed". Signing and deleting go through a confirmation, and delete has Undo. |
| **Members, Deliveries, Sowing report, Field visits, Import from Excel** | Field staff, collection point | Under the **Record** button. Members: search, filter by village or crop, sort by name, village, area or join year, add and edit. Delivery (kg per grade, optimistic save with Undo, a plausibility check, running total for the day), sowing report (acres and guntas, GPS / village / coordinates, Soil Health Card), field visit (ranked visit list, photo, satellite greenness chart), import from Excel or CSV with a row-by-row preview, and a simulated WhatsApp chat (linked from Import). |
| **Settings** | Manager | FPO details (name, season, crops, villages), FPO prices, date and stage, data sources, retrain, close season. |
| **Track record** | Board, manager | How often past Safe promises were kept, a season replay you can step through, why adding up farms separately is wrong, and details for analysts. |
| **Buyer report** (`/report`) | Buyers | A standalone, printable page with FPO totals only. No PIN needed and no member data. |

All staff screens need the staff PIN (`LAKSHYA_STAFF_PIN`, default `2468`; the PIN screen shows the default only in demo mode). The interface is in English and Kannada.

## Field questions answered

| Question from the problem statement | Where Lakshya answers it |
|---|---|
| How far off are the volume estimates? | **Track record**: kept / not kept per season, the season replay, and the coverage tables for analysts. |
| Which grades does the buyer pay for? | The **grade rule** on every request and on the home screen: Grade A only, or Grade A or B. |
| Why do members sell elsewhere? | The **delivery model** (price gap, payment delay, past record) and the **price risk panel** with top-up costs. |
| What do members record? | **Sowing report** and the **WhatsApp** simulator (sowing, crop condition, harvest date, location). |
| What happens on a shortfall? | **Rupee penalties** for every option: expected penalty, penalty in a bad year, and the buyer's extra cost. |
| How can a forecast be made credible to a buyer? | The **buyer report**: promised vs delivered for every past season, worked out only from what was known at the time. |

## How the forecast works

1. **Yield:** LightGBM quantile models give a yield range for each member plot at each stage. Features: sowing record, member history and optional Soil Health Card values at sowing; plus rainfall and crop greenness mid-season; plus field visits before harvest. Missing values are filled with the village median plus a "missing" flag.
2. **Honest ranges:** cross-fitted **Mondrian split-conformal calibration**. Members with no history, incomplete records and self-reported harvests get their own calibration groups, so missing data makes ranges wider, never narrower.
3. **Grade:** models for the Grade A and A+B shares, learned only from produce that reached the collection point.
4. **Delivery (side-selling):** a logistic model of each member's chance to deliver, from the mandi-vs-FPO price gap, past delivery record and last season's payment delay.
5. **Combine:** 10,000 simulated seasons with a Gaussian copula. District and village correlations are estimated from past forecast errors, with a floor when there are few seasons. The same district shock moves the mandi price (bad harvest, higher prices, more side-selling). Harvest timing is simulated too, so delivery dates in contracts are counted correctly.
6. **Promise levels:** Safe is the 10th percentile of simulated deliveries, Balanced the 30th, Risky the 50th.
7. **Checking it:** a rolling-origin backtest (each season forecast only from earlier seasons). Ranges are widened only when misses are statistically too frequent (one-sided binomial test), and the factor for season *Y* is learned only from seasons before *Y*.

Re-simulating after any data change takes well under a second (the warm `/api/advisor` call measured 9 to 22 ms locally). Retraining runs only on "Close season" or "Retrain models", as a background job with a progress bar; the old models keep serving until the new ones are ready.

## Backtest (synthetic FPO, 2018 to 2025, tomato and onion, 16 seasons)

| Stage | Safe kept, v1 | Safe kept, v2 | Balanced kept, v1 | Balanced kept, v2 | Typical error (WAPE), v1 | v2 | Adding up farms: Safe kept, v1 | v2 |
|---|---|---|---|---|---|---|---|---|
| At sowing | 81% | 81% | 69% | 69% | 36% | 35% | 75% | 75% |
| Mid-season | 88% | 88% | 69% | 69% | 29% | 29% | 81% | 75% |
| Before harvest | 81% | 81% | 75% | 75% | 22% | 21% | 69% | 69% |

**Why the numbers moved, and why they barely did.** v2 removed two things a real FPO never has: the harvest amount of members who sold elsewhere, and an invented `soil_score`. The first reseed after that was worse (Safe kept 81 / 81 / 69%, forecasts about 13% high, widening stuck at 2.0). That was two bugs, not the honesty changes themselves: the delivery and timing models were being trained only on plots with a weighed harvest, which drops exactly the members who side-sold, and the dependence between farms was estimated from self-reported harvests as well as weighed ones. Both were fixed (the delivery model now trains on every completed plot; dependence uses weighed rows only). The numbers then came back close to v1. Nothing was tuned to get back to 90%. With 16 seasons, 2 or 3 misses of a 9-in-10 promise is within normal luck; one miss is the 2019 tomato price spike, when members sold almost everything outside the FPO.

## Data: important

Real FPO records were not available, so **the FPO is simulated**. `backend/lakshya/synth.py` generates one FPO with 308 members in 12 villages, 2012 to 2026, tomato and onion, plus green chilli as a new crop in 2026. It includes the hard parts: shared rain and pest shocks, missing sowing dates, grades seen only for delivered produce, and price-driven side-selling. The FPO only "weighs" what is delivered; about 40% of members who sold elsewhere self-report a noisy harvest figure.

| Source | Status in the demo | How to use real data |
|---|---|---|
| Rainfall | Simulated by default. Real daily rainfall for the 12 village points is cached in `backend/data/real/rain.csv` (Open-Meteo archive, `scripts/fetch_rain.py`). | `python -m lakshya.seed --real-weather` drives the generator with the real rainfall anomaly, so simulated yields match the rain shown. Season settings then shows rainfall as real. |
| Mandi prices | Simulated, and labelled "Simulated mandi price". | Put Agmarknet CSV exports (Arrival Date, Market, Commodity, Modal Price in Rs/quintal) in `backend/data/real/prices/`. |
| Satellite greenness (NDVI) | Simulated, and labelled so. | `scripts/fetch_ndvi.py` (Sentinel-2 via Earth Engine) writes `backend/data/real/ndvi.csv`. It was **not run**: no Earth Engine credentials were available. |

**A correction about satellite data.** The previous README said plots are too small for satellite data. That was wrong. Sentinel-2 has 10 m pixels, and a 1-acre plot (about 4,047 m², a circle of about 36 m radius) covers roughly 40 pixels. The real limits are unknown plot locations, clouds during the monsoon and early rabi, and mixed cropping inside one plot. That is why Lakshya asks for a GPS pin and falls back to the village average when there is none.

Cold start: `python -m lakshya.seed --history-from 2023` builds an FPO with only a few seasons of records. Ranges become wide, the home screen says "Only N past seasons of records", and Track record handles having too few seasons.

## Known limits

- **The track record is simulated.** The demo seasons come from a generator that shares the model's assumptions, so a good backtest shows the method works under those assumptions, not yet in the field.
- **Selection bias.** The yield model learns from weighed deliveries plus self-reported harvests. Members who sell elsewhere cluster in high-price seasons, so those seasons are under-represented in training.
- **Grading assumption.** The model assumes each member's delivery is graded separately. Many collection points grade a whole lot together. To check with a real FPO.
- **Deliveries recorded this season do not feed the forecast yet.** They count toward contract progress and are used when the season is closed and the models retrained.
- **Self-reported harvests** are noisy (about ±20%) and get their own calibration group, which widens ranges.
- **Kannada.** All staff screens, the WhatsApp simulator and the buyer report are translated, but the Kannada was written without a native speaker and **must be reviewed by one** before field use. Details for analysts stay in English.
- **Small sample.** 16 crop-seasons is enough to catch a badly wrong forecast, not to prove a good one.

## Out of scope

Not built, and not faked:

- Real WhatsApp Business API integration (needs Meta business verification). The chat is a labelled simulation.
- AgriStack or Karnataka Bhoomi plot-boundary integration.
- Production authentication beyond the staff PIN.
- More than one FPO.

## Run it

**Requirements:** Python 3.11+ and Node 18+.

```powershell
.\run.ps1            # Windows: sets up, seeds (about 2 min the first time) and serves http://127.0.0.1:8000
.\run.ps1 -Reset     # regenerate data and models; resets demo contracts and WhatsApp reports
```

```bash
./run.sh             # macOS / Linux: the same steps
./run.sh --reset
```

Manual setup on any OS:

```bash
python -m venv .venv && .venv/bin/pip install -r backend/requirements.txt   # Windows: .venv\Scripts\...
cd frontend && npm install && npx vite build && cd ..
cd backend && ../.venv/bin/python -m lakshya.seed        # data, backtest, models
../.venv/bin/python -m uvicorn lakshya.api:app --port 8000
```

- **Staff PIN:** set `LAKSHYA_STAFF_PIN` to anything other than the default before real use.
- **Frontend dev mode:** `cd frontend && npm run dev` serves http://localhost:5173 and proxies `/api` to port 8000.
- **Tests:** `cd backend && ../.venv/bin/python -m pytest -q` (68 tests). They run against a temporary copy of the database.
- **API docs:** http://127.0.0.1:8000/docs
- **PostgreSQL:** set `DATABASE_URL=postgresql+psycopg://...` and install `psycopg[binary]`. SQLite is the default.
- **Docker:** `docker build -t lakshya . && docker run -p 8000:8000 -e LAKSHYA_STAFF_PIN=... lakshya`. One container serves the app and the API.

## Project layout

```
backend/lakshya/
  synth.py       simulated FPO generator (optionally driven by real rainfall)
  realdata.py    loaders for real rainfall, Agmarknet prices and NDVI
  features.py    stage-aware features (no look-ahead)
  engine.py      yield / grade / delivery / price / timing models + Monte Carlo
  decisions.py   promise levels, rupee options, split contracts, ledger, top-ups
  backtest.py    rolling-origin check + automatic widening
  reports.py     WhatsApp message parser (Kannada + English)
  service.py     data entry, imports, caching      api.py   FastAPI + staff PIN
  seed.py        build everything                   db.py    schema (SQLAlchemy)
backend/data/real/   cached real data (rain.csv)
scripts/         fetch_rain.py, fetch_ndvi.py, contrast.py
frontend/src/    React app: App.jsx (router), shell.jsx (header, navbar, sheets), pages/, ui.jsx, charts.jsx, i18n.jsx, styles.css
DESIGN.md        design direction, reasons and the colour contrast table
```

## Boundaries respected

- Every number says how sure it is.
- Lakshya shows options and their costs. The board decides and signs.
- Buyers see FPO totals only. Member data stays with the FPO.
- Anything simulated is labelled as simulated.
