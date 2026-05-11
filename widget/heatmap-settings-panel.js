/**
 * Heatmap Settings panel for the elasticity demo widget.
 *
 * Vanilla-JS port of stocktimus_app/frontend/src/components/Screener/HeatmapSettingsPanel.js
 * — the marketing demo stays bit-identical to the in-app version. Three
 * Days-to-Exit modes (per-contract / fixed / percent) and a 15-button scenario
 * multi-selector. State is owned by this module; the orchestrator subscribes
 * via onChange and re-renders the table.
 */

import { ALL_SCENARIOS, DEFAULT_SCENARIOS, formatScenarioLabel } from './lib/elasticityCalculations.js';

const DEFAULT_FIXED_DAYS = 45;
const DEFAULT_PERCENT = 0.30;

/**
 * @param {Object} opts
 * @param {HTMLElement} opts.containerEl
 * @param {number} opts.initialMaxDays   - max DTE across loaded rows; falls back to 365
 * @param {string|null} opts.initialMaxExpirationDate - ISO date of the latest expiration
 * @param {number} opts.initialContractCount
 * @param {Function} opts.onChange       - ({mode, days, percent, scenarios:Set}) => void
 * @returns {Object} { setMaxDays(n, isoDate?), setContractCount(n), getState(), reset() }
 */
export function attachHeatmapSettingsPanel({
  containerEl,
  initialMaxDays = 365,
  initialMaxExpirationDate = null,
  initialContractCount = 0,
  onChange,
}) {
  let maxDays = Math.max(1, Math.round(initialMaxDays || 365));
  let maxExpirationDate = initialMaxExpirationDate || null;
  let contractCount = initialContractCount || 0;

  let state = {
    mode: 'per-contract',
    days: null,
    percent: null,
    scenarios: new Set(DEFAULT_SCENARIOS),
  };
  let isExpanded = false;

  containerEl.innerHTML = '';
  containerEl.classList.add('ol-settings-panel');

  // ---- DOM scaffolding (built once, refreshed via render*) -----------------

  const header = document.createElement('button');
  header.type = 'button';
  header.className = 'ol-settings-header';
  header.setAttribute('aria-expanded', 'false');
  containerEl.appendChild(header);

  const body = document.createElement('div');
  body.className = 'ol-settings-body';
  body.hidden = true;
  containerEl.appendChild(body);

  // -- Days to Exit row --
  const daysRow = document.createElement('div');
  daysRow.className = 'ol-settings-row';
  body.appendChild(daysRow);

  const daysHeader = document.createElement('div');
  daysHeader.className = 'ol-settings-row-header';
  daysRow.appendChild(daysHeader);

  const daysLabel = document.createElement('label');
  daysLabel.className = 'ol-settings-label';
  daysLabel.textContent = 'Days to Exit';
  daysHeader.appendChild(daysLabel);

  const modeToggle = document.createElement('div');
  modeToggle.className = 'ol-mode-toggle';
  daysHeader.appendChild(modeToggle);

  const modePerContractBtn = makeModeButton('Per Contract', () => switchMode('per-contract'));
  const modeFixedBtn = makeModeButton('Fixed Days', () => switchMode('fixed'));
  const modePercentBtn = makeModeButton('% of Exp', () => switchMode('percent'));
  modeToggle.append(modePerContractBtn, modeFixedBtn, modePercentBtn);

  const dateLabel = document.createElement('span');
  dateLabel.className = 'ol-settings-date';
  daysHeader.appendChild(dateLabel);

  const sliderWrap = document.createElement('div');
  sliderWrap.className = 'ol-slider-wrap';
  daysRow.appendChild(sliderWrap);

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.className = 'ol-settings-slider';
  sliderWrap.appendChild(slider);

  const sliderMarks = document.createElement('div');
  sliderMarks.className = 'ol-slider-marks';
  sliderWrap.appendChild(sliderMarks);

  // -- Scenarios row --
  const scenariosRow = document.createElement('div');
  scenariosRow.className = 'ol-settings-row';
  body.appendChild(scenariosRow);

  const scenariosLabel = document.createElement('label');
  scenariosLabel.className = 'ol-settings-label';
  scenariosLabel.textContent = 'Underlying % Change Scenarios';
  scenariosRow.appendChild(scenariosLabel);

  const scenarioButtonsEl = document.createElement('div');
  scenarioButtonsEl.className = 'ol-scenario-buttons';
  scenariosRow.appendChild(scenarioButtonsEl);

  // Create one button per scenario in ALL_SCENARIOS, store ref by value.
  const scenarioBtnMap = new Map();
  ALL_SCENARIOS.forEach((pct) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ol-scenario-button';
    btn.textContent = formatScenarioLabel(pct);
    btn.addEventListener('click', () => toggleScenario(pct));
    scenarioBtnMap.set(pct, btn);
    scenarioButtonsEl.appendChild(btn);
  });

  // -- Reset row --
  const resetRow = document.createElement('div');
  resetRow.className = 'ol-settings-reset-row';
  body.appendChild(resetRow);

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'ol-settings-reset';
  resetBtn.textContent = 'Reset';
  resetBtn.addEventListener('click', reset);
  resetRow.appendChild(resetBtn);

  // ---- Event wiring --------------------------------------------------------

  header.addEventListener('click', () => {
    isExpanded = !isExpanded;
    body.hidden = !isExpanded;
    header.setAttribute('aria-expanded', String(isExpanded));
    header.classList.toggle('ol-settings-header-open', isExpanded);
  });

  slider.addEventListener('input', () => {
    const v = Number(slider.value);
    if (state.mode === 'percent') {
      state = { ...state, percent: v / 100 };
    } else {
      // Fixed mode (or transitioning into it from per-contract via slider drag).
      state = { ...state, mode: 'fixed', days: v, percent: null };
    }
    renderAll();
    emit();
  });

  // ---- Public API ----------------------------------------------------------

  renderAll();

  return {
    setMaxDays(n, isoDate = null) {
      const next = Math.max(1, Math.round(n || 365));
      maxDays = next;
      maxExpirationDate = isoDate || null;
      // Clamp days if we shrank below current selection.
      if (state.mode === 'fixed' && state.days != null && state.days > maxDays) {
        state = { ...state, days: maxDays };
        emit();
      }
      renderAll();
    },
    setContractCount(n) {
      contractCount = n || 0;
      renderHeader();
    },
    getState() {
      return cloneState(state);
    },
    reset,
  };

  // ---- Helpers -------------------------------------------------------------

  function reset() {
    state = {
      mode: 'per-contract',
      days: null,
      percent: null,
      scenarios: new Set(DEFAULT_SCENARIOS),
    };
    renderAll();
    emit();
  }

  function switchMode(nextMode) {
    if (nextMode === 'per-contract') {
      state = { ...state, mode: 'per-contract', days: null, percent: null };
    } else if (nextMode === 'fixed') {
      const days = state.days || DEFAULT_FIXED_DAYS;
      state = { ...state, mode: 'fixed', days: Math.min(days, maxDays), percent: null };
    } else if (nextMode === 'percent') {
      const percent = state.percent || DEFAULT_PERCENT;
      state = { ...state, mode: 'percent', days: null, percent };
    }
    renderAll();
    emit();
  }

  function toggleScenario(pct) {
    const next = new Set(state.scenarios);
    if (next.has(pct)) next.delete(pct);
    else next.add(pct);
    state = { ...state, scenarios: next };
    renderScenarios();
    renderHeader();
    renderResetButton();
    emit();
  }

  function emit() {
    if (typeof onChange === 'function') {
      onChange(cloneState(state));
    }
  }

  function renderAll() {
    renderHeader();
    renderModeButtons();
    renderSlider();
    renderScenarios();
    renderResetButton();
  }

  function renderHeader() {
    const modeLabel =
      state.mode === 'percent'
        ? `${Math.round((state.percent || DEFAULT_PERCENT) * 100)}% of exp`
        : state.mode === 'fixed'
        ? `${state.days} days`
        : 'Per-contract days';
    header.innerHTML = '';
    const title = document.createElement('span');
    title.className = 'ol-settings-title';
    title.textContent = 'Heatmap Settings';
    const subtitle = document.createElement('span');
    subtitle.className = 'ol-settings-subtitle';
    const subBlue = document.createElement('span');
    subBlue.className = 'ol-settings-subtitle-blue';
    subBlue.textContent = `${modeLabel}, ${state.scenarios.size} scenarios`;
    subtitle.append(subBlue, document.createTextNode(` (${contractCount} contracts)`));
    const chevron = document.createElement('span');
    chevron.className = 'ol-settings-chevron';
    chevron.textContent = '›';
    header.append(title, subtitle, chevron);
  }

  function renderModeButtons() {
    setSelected(modePerContractBtn, state.mode === 'per-contract');
    setSelected(modeFixedBtn, state.mode === 'fixed');
    setSelected(modePercentBtn, state.mode === 'percent');
  }

  function renderSlider() {
    const isPercent = state.mode === 'percent';
    const isPerContract = state.mode === 'per-contract';

    if (isPerContract) {
      // Slider acts as a "preview/seed" for fixed mode — moving it switches
      // to fixed mode (handled in the input handler). Show a neutral position.
      slider.min = '1';
      slider.max = String(maxDays);
      slider.step = '1';
      slider.value = String(Math.min(DEFAULT_FIXED_DAYS, maxDays));
      sliderMarks.innerHTML = '';
      addMark(`1 d.`);
      addMark(`${Math.floor(maxDays / 2)} d.`);
      addMark(formatMaxDateLabel());
      dateLabel.textContent = '';
      dateLabel.hidden = true;
    } else if (isPercent) {
      slider.min = '5';
      slider.max = '100';
      slider.step = '1';
      slider.value = String(Math.round((state.percent || DEFAULT_PERCENT) * 100));
      sliderMarks.innerHTML = '';
      addMark('5%');
      addMark('50%');
      addMark('100%');
      dateLabel.textContent = `${Math.round((state.percent || DEFAULT_PERCENT) * 100)}% of expiration`;
      dateLabel.hidden = false;
    } else {
      // fixed
      slider.min = '1';
      slider.max = String(maxDays);
      slider.step = '1';
      const v = Math.min(state.days || DEFAULT_FIXED_DAYS, maxDays);
      slider.value = String(v);
      sliderMarks.innerHTML = '';
      addMark(`1 d.`);
      addMark(`${Math.floor(maxDays / 2)} d.`);
      addMark(formatMaxDateLabel());
      dateLabel.textContent = formatTargetDate(v);
      dateLabel.hidden = false;
    }
  }

  function addMark(text) {
    const span = document.createElement('span');
    span.textContent = text;
    sliderMarks.appendChild(span);
  }

  function renderScenarios() {
    ALL_SCENARIOS.forEach((pct) => {
      const btn = scenarioBtnMap.get(pct);
      setSelected(btn, state.scenarios.has(pct));
    });
  }

  function renderResetButton() {
    resetRow.hidden = !hasChanges();
  }

  function hasChanges() {
    if (state.mode !== 'per-contract') return true;
    if (state.scenarios.size !== DEFAULT_SCENARIOS.length) return true;
    for (const s of DEFAULT_SCENARIOS) {
      if (!state.scenarios.has(s)) return true;
    }
    return false;
  }

  function formatMaxDateLabel() {
    if (maxExpirationDate) {
      const d = new Date(maxExpirationDate);
      if (!isNaN(d.getTime())) {
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd} (${maxDays} d.)`;
      }
    }
    return formatTargetDate(maxDays);
  }
}

// ---- Pure helpers ----------------------------------------------------------

function makeModeButton(text, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ol-mode-button';
  btn.textContent = text;
  btn.addEventListener('click', onClick);
  return btn;
}

function setSelected(btn, isSelected) {
  btn.classList.toggle('ol-selected', !!isSelected);
}

function cloneState(s) {
  return {
    mode: s.mode,
    days: s.days,
    percent: s.percent,
    scenarios: new Set(s.scenarios),
  };
}

function formatTargetDate(days) {
  const target = new Date(Date.now() + days * 86400000);
  const yyyy = target.getFullYear();
  const mm = String(target.getMonth() + 1).padStart(2, '0');
  const dd = String(target.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} (${days} d.)`;
}
