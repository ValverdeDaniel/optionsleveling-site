/**
 * Elasticity widget — entry point.
 *
 * Mounts to #elasticity-widget-root. On page load, auto-fetches the live
 * endpoint (server-cached ~30 min). Falls back to the committed snapshot
 * if the backend is unreachable. Filter dropdowns above the table narrow
 * the visible rows; the underlying contract list is unchanged.
 *
 * No build step — this file is loaded directly via <script type="module">.
 */

import { fetchLive, fetchSnapshot, mapApiToRow } from './api-adapter.js';
import { renderHeatmapTable } from './heatmap-table.js';
import { attachRefreshButton } from './refresh-button.js';
import { attachFilterControls, applyFilters } from './filter-controls.js';
import { attachHeatmapSettingsPanel } from './heatmap-settings-panel.js';
import { DEFAULT_SCENARIOS } from './lib/elasticityCalculations.js';

const MOUNT_ID = 'elasticity-widget-root';

function init() {
  const root = document.getElementById(MOUNT_ID);
  if (!root) return;

  const filterStripEl = root.querySelector('[data-filter-strip]');
  const settingsPanelEl = root.querySelector('[data-settings-panel]');
  const tableContainer = root.querySelector('[data-table-container]');
  const buttonEl = root.querySelector('[data-refresh-button]');
  const attributionEl = root.querySelector('[data-attribution]');

  if (!filterStripEl || !settingsPanelEl || !tableContainer || !buttonEl || !attributionEl) return;

  // Shared state for the refresh button — tracks the source and timestamp of
  // whatever the widget last rendered, so the attribution can update.
  const state = {
    source: 'loading',
    generatedAt: null,
  };

  let rawRows = [];
  let filterState = { tickers: [], strikes: [], expirations: [] };
  let settingsState = {
    mode: 'per-contract',
    days: null,
    percent: null,
    scenarios: new Set(DEFAULT_SCENARIOS),
  };

  const filterApi = attachFilterControls({
    containerEl: filterStripEl,
    rows: rawRows,
    onFiltersChange: (next) => {
      filterState = next;
      rerenderTable();
    },
  });

  const settingsApi = attachHeatmapSettingsPanel({
    containerEl: settingsPanelEl,
    initialMaxDays: 365,
    initialMaxExpirationDate: null,
    initialContractCount: 0,
    onChange: (next) => {
      settingsState = next;
      rerenderTable();
    },
  });

  function rerenderTable() {
    const filtered = applyFilters(rawRows, filterState);
    const sortedScenarios = Array.from(settingsState.scenarios).sort((a, b) => a - b);
    const days = settingsState.mode === 'fixed' ? settingsState.days : null;
    const percent = settingsState.mode === 'percent' ? settingsState.percent : null;
    renderHeatmapTable(tableContainer, filtered, sortedScenarios, days, percent);
  }

  function applyPayload(payload, source) {
    if (!payload || !Array.isArray(payload.contracts)) return;
    rawRows = payload.contracts.map(mapApiToRow);
    filterApi.setRows(rawRows);

    // Update settings panel with the new dataset's max DTE / expiration date.
    let maxDte = 0;
    let maxExp = null;
    rawRows.forEach((r) => {
      const d = Number(r['Days Until Expiration']);
      if (!isNaN(d) && d > maxDte) {
        maxDte = d;
        maxExp = r['Expiration'] || null;
      }
    });
    settingsApi.setMaxDays(maxDte || 365, maxExp);
    settingsApi.setContractCount(rawRows.length);

    rerenderTable();
    state.source = source;
    state.generatedAt = payload.generated_at || null;
  }

  // Wire up the refresh button immediately so it's responsive even while the
  // initial fetch is in flight. The button just re-runs fetchLive.
  attachRefreshButton({
    buttonEl,
    attributionEl,
    state,
    onLive: (payload, { stale }) => applyPayload(payload, stale ? 'live-stale' : 'live'),
  });

  // Initial load: try live first (which is server-cached), fall back to
  // the committed snapshot only if the backend is unreachable.
  (async () => {
    const liveResult = await fetchLive();
    if (liveResult.ok) {
      applyPayload(liveResult.data, liveResult.stale ? 'live-stale' : 'live');
      return;
    }
    try {
      const snapshot = await fetchSnapshot();
      applyPayload(snapshot, 'offline-fallback');
    } catch (err) {
      state.source = 'error';
      state.generatedAt = null;
    }
  })();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
