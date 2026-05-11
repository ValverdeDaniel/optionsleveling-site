/**
 * Heatmap table renderer.
 *
 * Builds a single <table> from a list of screener-style rows. The first
 * 5 columns are sticky on horizontal scroll:
 *   Ticker · Position (Buy Call / Sell Put) · Strike · Expiration · Current Prem
 *
 * Then 4 non-sticky context columns:
 *   Strike Position · Underlying · IV · Days to Exit
 *
 * Then N scenario columns (heatmap-colored).
 */

import {
  computeHeatmapRow,
  computeEffectiveDaysToExit,
  getHeatmapCellColor,
  formatPremiumGain,
  formatScenarioLabel,
  DEFAULT_SCENARIOS,
} from './lib/elasticityCalculations.js';

const STICKY_COLS = [
  { label: 'Ticker',       key: 'Ticker',          stickyIndex: 1 },
  {
    label: 'Position',
    stickyIndex: 2,
    compose: (row) => {
      const pos = capitalize(row['Position Type']);
      const type = capitalize(row['Option Type']);
      if (!pos && !type) return '--';
      return [pos, type].filter(Boolean).join(' ');
    },
  },
  { label: 'Strike',       key: 'Strike',          stickyIndex: 3, format: formatStrike },
  { label: 'Expiration',   key: 'Expiration',      stickyIndex: 4 },
  { label: 'Current Prem', key: 'Current Premium', stickyIndex: 5, format: formatCurrency },
];

// "Days to Exit" is appended at render time because it depends on slider state,
// not on row data — see the row loop below.
const CONTEXT_COLS = [
  { label: 'Strike\nPosition', key: 'Strike Offset Label' },
  { label: 'Underlying',       key: 'Underlying Price',     format: formatCurrency },
  { label: 'IV',               key: 'Implied Volatility',   format: formatIV },
];

const DAYS_TO_EXIT_LABEL = 'Days to\nExit';

function formatStrike(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '--';
  return n % 1 === 0 ? `$${n.toFixed(0)}` : `$${n.toFixed(2)}`;
}

function formatCurrency(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '--';
  return `$${n.toFixed(2)}`;
}

function formatIV(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '--';
  // API returns decimal (0.28); display as percentage (28.0%).
  // Heatmap math auto-detects the form so we don't need to normalize here.
  const pct = n > 5 ? n : n * 100;
  return `${pct.toFixed(1)}%`;
}

function capitalize(s) {
  if (!s || typeof s !== 'string') return s ?? '';
  return s[0].toUpperCase() + s.slice(1);
}

/**
 * Render the heatmap table into the given container.
 *
 * @param {HTMLElement} container
 * @param {Array<Object>} rows - screener-keyed rows (already filtered)
 * @param {number[]} scenarios - underlying %-change columns
 * @param {number|null} daysToExit - fixed days override (null = use row's own)
 * @param {number|null} daysToExitPercent - 0–1 fraction of row's DTE (null = ignore)
 */
export function renderHeatmapTable(container, rows, scenarios = DEFAULT_SCENARIOS, daysToExit = null, daysToExitPercent = null) {
  container.innerHTML = '';

  if (!rows || rows.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'ol-table-empty';
    empty.textContent = 'No contracts match the current filters.';
    container.appendChild(empty);
    return;
  }

  const wrapper = document.createElement('div');
  wrapper.className = 'ol-table-container';

  const scrollEl = document.createElement('div');
  scrollEl.className = 'ol-table-scroll';
  wrapper.appendChild(scrollEl);

  const table = document.createElement('table');
  table.className = 'ol-table';
  scrollEl.appendChild(table);

  // --- thead ---
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');

  STICKY_COLS.forEach((col) => {
    const th = document.createElement('th');
    th.textContent = col.label;
    th.className = `ol-th ol-th-sticky ol-th-sticky-${col.stickyIndex}`;
    headRow.appendChild(th);
  });

  CONTEXT_COLS.forEach((col) => {
    const th = document.createElement('th');
    th.className = 'ol-th';
    // \n in label → two-line header
    th.innerHTML = escapeHtml(col.label).replace(/\n/g, '<br>');
    headRow.appendChild(th);
  });

  // Days to Exit (computed from slider state, not row data)
  const daysHeaderTh = document.createElement('th');
  daysHeaderTh.className = 'ol-th';
  daysHeaderTh.innerHTML = escapeHtml(DAYS_TO_EXIT_LABEL).replace(/\n/g, '<br>');
  headRow.appendChild(daysHeaderTh);

  scenarios.forEach((pct) => {
    const th = document.createElement('th');
    th.textContent = formatScenarioLabel(pct);
    th.className = 'ol-th ol-th-scenario';
    th.title =
      pct === 0
        ? 'Time decay only — no underlying price change'
        : `Projected premium gain if the underlying ${pct > 0 ? 'rises' : 'drops'} ${Math.abs(pct)}%`;
    headRow.appendChild(th);
  });

  thead.appendChild(headRow);
  table.appendChild(thead);

  // --- tbody ---
  const tbody = document.createElement('tbody');

  rows.forEach((row, rowIdx) => {
    const tr = document.createElement('tr');
    tr.className = rowIdx % 2 === 0 ? 'ol-tr-even' : 'ol-tr-odd';

    STICKY_COLS.forEach((col) => {
      const td = document.createElement('td');
      if (col.compose) {
        td.textContent = col.compose(row);
      } else {
        const raw = row[col.key];
        td.textContent = col.format ? col.format(raw) : String(raw ?? '--');
      }
      td.className = `ol-td ol-td-sticky ol-td-sticky-${col.stickyIndex}`;
      tr.appendChild(td);
    });

    CONTEXT_COLS.forEach((col) => {
      const td = document.createElement('td');
      const raw = row[col.key];
      td.textContent = col.format ? col.format(raw) : (raw == null ? '--' : String(raw));
      td.className = 'ol-td ol-td-context';
      tr.appendChild(td);
    });

    // Days to Exit — derived from slider state, not from the row.
    const daysUntilExp = parseFloat(row['Days Until Expiration']);
    const effectiveDays = Number.isFinite(daysUntilExp)
      ? computeEffectiveDaysToExit(daysUntilExp, daysToExit, daysToExitPercent, parseFloat(row['Days to Gain']))
      : null;
    const daysTd = document.createElement('td');
    daysTd.className = 'ol-td ol-td-context';
    daysTd.textContent = effectiveDays == null ? '--' : String(effectiveDays);
    tr.appendChild(daysTd);

    // Compute the per-row heatmap once (vs once per cell).
    const heatmap = computeHeatmapRow(row, daysToExit, scenarios, daysToExitPercent);

    scenarios.forEach((pct) => {
      const cell = heatmap[pct];
      const td = document.createElement('td');
      td.className = 'ol-td ol-td-scenario';

      if (cell && cell.premiumGain != null && !Number.isNaN(cell.premiumGain)) {
        td.textContent = formatPremiumGain(cell.premiumGain);
        const color = getHeatmapCellColor(cell.premiumGain, 'premiumGain');
        if (color.backgroundColor) td.style.backgroundColor = color.backgroundColor;
        if (color.color) td.style.color = color.color;

        const fmtD = (v) =>
          v != null && !Number.isNaN(v) ? `$${Number(v).toFixed(2)}` : '--';
        td.title =
          `Underlying: ${fmtD(row['Underlying Price'])} → ${fmtD(cell.simulatedStock)}\n` +
          `Premium:    ${fmtD(row['Current Premium'])} → ${fmtD(cell.projectedPremium)}`;
      } else {
        td.textContent = '--';
        td.classList.add('ol-td-empty');
      }

      tr.appendChild(td);
    });

    tbody.appendChild(tr);
  });

  table.appendChild(tbody);
  container.appendChild(wrapper);
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
