# AeroGuard — Phase 5: Working Decision-Support Tool

**Project:** AeroGuard — AI-Assisted Aviation Disruption Intelligence & Resource Allocation  
**Professional seat:** Airline Network Operations Analytics Manager  
**Version:** 1.0.0  
**Build date:** 4 December 2026  
**Assessment:** NCI — Big Data and AI in Business: Strategy and Emerging Trends

## What is included

This folder is the original website and backend source, not a screenshot or mock-up.

- `index.html`, `styles.css`, `app.js`, `config.js` — browser application.
- `data/airport_inputs.csv` — six-unit input file aligned to the Phase 4 workbook and Sheet contract.
- `AeroGuard_Operating_Sheet.xlsx` — editable workbook source.
- `Decision_Policy_v1.md` — numbered management decision policy from Phase 3.
- `data/historical_airport_summary.json` — stored airport-level findings computed from the September 2026 BTS file.
- `data/historical_network_metrics.json` — stored network metrics and thresholds.
- `data/historical_insights.json` — seven-item insight register.
- `data/sheet_data_dictionary.csv` — definitions for all 14 operating-sheet columns.
- `worker/index.js` — secure Cloudflare Worker backend: fetches the published Sheet CSV and live AWC METAR data, applies the deterministic policy, and optionally asks the OpenAI Responses API to explain the computed results.
- `worker/wrangler.toml` — Worker configuration. No credentials are included.
- `analysis/aeroguard_decision_engine.py` — Python reference implementation retained from Phase 3.
- `tests/decision-engine.test.js` — automated backend policy tests.
- `PHASE5_BUILD_REPORT.md`, `AI_USE_LOG.md`, `SOURCE_REGISTER.csv` — build, AI-use and source records.

## Run the original website locally

The bundled page runs in **Demo Mode** by default. Demo weather categories are illustrative fixtures and are not live METAR observations. The live backend is deliberately not simulated.

You can double-click `index.html` for Demo Mode; the demo airport rows are also embedded in `config.js` so the offline prototype can initialise without a local data fetch. For a closer-to-deployment test, use an HTTP server:

1. Install Python 3 if it is not already available.
2. Open a terminal in this folder.
3. Run:

   ```bash
   python -m http.server 8000
   ```

4. Open `http://localhost:8000` in a browser.
5. Use the `Scenario` selector to compare baseline mixed conditions, all-VFR conditions and a severe-weather scenario.
6. Use **Ask AeroGuard** for deterministic policy explanations and the historical insight questions.
7. Use **Controlled What-If** to test a weather override and/or a team-cap override. Results are marked WHAT-IF and do not modify the source CSV.

The app attempts to load the original CSV first. If a browser blocks local-file fetch, it uses the matching read-only airport records embedded in `config.js` for Demo Mode.

## Live integration design

The live mode is implemented in the source but requires two externally configured items before it can run:

1. A publicly readable Google Sheets CSV publication URL for the `airport_inputs` tab, provided to the Worker as the `SHEET_CSV_URL` secret/variable.
2. The user's own OpenAI API key set as a Cloudflare Worker secret named `OPENAI_API_KEY`.

The browser never receives the OpenAI key. It sends questions to `/api/ask`; the Worker fetches the Sheet and METAR again at the time of each question, computes the decisions, and sends only the compact computed evidence to the Responses API. The Worker does not send the raw flight rows to the AI model.

### Backend secret and variable names

Required Worker secrets:

- `SHEET_CSV_URL` — HTTPS URL to the published `airport_inputs` CSV.
- `OPENAI_API_KEY` — the user's own API key. Never paste it into this repository, the public website or chat.

Optional Worker variables:

- `OPENAI_MODEL` — API model enabled for the user's account; default is `gpt-5.4-mini`.
- `RESPONSE_TEAM_CAP` — scenario response-team capacity; defaults to `3`.
- `ALLOWED_ORIGIN` — exact website origin for CORS, or `*` for the public academic prototype.

The public config file only needs the Worker base URL:

```js
window.AEROGUARD_CONFIG = Object.freeze({
  API_BASE_URL: "https://YOUR-WORKER.workers.dev",
  APP_VERSION: "1.0.0",
  DEMO_DEFAULT_SCENARIO: "baseline"
});
```

This URL is not a secret. Do not put keys or tokens in `config.js`.

### API routes

- `GET /api/health` — reports whether the Sheet and AI key are configured; does not reveal secrets.
- `GET /api/decision` — reads the current Sheet and current METAR reports, then applies the policy.
- `POST /api/decision` — same live refresh, with temporary rehearsal overrides in the request body.
- `POST /api/ask` — refreshes the Sheet and METAR again, computes results, then requests an evidence-bounded AI explanation.

The AWC Data API does not permit browser CORS, so the browser must not call it directly. The Worker performs the server-side request.

## Decision controls implemented

- Historical bands: LOW = 1, WATCH = 2, HIGH = 3.
- Live METAR points: VFR = 0, MVFR = 1, IFR = 2, LIFR = 3.
- Composite score = historical score + weather points.
- Deployment eligibility: composite score >= 3.
- Global scenario capacity: 3 teams; default per-airport cap: 1.
- Tie-break order: composite score, historical cancellation rate, historical 15+ delay rate, airport code ascending.
- METAR observation age > 90 minutes, missing reports or unsupported categories => MANUAL REVIEW; no silent VFR fallback.
- `[HOLD]` and `[NO_DEPLOY]` note directives are respected.
- `live_weather_override` and `max_team_units_override` produce what-if output and are not silently represented as live recommendations.

The 90-minute freshness control, team counts and scoring weights are prototype management judgements, not regulatory or industry standards.

## Automated checks

From the project directory:

```bash
npm test
npm run check
```

The test suite checks allocation order and capacity, missing/stale METAR fail-safe behaviour, both rehearsal columns, both structured notes and METAR normalisation.

## Evidence and safety boundaries

- Historical evidence: BTS September 2026 monthly archive, 570,266 source flight rows.
- Current weather: Aviation Weather Center METAR API for KORD, KDEN, KDFW, KATL, KLAX and KSEA.
- The tool is an academic management decision-support prototype only. It is not a flight-dispatch, flight-release, air-traffic-control, crew/aircraft scheduling or aviation-safety system.
- The model is descriptive and rule-based. It does not predict individual flight delays, infer causation, estimate passenger impact or calculate financial loss.
- A human manager must review the source, freshness, constraints and recommendation before any decision.

## Deployment note for final assessment

NCI's brief asks for a public GitHub Pages page and an accessible Google Sheet. This Phase 5 folder provides the original files needed for those components, but **the site and Sheet are not yet published by this package**. The project should not be described as live or deployed until those URLs have been created and independently tested from a separate browser/device.
