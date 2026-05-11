/**
 * Refresh button + attribution state machine.
 *
 * Reads the shared `state` from the orchestrator (whose source/timestamp
 * gets updated whenever a payload is applied) and renders the attribution
 * text. Handles the button's click → fetchLive → re-render flow.
 *
 * Source semantics:
 *   - 'loading'           → "Loading live data…"
 *   - 'live'              → "Updated Xm ago" (DB-cached or fresh)
 *   - 'live-stale'        → "Live data delayed — last refresh Xm ago"
 *   - 'offline-fallback'  → "Showing offline example — backend unreachable"
 *   - 'error'             → "Unable to load — try again"
 *   - 'rate-limited'      → "Rate-limited — try again in a few minutes"
 */

import { fetchLive, formatRelativeTime } from './api-adapter.js';

export function attachRefreshButton({ buttonEl, attributionEl, state, onLive }) {
  let tickInterval = null;

  function renderAttribution() {
    switch (state.source) {
      case 'loading':
        attributionEl.textContent = 'Loading live data…';
        break;
      case 'live':
        attributionEl.textContent = state.generatedAt
          ? `Live · updated ${formatRelativeTime(state.generatedAt)}`
          : 'Live data';
        break;
      case 'live-stale':
        attributionEl.textContent = state.generatedAt
          ? `Live data delayed — last refresh ${formatRelativeTime(state.generatedAt)}`
          : 'Live data delayed';
        break;
      case 'offline-fallback':
        attributionEl.textContent = 'Showing offline example — backend unreachable';
        break;
      case 'rate-limited':
        attributionEl.textContent = 'Rate-limited — try again in a few minutes';
        break;
      case 'error':
        attributionEl.textContent = 'Unable to load — try again';
        break;
      default:
        attributionEl.textContent = '';
    }
  }

  function startTicking() {
    stopTicking();
    tickInterval = setInterval(renderAttribution, 1000);
  }

  function stopTicking() {
    if (tickInterval) {
      clearInterval(tickInterval);
      tickInterval = null;
    }
  }

  function setButtonDisabled(disabled, label) {
    buttonEl.disabled = disabled;
    if (label != null) buttonEl.textContent = label;
  }

  async function handleClick() {
    setButtonDisabled(true, 'Loading…');
    const result = await fetchLive();

    if (result.ok) {
      try { onLive(result.data, { stale: result.stale }); } catch (e) { /* swallow */ }
      startTicking();
      setTimeout(() => setButtonDisabled(false, 'Refresh live'), 5000);
    } else if (result.status === 429) {
      state.source = 'rate-limited';
      stopTicking();
      renderAttribution();
      setTimeout(() => setButtonDisabled(false, 'Refresh live'), 60000);
    } else {
      state.source = 'error';
      stopTicking();
      renderAttribution();
      setTimeout(() => setButtonDisabled(false, 'Refresh live'), 10000);
    }
  }

  buttonEl.addEventListener('click', handleClick);

  // Render once immediately so "Loading live data…" appears during the
  // initial auto-fetch the orchestrator kicks off.
  renderAttribution();
  // Then tick every second so "updated 3s ago" → "updated 4s ago" etc.
  startTicking();
}
