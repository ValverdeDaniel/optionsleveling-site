# landing_site_data_feed

End-to-end plan for adding a live elasticity heatmap demo widget to `optionsleveling.com` (the GitHub Pages marketing site), backed by a new locked-down public endpoint on the existing Django backend at `api.optionsleveling.com`. Both the marketing-site work and the `stocktimus_app` Django changes are in this file.

---

## How it all works (plain English)

Picture three buildings:

1. **`optionsleveling.com`** — your static marketing site on GitHub Pages. Just HTML, CSS, JS. No secrets live here. Anyone can view its source.
2. **`api.optionsleveling.com`** — your Django backend on Railway. **This is the only place your Polygon API key exists.** The key sits in a `.env` file on the Railway server. It never leaves that server.
3. **Polygon.io** — the data vendor.

Today, the React app (`app.optionsleveling.com`) talks to building #2, which talks to building #3. The browser never gets to talk to Polygon directly — it always goes through your Django backend.

We're going to do the exact same thing for the marketing site. The marketing-site widget will talk to building #2 through a *new, locked-down door* that requires no login but has tight restrictions on what it'll answer.

### The flow when a visitor loads the page

1. Visitor opens `optionsleveling.com`. The page loads instantly with a heatmap painted from `data/elasticity-snapshot.json` — a static JSON file we commit to the repo, refreshed once a day by a GitHub Action.
2. Below the heatmap is a **"Refresh live"** button. If they click it:
3. Their browser sends `GET https://api.optionsleveling.com/api/public/demo-elasticity/`. **No API key, no parameters, no body. Just the URL.**
4. Django receives the request. Before doing anything, Django checks:
   - **Rate limit per IP** — has this person hit the endpoint more than 20 times in the last hour? If yes, return 429 (rate-limited).
   - **Global rate limit** — have *all* visitors combined hit it more than 600 times in the last hour? If yes, return 429.
   - **CORS** — is the request coming from `optionsleveling.com`? (Django already enforces this.)
5. Django checks its in-memory cache: did anyone ask the same question in the last 5 minutes? If yes, return that cached response. (No Polygon call, so no API cost.)
6. If the cache is empty: Django runs **a hardcoded Python function** that walks through the tickers `MSFT`, `NVDA`, `AMD` (literally written into the code — see step 7 for why this matters), fetches their option chains from Polygon using the key from `.env`, picks the contracts that match ATM/-20%/+20% strikes for the next 2-3 monthly expirations, and assembles a JSON response.
7. **The ticker list is a Python tuple in the source code, not a URL parameter, not a request body field, not a database row.** There is no codepath in the new endpoint that reads a ticker name from the request. If an attacker sends `?ticker=AAPL` or `?ticker=TSLA` or any other variation, Django literally never reads those query strings — they're ignored. The function only ever loops over `('MSFT', 'NVDA', 'AMD')`.
8. Django caches the result for 5 minutes and returns it. The Polygon API key never appears in the response — only the contract data does.
9. The visitor's browser receives the JSON, the widget swaps in the new data, and shows "Live · refreshed Xs ago".

That's the whole loop. Your Polygon key never leaves the Railway server.

---

## Why your Polygon API key is safe — concretely

**The key only exists in two places**, both server-side:
- Railway's environment-variable store (the `POLYGON_API_KEY` `.env` value).
- In RAM on the Railway Django process when it makes a Polygon HTTP call.

**Places the key does NOT exist:**
- Anywhere in `optionsleveling-site` (marketing-site repo).
- Anywhere in `stocktimus_app/frontend/` (the React app — even today it doesn't have it).
- Any JS bundle the browser downloads.
- Any HTTP response Django sends back. The response body contains *only* contract data — strike, expiration, premium, IV, delta, etc. The key is never serialized into JSON.
- Browser DevTools, page source, network tab, anywhere visible to a visitor.

**Attack scenarios and why they fail:**

| Attempt | Why it fails |
|---|---|
| "View page source on optionsleveling.com" | Source contains the widget bundle URL and that's it. Nothing references Polygon or any API key. |
| "Decompile the widget JS bundle" | The bundle's only network call is to `api.optionsleveling.com`. There's literally no Polygon URL or key string in the bundle to find. |
| "Network tab on a visitor's browser" | Shows the request to `api.optionsleveling.com/api/public/demo-elasticity/` — no key in headers, no key in URL. The Polygon call happens server-side and isn't visible to any browser. |
| "Call Polygon with my own scraped key" | Nothing was scraped — there's no key to scrape. |
| "Modify the widget to query Polygon directly" | They'd still need a key. They could use *their own* Polygon account, but that wouldn't cost you anything. |

The only way someone gets your Polygon key is if they break into your Railway account or your GitHub repo's secrets — and that's a credential-management problem, not a frontend exposure problem.

---

## Why nobody can demo other stocks — concretely

This is the part most people get wrong. The temptation is to make the endpoint "flexible" by accepting a ticker parameter and validating it against an allowlist. **We do not do that.** We don't even read parameters.

Look at the actual logic in the new view:

```python
ALLOWED_TICKERS = ('MSFT', 'NVDA', 'AMD')   # hardcoded Python tuple

def get(self, request):
    # Note: we never read request.GET, request.query_params, or request.data.
    # The ticker list comes only from the constant above.
    contracts = []
    for ticker in ALLOWED_TICKERS:
        contracts.extend(self._build_contracts_for(ticker))
    return Response({'contracts': contracts, ...})
```

There is no `request.query_params.get('ticker')`. There is no validation step where a value gets accepted or rejected. There is no path where user input influences what tickers are queried. The Python code only knows about three string literals.

**Attack scenarios and why they fail:**

| Attempt | Why it fails |
|---|---|
| `GET /api/public/demo-elasticity/?ticker=AAPL` | Django ignores the query string. The view loops over `('MSFT', 'NVDA', 'AMD')` and returns those. AAPL data is never fetched. |
| `POST /api/public/demo-elasticity/ {"ticker":"AAPL"}` | Endpoint is GET-only. Returns 405. Even if it accepted POST, the view never reads the body. |
| `GET /api/public/demo-elasticity/?tickers[]=AAPL&tickers[]=TSLA` | Same as above. Query string ignored. |
| `GET /api/public/demo-elasticity/?strike_offset=-0.5` | Strike offsets `(-0.20, 0.0, 0.20)` are also a hardcoded Python tuple. No request input affects them. |
| `GET /api/public/demo-elasticity/?expiration=2027-01-15` | Expirations are computed server-side as "the next 3 monthly third Fridays from today." No request input affects them. |
| Spam the endpoint to drain Polygon credits via the allowed tickers | The 5-minute cache means even infinite traffic from one IP triggers at most 12 Polygon batches per hour. The per-IP throttle (20/hr) and global throttle (600/hr) cap it further. Realistic worst case: ~108 Polygon calls/hour, well within Business-tier limits. |
| Hit the endpoint from a non-`optionsleveling.com` origin (e.g. their own site) | CORS preflight fails. Browsers refuse to share the response with their JS. (They could still call it from `curl` and get the data — but it's only MSFT/NVDA/AMD anyway, which is publicly available info on Polygon's free tier with their own key. There's no value in scraping it.) |

The endpoint is a *vending machine*: it has three buttons, and each one always dispenses the same product. There's no keypad to type in another product code.

---

## Implementation

### Part A — `stocktimus_app` (Django backend) — three files

**A.1 NEW: `stocktimus_app/contracts/views/public_demo.py`**

The whole new endpoint. Contains:

- `DemoElasticityThrottle(AnonRateThrottle)` with `scope = 'public_demo'` — caps each IP at 20 requests/hour.
- `DemoElasticityGlobalThrottle(SimpleRateThrottle)` with `scope = 'public_demo_global'` and a fixed cache key — caps total requests across all IPs at 600/hour. Protects against a viral-traffic surge or distributed abuse.
- `DemoElasticityAPIView(APIView)` with:
  - `permission_classes = []` (no auth)
  - `throttle_classes = [DemoElasticityThrottle, DemoElasticityGlobalThrottle]`
  - `http_method_names = ['get']` (POST/PUT/DELETE all return 405)
  - Hardcoded constants:
    ```python
    ALLOWED_TICKERS = ('MSFT', 'NVDA', 'AMD')
    STRIKE_OFFSETS = (-0.20, 0.0, 0.20)
    NUM_EXPIRATIONS = 3
    OPTION_TYPES = ('call', 'put')
    CACHE_KEY = 'demo_elasticity_v1'
    CACHE_TTL = 300   # 5 minutes
    ```
  - `get(self, request)` algorithm:
    1. `cached = cache.get(CACHE_KEY)` → if hit, return it.
    2. Get the Polygon provider via `get_provider()` from `contracts/utils/data_providers/factory.py`.
    3. For each ticker in `ALLOWED_TICKERS`:
       - Fetch underlying via `provider.get_stock_price_with_meta()` (polygon_provider.py:81).
       - Compute date window: `today + 14d … today + 120d` (covers next 3 monthlies in any market state).
       - Compute strike window: `min(target_strikes) * 0.97` to `max(...) * 1.03` so one Polygon call covers all three target strikes per option type.
       - For each option type: one `provider.get_options_contracts()` call (polygon_provider.py:139) → group by `exp_date`, keep only third-Friday expirations (between the 15th and 21st, weekday=Fri), take the nearest 3, then within each pick the contract closest to each strike offset.
    4. Apply `clean_floats` (already used in coreViews.py:226) to make the JSON NaN-safe.
    5. `cache.set(CACHE_KEY, payload, CACHE_TTL)`.
    6. Return with `Cache-Control: public, max-age=300` header.
  - Wrap the whole flow in `try/except` — on Polygon failure return 503 with a generic message; log the exception, don't leak it to the response.

This **reuses the existing Polygon adapter** — no new Polygon code. We skip the screener machinery (`run_multiple_analyses`, `analyze_options_unicorn`) because the widget computes scenarios in the browser, so the backend only needs raw contracts.

**A.2 MODIFY: `stocktimus_app/contracts/urls.py`**

Add two lines:
```python
from .views.public_demo import DemoElasticityAPIView
path('public/demo-elasticity/', DemoElasticityAPIView.as_view(), name='demo-elasticity'),
```

**A.3 MODIFY: `stocktimus_app/backend/settings.py:156`**

Add two entries inside the existing `DEFAULT_THROTTLE_RATES` dict:
```python
'public_demo': '20/hour',          # per-IP
'public_demo_global': '600/hour',  # global ceiling
```

**No other backend changes.** CORS (settings.py:208-209) already allows `https://optionsleveling.com` and `https://www.optionsleveling.com`. The React frontend in `stocktimus_app/frontend/` is **not modified** — the marketing widget just copies three utility files out of it (see Part B.4).

### Part B — `optionsleveling-site` (marketing site)

**B.1 Build approach: Vite-bundled React, output committed**

A heatmap with sticky columns, scenario columns, refresh state, and ~54 contracts × 6 scenario cells is non-trivial DOM. Vite produces a single ~55KB-gzipped ESM bundle (React 18 + the widget). Source lives in `widget/src/`, built artifact is committed at `widget/dist/elasticity-widget.js` so GitHub Pages "deploy from main root" stays unchanged. Solo dev workflow: `npm run build` before commit.

Build approach has zero impact on API key safety — the key never touches the browser regardless of build choice. This is purely a dev-ergonomics decision.

**B.2 Directory layout**

```
optionsleveling-site/
├── index.html                              (MODIFY — new section + script tag)
├── data/
│   └── elasticity-snapshot.json            (NEW — committed JSON, refreshed by cron)
├── widget/
│   ├── package.json                        (NEW — react, react-dom, vite, @vitejs/plugin-react)
│   ├── vite.config.js                      (NEW — library mode → dist/elasticity-widget.js)
│   ├── .gitignore                          (NEW — node_modules/, dev.html)
│   ├── dev.html                            (gitignored — local HMR harness)
│   ├── src/
│   │   ├── main.jsx                        (NEW — mounts to #elasticity-widget-root)
│   │   ├── ElasticityWidget.jsx            (NEW — state machine + mapApiToRow adapter)
│   │   ├── HeatmapTable.jsx                (NEW — sticky left columns + scenario columns)
│   │   ├── RefreshButton.jsx               (NEW)
│   │   ├── styles.css                      (NEW — references parent page CSS variables)
│   │   └── utils/
│   │       ├── blackScholes.js             (COPY VERBATIM from stocktimus_app/frontend/src/utils/blackScholes.js)
│   │       ├── heatmapPalette.js           (COPY VERBATIM from stocktimus_app/frontend/src/theme/heatmapPalette.js)
│   │       └── elasticityCalculations.js   (COPY trimmed — keep computeHeatmapRow, getHeatmapCellColor, formatPremiumGain, formatMultiplier; rewrite import path to './heatmapPalette')
│   └── dist/
│       └── elasticity-widget.js            (BUILT — committed)
└── .github/
    └── workflows/
        └── refresh-snapshot.yml            (NEW — daily cron refreshes data/elasticity-snapshot.json)
```

**B.3 Mount point in `index.html`**

Insert a new section between the existing `#screener` (~line 319) and `#watchlist` (~line 324). Heading copy matches the existing section voice:

```html
<section id="live-demo" aria-labelledby="live-demo-heading">
  <div class="container">
    <header class="section-header">
      <span class="badge">Try It Live</span>
      <h2 id="live-demo-heading" class="section-title">See the Heatmap in Action</h2>
      <p class="section-subtitle">
        Live options data for MSFT, NVDA, and AMD across the next 2&ndash;3 monthly
        expirations. Hover any cell to see the projected premium change for that scenario.
      </p>
    </header>
    <div id="elasticity-widget-root" style="min-height: 600px;"></div>
  </div>
</section>
<script type="module" src="widget/dist/elasticity-widget.js" defer></script>
```

`min-height: 600px` reserves layout space so the page doesn't shift when the bundle hydrates. `defer` keeps the bundle off the critical-path render so the static hero/feature content paints immediately.

**B.4 Code reuse — copy three files from `stocktimus_app`**

| Source (`stocktimus_app`) | Destination (`optionsleveling-site/widget/src/utils/`) | Action |
|---|---|---|
| `frontend/src/utils/blackScholes.js` | `blackScholes.js` | Copy verbatim |
| `frontend/src/theme/heatmapPalette.js` | `heatmapPalette.js` | Copy verbatim |
| `frontend/src/utils/elasticityCalculations.js` | `elasticityCalculations.js` | Copy, trim unused exports, fix import path from `'../theme/heatmapPalette'` to `'./heatmapPalette'` |

`computeHeatmapRow` reads keys with the screener's column names. Adapt the API response in a `mapApiToRow()` helper rather than forking the math — guarantees the demo heatmap stays bit-identical to the in-app screener:

```js
function mapApiToRow(c) {
  return {
    'Ticker': c.ticker,
    'Option Type': c.type,
    'Position Type': c.position,
    'Strike': c.strike,
    'Expiration': c.expiration,
    'Current Premium': c.current_premium,
    'Underlying Price': c.underlying_price,
    'Implied Volatility': c.iv,
    'Days Until Expiration': c.days_until_exp,
  };
}
```

Scenario set: `[-20, -10, 0, 10, 20, 50]`, passed to `computeHeatmapRow(row, null, scenarios)`. `null` triggers the same default `daysToExit = 35% of expiration` the screener uses. Cell colors via `getHeatmapCellColor(value, 'premiumGain')`.

Sticky left columns matching the screener: Ticker, Position, Type, Strike, Expiration, Current Premium. Scenario columns scroll horizontally on narrow viewports.

**B.5 Snapshot + live-refresh state machine**

First paint:
1. Mount → `fetch('/data/elasticity-snapshot.json')` → render heatmap.
2. Attribution: `Snapshot from <relative time>`. Refresh button enabled.

On click "Refresh live":
1. `fetch('https://api.optionsleveling.com/api/public/demo-elasticity/')`.
2. **200**: replace state, attribution becomes `Live · refreshed Xs ago` with a 1s tick.
3. **429**: `Rate-limited — try again in a few minutes. Showing cached snapshot.` Re-enable button after 60s.
4. **5xx / network error**: `Live data unavailable — showing snapshot from <time>.` Re-enable after 10s.

**B.6 Theme alignment**

The widget mounts in the page's normal DOM (no shadow root) so it inherits `:root` CSS custom properties from `css/variables.css` for free. `widget/src/styles.css` references those tokens (`--color-bg-secondary`, `--color-accent-primary`, `--gradient-primary`, etc.) for chrome (button, header, borders). Heatmap cell colors stay verbatim from `heatmapPalette.js` — that red→green palette is a finance-semantic choice, not a brand choice.

**B.7 GitHub Actions snapshot refresher**

NEW: `.github/workflows/refresh-snapshot.yml`

- **Triggers:** `schedule: '0 14 * * 1-5'` (~10am ET, market open) + `workflow_dispatch`.
- **Steps:** `curl https://api.optionsleveling.com/api/public/demo-elasticity/ -o data/elasticity-snapshot.json` → if changed, `git commit && git push`.
- **Auth:** default `GITHUB_TOKEN`, no secrets needed (the endpoint is public).
- **Cost:** ~9 extra Polygon calls/day, negligible.

API response shape (same shape lands in the snapshot file):
```json
{
  "generated_at": "2026-05-07T19:42:11Z",
  "cache_ttl_seconds": 300,
  "contracts": [
    {
      "ticker": "MSFT", "type": "call", "position": "buy",
      "strike": 420.0, "expiration": "2026-06-19",
      "current_premium": 12.45, "underlying_price": 415.30,
      "iv": 0.2841, "delta": 0.5234,
      "days_until_exp": 43, "strike_offset_label": "ATM"
    }
  ]
}
```

~54 contracts (3 tickers × 2 types × 3 expirations × 3 strikes), ~12KB raw, ~3KB gzipped. Excludes gamma/theta/vega/rho/bid/ask/volume/OI — Black-Scholes only needs S, K, T, r, σ.

---

## Verification

### Backend (local, with `python manage.py runserver`)

```bash
# Cache miss → cache hit (second call <50ms, no [Polygon] log lines)
curl -i http://localhost:8000/api/public/demo-elasticity/
curl -i http://localhost:8000/api/public/demo-elasticity/

# Method rejection
curl -i -X POST http://localhost:8000/api/public/demo-elasticity/   # expect 405

# Ticker-spoofing — proves query params are ignored
curl -i 'http://localhost:8000/api/public/demo-elasticity/?ticker=AAPL'
# expect 200 with MSFT/NVDA/AMD only — no AAPL anywhere in the response

# CORS preflight from the marketing-site origin
curl -i -X OPTIONS http://localhost:8000/api/public/demo-elasticity/ \
  -H 'Origin: https://optionsleveling.com' \
  -H 'Access-Control-Request-Method: GET'

# Per-IP rate limit (20/hr)
for i in {1..25}; do curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8000/api/public/demo-elasticity/; done
# expect ~20 200s, then 429s
```

### Widget (local with HMR)

```bash
cd optionsleveling-site/widget
npm install
npm run dev   # Vite on :5173 with HMR
```

`widget/dev.html` (gitignored) mimics `index.html`'s `<head>` (linking parent CSS via `../css/...`) plus the mount div and a module script tag.

### End-to-end before commit

```bash
cd optionsleveling-site/widget && npm run build && cd ..
python -m http.server 8080
# open http://localhost:8080/, confirm widget appears in #live-demo,
# snapshot loads, refresh button hits local Django (http://localhost:8000)
```

### Smoke checks

- **Snapshot path:** DevTools Network tab — `data/elasticity-snapshot.json` is the first widget-related fetch and resolves before any backend call.
- **Refresh-live happy path:** clicking shows request to `https://api.optionsleveling.com/api/public/demo-elasticity/` returning 200; UI flips to "Live · refreshed Xs ago".
- **Rate-limit handling:** spam the button → 21st click in an hour returns 429; widget shows graceful message instead of crashing.
- **Ticker isolation:** every response contains exactly `{MSFT, NVDA, AMD}`. Try `?ticker=AAPL` from curl — still only those three.
- **Theme inheritance:** override `--color-accent-primary` on `:root` in DevTools; widget refresh button color must change. Proves widget reads CSS variables instead of redefining.
- **Bundle size:** `gzip -c widget/dist/elasticity-widget.js | wc -c` < 80KB.
- **Lighthouse:** Perf score on `/` doesn't drop more than 5 points from current baseline.

---

## Risks / gotchas

- **Polygon cost:** ≤108 calls/hr ceiling thanks to 5-min cache; realistic daily usage ≪1,500. Bump cache TTL to 15 min if costs concern you (≤450/day).
- **Off-hours / weekends:** Polygon snapshot endpoint returns last-known IV/greeks even when markets are closed — fine for forward-looking heatmap math. Add a small banner inside the widget when `now` is outside ~9:30am–4pm ET on a weekday: *"U.S. options markets closed — showing last snapshot."* Informational only.
- **Bundle weight:** ~55KB gzipped JS roughly doubles the site's JS payload but keeps total page weight under 200KB. `defer` ensures it doesn't block first paint. CLS prevented by `min-height: 600px` on the mount div.
- **IV unit safety:** `elasticityCalculations.js:60` already handles `iv > 5 ? iv / 100 : iv` — Polygon returns decimal form (`0.28`). Keep verbatim.
- **Stock split during snapshot lifetime:** strikes go stale until next cron run — acceptable for a marketing demo.

---

## Critical files

### `stocktimus_app` (Django backend)

- **NEW** `contracts/views/public_demo.py` — view + throttles + Polygon orchestration + caching
- **MODIFY** `contracts/urls.py` — register `public/demo-elasticity/` route
- **MODIFY** `backend/settings.py:156` — add `public_demo` and `public_demo_global` throttle scopes

### `optionsleveling-site` (marketing site)

- **NEW** `widget/src/ElasticityWidget.jsx` — state machine + `mapApiToRow` adapter
- **NEW** `widget/src/HeatmapTable.jsx` — sticky-column table
- **NEW** `widget/src/RefreshButton.jsx`, `widget/src/main.jsx`, `widget/src/styles.css`
- **NEW** `widget/src/utils/{blackScholes.js, elasticityCalculations.js, heatmapPalette.js}` — copies from `stocktimus_app`
- **NEW** `widget/vite.config.js`, `widget/package.json`, `widget/.gitignore`
- **NEW** `widget/dist/elasticity-widget.js` — built, committed
- **MODIFY** `index.html` — insert `<section id="live-demo">` + `<script type="module">` tag
- **NEW** `data/elasticity-snapshot.json` — committed JSON, refreshed by cron
- **NEW** `.github/workflows/refresh-snapshot.yml` — daily snapshot refresher
