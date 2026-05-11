/**
 * Filter dropdowns for the elasticity demo widget.
 *
 * Three dropdowns: Ticker, Strike Position, Expiration. Each is a button
 * showing selected values as pill-chips (matching the in-app screener's
 * react-select look), opening a checkbox panel below on click.
 *
 * Convention: "no selection" = "show all" (matches the screener).
 *
 * The component is data-driven: callers pass in the contract list and the
 * dropdowns auto-derive their options from the data. Whenever the user
 * toggles a checkbox, `onFiltersChange(state)` fires with the new state.
 */

const STRIKE_POSITION_LABELS = ['ITM (-20%)', 'ATM', 'OTM (+20%)'];

/**
 * Map a contract's `strike_offset_label` onto one of the three canonical
 * labels above. The API uses different phrasing per option type:
 *   call at -20% strike → "-20% ITM"   (call is ITM when strike < spot)
 *   call at +20% strike → "+20% OTM"   (call is OTM when strike > spot)
 *   put  at -20% strike → "-20% OTM"   (put is OTM when strike < spot)
 *   put  at +20% strike → "+20% ITM"   (put is ITM when strike > spot)
 *   anything at 0%      → "ATM"
 *
 * We group by ITM/ATM/OTM *semantic* status (not geometric offset), so the
 * "ITM (-20%)" filter category catches both calls-at-(-20%) AND puts-at-(+20%).
 */
function normalizeStrikeLabel(rawLabel) {
  if (!rawLabel) return null;
  const s = String(rawLabel).toUpperCase();
  if (s.includes('ATM')) return 'ATM';
  if (s.includes('ITM')) return 'ITM (-20%)';
  if (s.includes('OTM')) return 'OTM (+20%)';
  return null;
}

/**
 * Apply a filter state to a list of rows (screener-keyed format).
 * Empty selection in a group = no constraint on that group (show all).
 */
export function applyFilters(rows, state) {
  if (!Array.isArray(rows)) return [];
  return rows.filter((row) => {
    if (state.tickers.length > 0 && !state.tickers.includes(row['Ticker'])) {
      return false;
    }
    if (state.expirations.length > 0 && !state.expirations.includes(row['Expiration'])) {
      return false;
    }
    if (state.strikes.length > 0) {
      const normalized = normalizeStrikeLabel(row['Strike Offset Label']);
      if (!state.strikes.includes(normalized)) return false;
    }
    return true;
  });
}

/**
 * Attach filter controls to an existing DOM container.
 *
 * @param {Object} opts
 * @param {HTMLElement} opts.containerEl - Element to render the dropdowns into
 * @param {Array<Object>} opts.rows - Current contract rows (screener-keyed)
 * @param {Function} opts.onFiltersChange - Called with new state on every toggle
 * @returns {Object} { setRows(rows), getState() }
 */
export function attachFilterControls({ containerEl, rows, onFiltersChange }) {
  let currentRows = Array.isArray(rows) ? rows : [];
  let state = { tickers: [], strikes: [], expirations: [] };
  let activePanel = null;   // currently-open dropdown panel element

  containerEl.innerHTML = '';
  containerEl.classList.add('ol-filter-bar');

  const tickerDropdown = buildDropdown({
    label: 'Filter by Ticker',
    placeholder: 'Select ticker symbols...',
    getOptions: () => Array.from(new Set(currentRows.map((r) => r['Ticker']))).sort(),
    getSelection: () => state.tickers,
    setSelection: (next) => {
      state = { ...state, tickers: next };
      emit();
    },
    onOpen: closeOthers,
  });

  const strikeDropdown = buildDropdown({
    label: 'Filter by Strike Position',
    placeholder: 'Select strike positions...',
    // Fixed order — these are the only three the backend ever returns.
    getOptions: () => STRIKE_POSITION_LABELS.slice(),
    getSelection: () => state.strikes,
    setSelection: (next) => {
      state = { ...state, strikes: next };
      emit();
    },
    onOpen: closeOthers,
  });

  const expirationDropdown = buildDropdown({
    label: 'Filter by Expiration',
    placeholder: 'Select expiration dates...',
    getOptions: () => Array.from(new Set(currentRows.map((r) => r['Expiration']))).sort(),
    getSelection: () => state.expirations,
    setSelection: (next) => {
      state = { ...state, expirations: next };
      emit();
    },
    onOpen: closeOthers,
  });

  containerEl.appendChild(tickerDropdown.el);
  containerEl.appendChild(strikeDropdown.el);
  containerEl.appendChild(expirationDropdown.el);

  // Single document-level listener so clicks outside any open panel close it.
  // Check the entire .ol-filter that owns the active panel (control + panel)
  // — clicks on the sibling control button must NOT close the panel they just
  // opened, even though the button is outside the panel itself.
  document.addEventListener('mousedown', (ev) => {
    if (!activePanel) return;
    const filterRoot = activePanel.parentElement;
    if (!filterRoot || !filterRoot.contains(ev.target)) {
      activePanel.dispatchEvent(new CustomEvent('ol-close'));
    }
  });

  function closeOthers(exceptPanel) {
    if (activePanel && activePanel !== exceptPanel) {
      activePanel.dispatchEvent(new CustomEvent('ol-close'));
    }
    activePanel = exceptPanel || null;
  }

  function emit() {
    // Re-render each dropdown's selection chips and option checkboxes.
    tickerDropdown.refresh();
    strikeDropdown.refresh();
    expirationDropdown.refresh();
    if (typeof onFiltersChange === 'function') {
      onFiltersChange({ ...state });
    }
  }

  return {
    setRows(nextRows) {
      currentRows = Array.isArray(nextRows) ? nextRows : [];
      // Drop any selected values that no longer exist in the new dataset.
      state.tickers = state.tickers.filter((t) =>
        currentRows.some((r) => r['Ticker'] === t)
      );
      state.expirations = state.expirations.filter((e) =>
        currentRows.some((r) => r['Expiration'] === e)
      );
      tickerDropdown.refresh();
      strikeDropdown.refresh();
      expirationDropdown.refresh();
    },
    getState() {
      return { ...state };
    },
  };
}

/* ------------------------------------------------------------ */
/* Internal dropdown builder                                     */
/* ------------------------------------------------------------ */

function buildDropdown({ label, placeholder, getOptions, getSelection, setSelection, onOpen }) {
  const root = document.createElement('div');
  root.className = 'ol-filter';

  const labelEl = document.createElement('label');
  labelEl.className = 'ol-filter-label';
  labelEl.textContent = label;
  root.appendChild(labelEl);

  const control = document.createElement('button');
  control.type = 'button';
  control.className = 'ol-filter-control';
  control.setAttribute('aria-haspopup', 'listbox');
  control.setAttribute('aria-expanded', 'false');
  root.appendChild(control);

  const panel = document.createElement('div');
  panel.className = 'ol-filter-panel';
  panel.setAttribute('role', 'listbox');
  panel.hidden = true;
  root.appendChild(panel);

  function renderControl() {
    control.innerHTML = '';
    const selection = getSelection();
    if (selection.length === 0) {
      const ph = document.createElement('span');
      ph.className = 'ol-filter-placeholder';
      ph.textContent = placeholder;
      control.appendChild(ph);
    } else {
      selection.forEach((value) => {
        const chip = document.createElement('span');
        chip.className = 'ol-filter-chip';
        chip.innerHTML = `<span>${escapeHtml(value)}</span><button type="button" class="ol-filter-chip-x" aria-label="Remove">×</button>`;
        chip.querySelector('.ol-filter-chip-x').addEventListener('mousedown', (ev) => {
          ev.stopPropagation();
          ev.preventDefault();
          setSelection(selection.filter((v) => v !== value));
        });
        control.appendChild(chip);
      });
    }
    const caret = document.createElement('span');
    caret.className = 'ol-filter-caret';
    caret.textContent = '▾';
    control.appendChild(caret);
  }

  function renderPanel() {
    panel.innerHTML = '';
    const options = getOptions();
    const selection = getSelection();

    // Quick actions (Select all / Clear)
    const actions = document.createElement('div');
    actions.className = 'ol-filter-actions';
    const selectAll = document.createElement('button');
    selectAll.type = 'button';
    selectAll.className = 'ol-filter-action';
    selectAll.textContent = 'Select all';
    selectAll.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      setSelection(options.slice());
    });
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'ol-filter-action';
    clear.textContent = 'Clear';
    clear.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      setSelection([]);
    });
    actions.appendChild(selectAll);
    actions.appendChild(clear);
    panel.appendChild(actions);

    if (options.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'ol-filter-empty';
      empty.textContent = 'No options yet';
      panel.appendChild(empty);
      return;
    }

    options.forEach((value) => {
      const row = document.createElement('label');
      row.className = 'ol-filter-option';
      const checked = selection.includes(value);
      row.innerHTML = `
        <input type="checkbox" ${checked ? 'checked' : ''} />
        <span>${escapeHtml(value)}</span>
      `;
      row.querySelector('input').addEventListener('change', (ev) => {
        if (ev.target.checked) {
          if (!selection.includes(value)) setSelection([...selection, value]);
        } else {
          setSelection(selection.filter((v) => v !== value));
        }
      });
      panel.appendChild(row);
    });
  }

  function open() {
    panel.hidden = false;
    control.setAttribute('aria-expanded', 'true');
    root.classList.add('ol-filter-open');
    renderPanel();
    onOpen?.(panel);
  }

  function close() {
    panel.hidden = true;
    control.setAttribute('aria-expanded', 'false');
    root.classList.remove('ol-filter-open');
  }

  control.addEventListener('mousedown', (ev) => {
    // Only toggle when the click is on the control itself, not on a chip's × button.
    if (ev.target.classList.contains('ol-filter-chip-x')) return;
    ev.preventDefault();
    // Stop the event from reaching the document-level outside-click handler
    // installed in attachFilterControls — otherwise the same mousedown that
    // just opened this panel would immediately close it (button is a sibling
    // of the panel, not inside it).
    ev.stopPropagation();
    if (panel.hidden) open();
    else close();
  });

  panel.addEventListener('ol-close', close);

  renderControl();

  return {
    el: root,
    refresh() {
      renderControl();
      if (!panel.hidden) renderPanel();
    },
  };
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
