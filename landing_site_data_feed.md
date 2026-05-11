# landing_site_data_feed

End-to-end plan for adding a **live elasticity heatmap demo** to `optionsleveling.com` (the GitHub Pages marketing site), backed by a new locked-down public endpoint on the existing Django backend at `api.optionsleveling.com`. Both the marketing-site work and the `stocktimus_app` Django changes are in this file.

This revision applies the fixes identified during a code-cross-check against the actual `stocktimus_app` codebase:
- Switched widget from React+Vite to **vanilla JS modules** — keeps the marketing site framework-free, removes the build step, drops the bundle from ~55KB to ~10KB.
- Fixed `http_method_names` so CORS preflight (OPTIONS) actually works.
- Bypasses the `FallbackProviderWrapper` so a Polygon outage cannot silently drain EODHD quota for the main app.
- Reframed throttle numbers around the reality that Django's cache backend (`LocMemCache`) is per-container — the **5-minute server-side cache** is the real cost defense.
- Corrected Polygon-call accounting (~9 calls per cache miss, not 1) and bumped the snapshot cron to twice-daily.

---

## How it all works (plain English)

Picture three buildings:

1. **`optionsleveling.com`** — your static marketing site on GitHub Pages. Just HTML, CSS, JS. No secrets live here. Anyone can view its source.
2. **`api.optionsleveling.com`** — your Django backend on Railway/Cloud Run. **This is the only place your Polygon API key exists.** It sits in an environment variable on the server and never leaves.
3. **Polygon.io** — the data vendor.

Today, the React app (`app.optionsleveling.com`) talks to building #2, which talks to building #3. The browser never gets to talk to Polygon directly. We're doing the same thing for the marketing site — through a *new, locked-down door* on building #2 that requires no login but has tight restrictions on what it'll answer.

### The flow when a visitor loads the page

1. Visitor opens `optionsleveling.com`. The page paints instantly with a heatmap built from `data/elasticity-snapshot.json` — a static JSON file committed to the repo, refreshed twice a day by a GitHub Action.
2. Below the heatmap is a **"Refresh live"** button. If they click it:
3. Their browser sends `GET https://api.optionsleveling.com/api/public/demo-elasticity/`. **No API key, no parameters, no body.**
4. Django checks: per-IP rate limit, global rate limit, CORS origin. Anything fails → 429 or rejected at the CORS layer.
5. Django checks its in-memory cache. If someone asked the same question in the last 5 minutes, return that cached response (no Polygon call).
6. Cache miss → Django runs **a hardcoded Python function** that loops over the tickers `MSFT`, `NVDA`, `AMD` (literally written into the code), fetches their option chains from Polygon using the key from the environment, picks contracts that match ATM/-20%/+20% strikes for the next 2-3 monthly expirations, and assembles a JSON response.
7. **The ticker list is a Python tuple in the source code, not a URL parameter, not a request body field, not a database row.** There is no codepath in this view that reads a ticker name from the request. If an attacker sends `?ticker=AAPL`, Django literally never reads that query string — it's ignored. The function only ever loops over `('MSFT', 'NVDA', 'AMD')`.
8. Django caches the result for 5 minutes and returns it. The Polygon key never appears in the response — only contract data does.
9. The browser receives JSON, the widget swaps in the new data, and shows "Live · refreshed Xs ago".

---

## Why your Polygon API key is safe — concretely

**The key only exists in two places**, both server-side:
- Railway/Cloud Run's environment-variable store (the `POLYGON_API_KEY` value).
- In RAM on the Django process when it makes a Polygon HTTP call.

**Places the key does NOT exist:**
- Anywhere in `optionsleveling-site` (marketing-site repo).
- Anywhere in `stocktimus_app/frontend/` (the React app — even today it doesn't have it).
- Any JS module the browser downloads.
- Any HTTP response Django sends back. The response body contains *only* contract data — strike, expiration, premium, IV, delta, etc.
- Browser DevTools, page source, network tab, anywhere visible to a visitor.

**Attack scenarios and why they fail:**

| Attempt | Why it fails |
|---|---|
| "View page source on optionsleveling.com" | Source contains the widget script URL and the heatmap math (`elasticityCalculations.js`). Nothing references Polygon or any API key. |
| "Read every JS module on the site" | The only network call any module makes is to `api.optionsleveling.com`. No Polygon URL or key string exists in any bundled file. |
| "Network tab on a visitor's browser" | Shows the request to `api.optionsleveling.com/api/public/demo-elasticity/` — no key in headers, no key in URL. The Polygon call happens server-side and isn't visible to any browser. |
| "Call Polygon with my own scraped key" | Nothing was scraped — there's no key to scrape. |

The only way someone gets your Polygon key is by breaking into your Railway/Cloud Run account or your GitHub repo's secrets — that's a credential-management problem, not a frontend exposure problem.

---

## Why nobody can demo other stocks — concretely

The temptation is to make the endpoint "flexible" by accepting a ticker parameter and validating it against an allowlist. **We do not do that.** We don't even read parameters.

The actual logic in the new view:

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

There is no `request.query_params.get('ticker')`. There is no validation step. There is no path where user input influences what tickers are queried. The Python code only knows about three string literals.

**Attack scenarios and why they fail:**

| Attempt | Why it fails |
|---|---|
| `GET /api/public/demo-elasticity/?ticker=AAPL` | Django ignores the query string. The view loops over `('MSFT', 'NVDA', 'AMD')` and returns those. AAPL data is never fetched. |
| `POST /api/public/demo-elasticity/ {"ticker":"AAPL"}` | Endpoint is GET-only. Returns 405. Even if it accepted POST, the view never reads the body. |
| `GET /api/public/demo-elasticity/?tickers[]=AAPL&tickers[]=TSLA` | Same as above. Query string ignored. |
| `GET /api/public/demo-elasticity/?strike_offset=-0.5` | Strike offsets `(-0.20, 0.0, 0.20)` are also a hardcoded Python tuple. No request input affects them. |
| `GET /api/public/demo-elasticity/?expiration=2027-01-15` | Expirations are computed server-side as "the next 3 monthly third Fridays from today." No request input affects them. |
| Spam the endpoint to drain Polygon credits | The 5-minute cache means even infinite traffic from one IP triggers at most ~12 cache populates/hour. At ~9 Polygon calls per cache populate (3 tickers × 2 option types + 3 price lookups), that's ~108 Polygon calls/hour worst case **per server instance** — well within any paid Polygon tier. |
| Hit the endpoint from a non-`optionsleveling.com` origin (e.g. their own site) | CORS preflight fails. Browsers refuse to share the response with their JS. They could still call it from `curl` and get the data — but it's only MSFT/NVDA/AMD anyway, which is publicly available info on Polygon's free tier with their own key. There's no value in scraping it. |

The endpoint is a *vending machine*: it has three buttons, and each one always dispenses the same product. There's no keypad to type in another product code.

### Adding or changing the demo tickers later

Edit `ALLOWED_TICKERS` in `contracts/views/public_demo.py`, deploy. That's the entire change procedure. There is no config-management or admin-UI affordance — the constraint that "only these tickers are reachable" is enforced by *the source code itself*.

---

## Implementation

### Part A — `stocktimus_app` (Django backend) — three files

#### A.1 NEW: `stocktimus_app/contracts/views/public_demo.py`

The whole new endpoint. Contains:

- `DemoElasticityIPThrottle(AnonRateThrottle)` with `scope = 'public_demo_ip'`.
- `DemoElasticityGlobalThrottle(SimpleRateThrottle)` with `scope = 'public_demo_global'` and a fixed cache key (e.g. `return 'throttle_public_demo_global'`).
- `DemoElasticityAPIView(APIView)` with:
  - `permission_classes = []` (no auth)
  - `throttle_classes = [DemoElasticityIPThrottle, DemoElasticityGlobalThrottle]` — note this **replaces** the project's default `[AnonRateThrottle, UserRateThrottle]` from `settings.py:153`; the demo-specific throttles bind first.
  - **Do not override `http_method_names`.** DRF needs `OPTIONS` to handle CORS preflight from `optionsleveling.com`. Defining only `def get(...)` is enough — DRF returns 405 for any HTTP method without a matching handler, and the framework handles OPTIONS for CORS automatically.
  - Hardcoded constants at module scope:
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
    2. **Instantiate Polygon directly, not through the fallback wrapper**:
       ```python
       from django.conf import settings
       from contracts.utils.data_providers.polygon_provider import PolygonOptionsProvider
       provider = PolygonOptionsProvider(settings.POLYGON_API_KEY)
       ```
       This deliberately skips `get_provider()` from `factory.py`. Reason: `FallbackProviderWrapper` would auto-fall through to EODHD if Polygon fails, silently consuming EODHD quota that the logged-in screener/watchlist users also draw from. For a marketing-only endpoint we prefer "fail visibly" over "succeed by burning shared resources."
    3. For each ticker in `ALLOWED_TICKERS`:
       - Fetch underlying via `provider.get_stock_price_with_meta(ticker)` ([polygon_provider.py:81](../stocktimus_app/contracts/utils/data_providers/polygon_provider.py)).
       - Compute date window: `today + 14d … today + 120d` (covers next 3 monthlies in most market states; widening to `+150d` is safe if seasonal expiration drift becomes an issue).
       - Compute strike window: `min(target_strikes) * 0.97` to `max(...) * 1.03` so one Polygon call covers all three target strikes per option type.
       - For each option type: one `provider.get_options_contracts()` call ([polygon_provider.py:139](../stocktimus_app/contracts/utils/data_providers/polygon_provider.py)) → group by `exp_date`, keep only third-Friday expirations (date is between the 15th and 21st, weekday is Friday), take the nearest `NUM_EXPIRATIONS`, then within each pick the contract closest to each strike offset.
    4. Apply `clean_floats` (already in `coreViews.py:54-64`) to make the JSON NaN-safe.
    5. `cache.set(CACHE_KEY, payload, CACHE_TTL)`.
    6. Return with `Cache-Control: public, max-age=300` so CDNs/proxies can also cache.
  - Wrap the whole flow in `try/except Exception`:
    ```python
    except Exception as e:
        logger.exception("public_demo failed")
        return Response({"error": "Service temporarily unavailable"}, status=503)
    ```
    Never serialize the exception into the response — log server-side only.

This **reuses the existing Polygon adapter** — no new Polygon code. The screener machinery (`run_multiple_analyses`, `analyze_options_unicorn`) is intentionally skipped because the widget computes scenarios in the browser, so the backend only needs raw contracts.

#### A.2 MODIFY: `stocktimus_app/contracts/urls.py`

Add two lines:
```python
from .views.public_demo import DemoElasticityAPIView
path('public/demo-elasticity/', DemoElasticityAPIView.as_view(), name='demo-elasticity'),
```

#### A.3 MODIFY: `stocktimus_app/backend/settings.py` (inside `DEFAULT_THROTTLE_RATES` at line 156)

```python
'public_demo_ip':     '20/hour',   # per-IP cap on the public demo endpoint
'public_demo_global': '600/hour',  # global ceiling across all IPs
```

**Important caveat — these numbers are per-container, not global.** [settings.py:179-184](../stocktimus_app/backend/settings.py) configures the cache as `LocMemCache` with the comment "For production with multiple servers, consider Redis for distributed caching." On Cloud Run with N container instances, every container has its own throttle counter — so the effective per-IP ceiling is `N × 20/hr` and the global ceiling is `N × 600/hr`.

**Why we accept this:** the real cost defense is the **5-minute server-side cache**, not the throttle. Even if both throttles failed completely, an attacker hammering the endpoint from one IP triggers at most ~12 cache populates per hour per container → ~108 Polygon calls/hour per container. With Cloud Run min-instances typically 0-1 and burst-instances at 3-5, the realistic ceiling is in the low hundreds of Polygon calls/hour — well within Polygon Business pricing.

**If/when this becomes a real concern**: swap `LocMemCache` for `django-redis` pointed at a single Redis instance. Both the cache and both throttles become cluster-wide. No view code changes needed. Add this as a separate work item; it's not a blocker for v1.

**No other backend changes.** CORS at [settings.py:206-215](../stocktimus_app/backend/settings.py) already allows `https://optionsleveling.com` and `https://www.optionsleveling.com`. The React frontend in `stocktimus_app/frontend/` is not modified — the marketing widget copies three utility files out of it (see B.4).

### Part B — `optionsleveling-site` (marketing site)

#### B.1 Build approach: vanilla JS, no framework, no build step

The previous version of this spec proposed React+Vite. That introduced a JS-build-pipeline dependency to a previously framework-free static site (`npm install`, `npm run build` before every commit, `node_modules/`, a `dist/` to keep in sync). For a single widget the maintenance cost outweighs the win.

**Revised approach:** plain ES modules served directly from GitHub Pages. The heatmap renders as a regular HTML table, the math is imported from copied-verbatim modules (which are themselves plain JS today), and there is no transpilation, bundling, or `node_modules/`. Total widget weight: ~10KB minified, ~3-4KB gzipped — about 5× smaller than the React version and zero impact on the site's existing build story.

The widget code becomes a handful of small `.js` files plus one `.css` file. Adding it to GitHub Pages is the same workflow as adding any other static asset: write the file, commit, push.

#### B.2 Directory layout

```
optionsleveling-site/
├── index.html                           (MODIFY — new section + module script tag)
├── data/
│   └── elasticity-snapshot.json         (NEW — committed JSON, refreshed by cron)
├── widget/
│   ├── elasticity-widget.js             (NEW — entry point, mounts and orchestrates)
│   ├── heatmap-table.js                 (NEW — builds the table DOM)
│   ├── refresh-button.js                (NEW — handles live-fetch + UI states)
│   ├── api-adapter.js                   (NEW — mapApiToRow + fetch helpers)
│   ├── styles.css                       (NEW — references parent page CSS variables)
│   └── lib/
│       ├── blackScholes.js              (COPY VERBATIM from stocktimus_app/frontend/src/utils/blackScholes.js)
│       ├── heatmapPalette.js            (COPY VERBATIM from stocktimus_app/frontend/src/theme/heatmapPalette.js)
│       └── elasticityCalculations.js    (COPY, trim unused exports, fix import path
│                                          from '../theme/heatmapPalette' to './heatmapPalette')
└── .github/
    └── workflows/
        └── refresh-snapshot.yml         (NEW — twice-daily cron refreshes the snapshot)
```

No `package.json`. No `node_modules/`. No build step. The `widget/` directory is shipped as-is.

#### B.3 Mount point in `index.html`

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
    <div id="elasticity-widget-root">
      <!-- Skeleton rows render here on first paint — see B.5 -->
    </div>
  </div>
</section>
<script type="module" src="widget/elasticity-widget.js" defer></script>
```

`<script type="module">` lets the browser load the widget and its imports directly — no bundler required. `defer` keeps it off the critical-path render so the static hero/feature content paints immediately.

#### B.4 Code reuse — copy three files from `stocktimus_app`

| Source (`stocktimus_app`) | Destination (`optionsleveling-site/widget/lib/`) | Action |
|---|---|---|
| `frontend/src/utils/blackScholes.js` | `blackScholes.js` | Copy verbatim |
| `frontend/src/theme/heatmapPalette.js` | `heatmapPalette.js` | Copy verbatim |
| `frontend/src/utils/elasticityCalculations.js` | `elasticityCalculations.js` | Copy, trim unused exports, fix import path from `'../theme/heatmapPalette'` to `'./heatmapPalette'` |

`computeHeatmapRow` reads keys with the screener's column names. Adapt the API response in a `mapApiToRow()` helper in `api-adapter.js` rather than forking the math — guarantees the demo heatmap stays bit-identical to the in-app screener:

```js
export function mapApiToRow(c) {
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

Scenario set: `[-20, -10, 0, 10, 20, 50]`, passed to `computeHeatmapRow(row, null, scenarios)`. The `null` triggers the same default `daysToExit = 35% of expiration` the screener uses (verified at `elasticityCalculations.js:73`). Cell colors via `getHeatmapCellColor(value, 'premiumGain')`.

Sticky left columns matching the screener: Ticker, Position, Type, Strike, Expiration, Current Premium. Scenario columns scroll horizontally on narrow viewports (pure CSS, no JS).

#### B.5 Snapshot + live-refresh state machine

**Initial DOM (server-rendered HTML in `index.html`):** a skeleton table — ~12 placeholder rows × 6 scenario columns at the same row height the real heatmap uses. Pure CSS gradient shimmer. This eliminates CLS entirely: when the widget hydrates with real data, the table dimensions don't change.

**First paint flow (in `elasticity-widget.js`):**
1. Mount → `fetch('/data/elasticity-snapshot.json')`.
2. On success: render heatmap; attribution = `Snapshot from <relative time>`; refresh button enabled.
3. On snapshot fetch failure (e.g., GitHub Pages glitch): leave skeleton visible, show "Loading…" + enable refresh button anyway.

**On click "Refresh live":**
1. `fetch('https://api.optionsleveling.com/api/public/demo-elasticity/')`.
2. **200:** replace state; attribution = `Live · refreshed Xs ago` with 1s tick; button re-enables after 5s (debounce).
3. **429:** show `Rate-limited — try again in a few minutes. Showing cached snapshot.`; re-enable button after 60s.
4. **5xx / network error:** show `Live data unavailable — showing snapshot from <time>.`; re-enable button after 10s.

The state machine is small enough to fit in `refresh-button.js` without any framework — `addEventListener('click', ...)` plus a few `if/else` branches updating the table cell contents and the attribution text. No virtual DOM needed for ~54 cells.

#### B.6 Theme alignment

The widget mounts in the page's normal DOM (no shadow root) so it inherits `:root` CSS custom properties from `css/variables.css` for free. `widget/styles.css` references those tokens (`--color-bg-secondary`, `--color-accent-primary`, `--gradient-primary`, etc.) for chrome (button, header, borders). Heatmap cell colors stay verbatim from `heatmapPalette.js` — that red→green palette is a finance-semantic choice, not a brand choice.

#### B.7 GitHub Actions snapshot refresher

NEW: `.github/workflows/refresh-snapshot.yml`

- **Triggers:** `schedule: '0 14,20 * * 1-5'` (10am + 4pm ET, weekdays) + `workflow_dispatch`. Twice-daily so Monday morning visitors don't see a Friday-stale snapshot.
- **Steps:**
  1. `git pull --rebase origin main` *before* fetching → avoids race conflicts with concurrent human pushes.
  2. `curl https://api.optionsleveling.com/api/public/demo-elasticity/ -o data/elasticity-snapshot.json`.
  3. `git diff --quiet data/elasticity-snapshot.json` → if no change, exit clean (don't create empty commits).
  4. `git add data/elasticity-snapshot.json && git commit -m 'chore: refresh demo elasticity snapshot' && git push`.
- **Auth:** default `GITHUB_TOKEN`, no secrets needed (the endpoint is public).
- **Cost:** ~10 extra Polygon calls per cron tick × 2 ticks/day × 5 days = ~100 extra Polygon calls/week. Negligible.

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

# Method rejection — POST/PUT/DELETE should all return 405
curl -i -X POST http://localhost:8000/api/public/demo-elasticity/

# Ticker-spoofing — proves query params are ignored
curl -i 'http://localhost:8000/api/public/demo-elasticity/?ticker=AAPL'
# expect 200 with MSFT/NVDA/AMD only — no AAPL anywhere in the response

# CORS preflight — must succeed (this is what broke in the previous spec
# that set http_method_names=['get'] only)
curl -i -X OPTIONS http://localhost:8000/api/public/demo-elasticity/ \
  -H 'Origin: https://optionsleveling.com' \
  -H 'Access-Control-Request-Method: GET'
# expect 200 with Access-Control-Allow-Origin header echoed back

# Polygon failure: temporarily clobber POLYGON_API_KEY in .env, restart server
# Hit the endpoint — should return 503, NOT silently fall through to EODHD.
# Verify the main app's screener still works in another tab (proves the
# EODHD-protection isolation is in place).

# Per-IP rate limit (20/hr per container)
for i in {1..25}; do curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8000/api/public/demo-elasticity/; done
# expect ~20 200s, then 429s
```

### Widget (local)

No build step. Just open `widget/elasticity-widget.js` in your browser via the local dev server:

```bash
cd optionsleveling-site
python -m http.server 8080
# open http://localhost:8080/, confirm widget appears in #live-demo,
# snapshot loads, refresh button hits local Django (http://localhost:8000)
```

For watching file changes during development, any tiny live-reload server works (`browser-sync`, `vite --server` standalone, even VS Code Live Server). None of these need to be checked into the repo.

### Smoke checks

- **Skeleton paint:** disable JS in DevTools, reload — the skeleton table is fully visible from server-rendered HTML. Confirms no CLS.
- **Snapshot path:** DevTools Network tab — `data/elasticity-snapshot.json` is the first widget-related fetch and resolves before any backend call.
- **Refresh-live happy path:** clicking shows request to `https://api.optionsleveling.com/api/public/demo-elasticity/` returning 200; UI flips to "Live · refreshed Xs ago".
- **Rate-limit handling:** spam the button → 21st click in an hour returns 429; widget shows graceful message instead of crashing.
- **Ticker isolation:** every response contains exactly `{MSFT, NVDA, AMD}`. Try `?ticker=AAPL` from curl — still only those three.
- **EODHD isolation:** stop Polygon (clobber the key) → demo endpoint returns 503; main app's screener (which DOES use the fallback wrapper) still serves EODHD data successfully in another tab.
- **Theme inheritance:** override `--color-accent-primary` on `:root` in DevTools; widget refresh button color must change. Proves widget reads CSS variables instead of redefining them.
- **Bundle weight:** `gzip -c widget/*.js widget/lib/*.js | wc -c` — should be well under 20KB total (vs the previous spec's 80KB budget for the React version).
- **Lighthouse:** Perf score on `/` should not drop materially from current baseline; FCP/LCP should be essentially unchanged because the widget defers and the skeleton is pre-rendered.

---

## Risks / gotchas

- **Polygon cost:** worst-case ~108 Polygon calls/hour per container instance under the 5-min cache. Realistic daily usage at moderate marketing traffic: well under 1,500. Bump `CACHE_TTL` to 900 (15 min) if costs ever concern you (~36 calls/hour per container).
- **`LocMemCache` and the throttle reality:** the per-IP and global throttles are per-container, not global. The 5-minute cache is the real cost defense. Swap to Redis if/when you need cluster-wide enforcement. Documented in A.3.
- **EODHD quota protection:** the public endpoint deliberately bypasses `FallbackProviderWrapper`. A Polygon outage means the demo widget fails (graceful — falls back to the committed snapshot). The main app's logged-in users continue to get EODHD-fallback for screener/watchlist. Don't accidentally re-introduce the fallback to "make the demo more reliable" — that's the wrong tradeoff.
- **Off-hours / weekends:** Polygon snapshot endpoint returns last-known IV/greeks even when markets are closed — fine for forward-looking heatmap math. Optionally show a small banner inside the widget when `now` is outside ~9:30am–4pm ET on a weekday: *"U.S. options markets closed — showing last snapshot."*
- **IV unit safety:** `elasticityCalculations.js:60` already handles `iv > 5 ? iv / 100 : iv` — Polygon returns decimal form (`0.28`). Keep the math module verbatim; don't re-implement.
- **Stock split during snapshot lifetime:** strikes go stale until the next cron run — acceptable for a marketing demo.
- **Vanilla JS limitations:** no virtual DOM, so a refactor that adds significant interactivity (filters, multi-ticker, drill-downs) might warrant a small library like Preact (~3KB) at that point. For v1 with one button and a static table, plain JS is the right call.

---

## Critical files

### `stocktimus_app` (Django backend)

- **NEW** `contracts/views/public_demo.py` — view + throttles + Polygon orchestration + caching
- **MODIFY** `contracts/urls.py` — register `public/demo-elasticity/` route
- **MODIFY** `backend/settings.py` (inside `DEFAULT_THROTTLE_RATES` at line 156) — add `public_demo_ip` and `public_demo_global` throttle scopes

### `optionsleveling-site` (marketing site)

- **NEW** `widget/elasticity-widget.js` — module entry, mounts and orchestrates
- **NEW** `widget/heatmap-table.js` — builds the table DOM
- **NEW** `widget/refresh-button.js` — live-fetch state machine
- **NEW** `widget/api-adapter.js` — `mapApiToRow` + fetch helpers
- **NEW** `widget/styles.css` — references parent page CSS variables
- **NEW** `widget/lib/{blackScholes.js, elasticityCalculations.js, heatmapPalette.js}` — copies from `stocktimus_app`
- **MODIFY** `index.html` — insert `<section id="live-demo">` (with skeleton rows) + `<script type="module">` tag
- **NEW** `data/elasticity-snapshot.json` — committed JSON, refreshed by cron
- **NEW** `.github/workflows/refresh-snapshot.yml` — twice-daily snapshot refresher
