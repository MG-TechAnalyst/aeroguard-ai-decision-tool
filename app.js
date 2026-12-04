(() => {
  'use strict';

  const CONFIG = window.AEROGUARD_CONFIG || { API_BASE_URL: '', DEMO_DEFAULT_SCENARIO: 'baseline' };
  const HISTORICAL = {
    records: 570266,
    operated: 565402,
    delayed15: 129154,
    delayRate: 0.2284286224668466,
    tueWedRate: 0.16540491193694196,
    thuFriRate: 0.28390577592812954,
    timeBlockLow: '0600-0659',
    timeBlockLowRate: 0.07507097045526233,
    timeBlockHigh: '2000-2059',
    timeBlockHighRate: 0.37395738795972167,
    benchmarkAirports: 132,
    p50: 0.19891247023591407,
    p90: 0.2677386458915091
  };
  const WEATHER_POINTS = { VFR: 0, MVFR: 1, IFR: 2, LIFR: 3 };
  const HISTORICAL_POINTS = { LOW: 1, WATCH: 2, HIGH: 3 };
  const DEMO_WEATHER = {
    baseline: { ORD: 'LIFR', DEN: 'VFR', DFW: 'MVFR', ATL: 'IFR', LAX: 'VFR', SEA: 'IFR' },
    clear: { ORD: 'VFR', DEN: 'VFR', DFW: 'VFR', ATL: 'VFR', LAX: 'VFR', SEA: 'VFR' },
    severe: { ORD: 'LIFR', DEN: 'IFR', DFW: 'LIFR', ATL: 'IFR', LAX: 'MVFR', SEA: 'IFR' }
  };

  let airports = [];
  let currentPayload = null;
  let activeRehearsal = null;
  let latestResults = [];
  let toastTimer = null;

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));
  const safeText = (value) => String(value ?? '');
  const escapeHtml = (value) => safeText(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const fmtPct = (value, digits = 2) => Number.isFinite(Number(value)) ? `${(Number(value) * 100).toFixed(digits)}%` : '—';
  const fmtInt = (value) => Number(value || 0).toLocaleString('en-US');
  const baseUrl = () => String(CONFIG.API_BASE_URL || '').replace(/\/$/, '');
  const isLiveConfigured = () => Boolean(baseUrl());

  function parseCSV(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (c === '"') quoted = false;
        else field += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
      else field += c;
    }
    if (field.length || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row); }
    if (!rows.length) return [];
    const headers = rows.shift().map(x => x.replace(/^\uFEFF/, '').trim());
    return rows.filter(r => r.some(x => String(x).trim() !== '')).map(r => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ''])));
  }

  async function loadLocalAirports() {
    try {
      const response = await fetch('./data/airport_inputs.csv', { cache: 'no-store' });
      if (!response.ok) throw new Error(`Could not load bundled airport_inputs.csv (${response.status}).`);
      const rows = parseCSV(await response.text());
      if (rows.length < 6) throw new Error('The bundled airport input file contains fewer than six airport rows.');
      return rows;
    } catch (error) {
      // Direct file:// opening blocks fetch() in several browsers. Use the same
      // bundled CSV rows embedded in config.js for the offline demo only.
      if (Array.isArray(CONFIG.DEMO_AIRPORTS) && CONFIG.DEMO_AIRPORTS.length >= 6) return CONFIG.DEMO_AIRPORTS.map(row => ({ ...row }));
      throw error;
    }
  }

  function parseTimestamp(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number' || /^\d+(\.\d+)?$/.test(String(value))) return new Date(Number(value) * 1000);
    const d = new Date(String(value));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function noteDirective(notes) {
    const value = safeText(notes).trim().toUpperCase();
    if (value.startsWith('[HOLD]')) return 'HOLD';
    if (value.startsWith('[NO_DEPLOY]')) return 'NO_DEPLOY';
    return null;
  }

  function number(value, fallback = 0) {
    if (value === null || value === undefined || String(value).trim() === '') return fallback;
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  // Deterministic browser-side mirror of the Python policy; backend remains authoritative in live mode.
  function calculateDecisions(rows, weatherByIcao, options = {}) {
    const now = options.now || new Date();
    const availableTeams = Math.max(0, Math.floor(number(options.availableTeams, 3)));
    const maxAge = number(options.maxMetarAgeMinutes, 90);
    const prepared = rows.map(row => {
      const code = safeText(row.airport_code).toUpperCase().trim();
      const icao = safeText(row.icao_code).toUpperCase().trim();
      const historicalBand = safeText(row.historical_risk_band).toUpperCase().trim();
      if (!(historicalBand in HISTORICAL_POINTS)) {
        return { airport_code: code, airport_name: row.airport_name || '', status: 'MANUAL REVIEW', reason: 'Historical risk band missing or unsupported.', recommended_teams: 0, composite_score: null, decision_mode: 'LIVE' };
      }
      const historicScore = HISTORICAL_POINTS[historicalBand];
      const weatherOverride = safeText(row.live_weather_override).toUpperCase().trim();
      const resourceOverride = row.max_team_units_override !== undefined && row.max_team_units_override !== null && String(row.max_team_units_override).trim() !== '';
      const rehearsalWeather = Boolean(weatherOverride);
      const rehearsalUsed = rehearsalWeather || resourceOverride;
      const weatherItem = weatherByIcao[icao] || {};
      const category = rehearsalWeather ? weatherOverride : weatherItem.category;
      const observedAt = parseTimestamp(weatherItem.observed_at);
      const age = observedAt ? Math.max(0, (now.getTime() - observedAt.getTime()) / 60000) : null;
      const cap = resourceOverride ? Math.max(0, Math.floor(number(row.max_team_units_override, 0))) : Math.max(0, Math.floor(number(row.base_team_slots, 1)));
      const result = {
        airport_code: code,
        airport_name: row.airport_name || '',
        icao_code: icao,
        historical_records: Math.floor(number(row.historical_records)),
        operated_flights: Math.floor(number(row.operated_flights)),
        dep15_count: Math.floor(number(row.dep15_count)),
        historical_delay_rate_15: number(row.historical_delay_rate_15),
        historical_cancellation_rate: number(row.historical_cancellation_rate),
        historical_risk_band: historicalBand,
        historical_score: historicScore,
        weather_category: WEATHER_POINTS[category] === undefined ? 'UNKNOWN' : category,
        weather_source: weatherItem.source || (rehearsalWeather ? 'REHEARSAL OVERRIDE' : 'UNKNOWN'),
        metar_observed_at_utc: observedAt ? observedAt.toISOString() : null,
        metar_age_minutes: age === null ? null : Math.round(age * 10) / 10,
        weather_score: WEATHER_POINTS[category] === undefined ? null : WEATHER_POINTS[category],
        composite_score: null,
        team_cap: cap,
        rehearsal_used: rehearsalUsed,
        decision_mode: rehearsalUsed ? 'REHEARSAL ONLY' : 'LIVE',
        notes: safeText(row.notes),
        recommended_teams: 0
      };
      const directive = noteDirective(row.notes);
      if (directive === 'HOLD') { result.status = 'MANUAL REVIEW — HOLD'; result.reason = 'Sheet note begins [HOLD]; automated allocation is blocked.'; return result; }
      if (directive === 'NO_DEPLOY') { result.status = 'DO NOT DEPLOY'; result.reason = 'Sheet note begins [NO_DEPLOY]; allocation is blocked for this airport.'; return result; }
      if (!rehearsalWeather) {
        if (!(WEATHER_POINTS[category] !== undefined) || !observedAt || age === null) { result.status = 'MANUAL REVIEW — LIVE DATA UNAVAILABLE'; result.reason = 'No usable METAR category and observation timestamp; do not assume VFR.'; return result; }
        if (age > maxAge) { result.status = 'MANUAL REVIEW — METAR STALE'; result.reason = `METAR age ${age.toFixed(1)} minutes exceeds the ${maxAge}-minute prototype limit.`; return result; }
      } else if (WEATHER_POINTS[category] === undefined) {
        result.status = 'MANUAL REVIEW — INVALID REHEARSAL VALUE'; result.reason = 'Weather rehearsal override must be VFR, MVFR, IFR or LIFR.'; return result;
      }
      const weatherScore = WEATHER_POINTS[category];
      const score = historicScore + weatherScore;
      result.weather_score = weatherScore;
      result.composite_score = score;
      result.priority_eligible = score >= 3;
      if (score < 3) { result.status = 'MONITOR'; result.reason = `Composite score ${score} is below deployment threshold 3.`; return result; }
      if (cap <= 0) { result.status = 'RESOURCE BLOCKED'; result.reason = 'Score meets deployment threshold, but the row-level team cap is zero.'; return result; }
      result.status = 'ELIGIBLE — AWAITING ALLOCATION';
      result.reason = `Composite score ${score} meets deployment threshold 3.`;
      return result;
    });

    const candidates = prepared.filter(x => x.status === 'ELIGIBLE — AWAITING ALLOCATION');
    candidates.sort((a, b) => b.composite_score - a.composite_score || b.historical_cancellation_rate - a.historical_cancellation_rate || b.historical_delay_rate_15 - a.historical_delay_rate_15 || a.airport_code.localeCompare(b.airport_code));
    let remaining = availableTeams;
    for (const item of candidates) {
      const assigned = Math.min(item.team_cap, remaining);
      item.recommended_teams = assigned;
      remaining -= assigned;
      if (assigned > 0) {
        item.status = item.rehearsal_used ? 'WHAT-IF: WOULD DEPLOY' : 'DEPLOY TEAM';
        item.reason = `Composite score ${item.composite_score}; allocated ${assigned} team(s) after applying the published tie-break order.`;
      } else {
        item.status = item.rehearsal_used ? 'WHAT-IF: STANDBY' : 'STANDBY — GLOBAL CAPACITY';
        item.reason = 'Eligible by score, but all global response teams have already been allocated.';
      }
    }
    for (const item of prepared) {
      if (item.rehearsal_used && item.status === 'MONITOR') item.status = 'WHAT-IF: MONITOR';
      if (item.rehearsal_used && item.status === 'RESOURCE BLOCKED') item.status = 'WHAT-IF: RESOURCE BLOCKED';
    }
    return prepared;
  }

  function demoWeather(scenario) {
    const selected = DEMO_WEATHER[scenario] || DEMO_WEATHER.baseline;
    const now = new Date().toISOString();
    return Object.fromEntries(Object.entries(selected).map(([code, category]) => {
      const airport = airports.find(x => x.airport_code === code);
      return [airport?.icao_code || '', { category, observed_at: now, source: 'DEMO SCENARIO — SIMULATED, NOT LIVE' }];
    }));
  }

  async function fetchLiveDecision(overrides = null) {
    const url = `${baseUrl()}/api/decision`;
    const request = overrides ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ overrides }) } : { method: 'GET' };
    const response = await fetch(url, { ...request, cache: 'no-store' });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Secure decision service returned ${response.status}.`);
    return body;
  }

  async function loadDecision(options = {}) {
    showError('');
    const scenario = $('#demoScenario')?.value || CONFIG.DEMO_DEFAULT_SCENARIO || 'baseline';
    if (isLiveConfigured()) {
      try {
        currentPayload = await fetchLiveDecision(options.overrides || null);
        currentPayload.dataMode = 'LIVE';
        currentPayload.live = true;
      } catch (error) {
        currentPayload = { dataMode: 'LIVE ERROR', live: false, decisions: [], generatedAt: new Date().toISOString(), error: error.message };
        showError(`Live refresh failed: ${error.message} No simulated values have been substituted for live evidence.`);
      }
    } else {
      try {
        if (!airports.length) airports = await loadLocalAirports();
        const cloned = airports.map(row => ({ ...row }));
        const overrideMap = options.overrides || null;
        if (overrideMap) {
          cloned.forEach(row => {
            const value = overrideMap[row.airport_code];
            if (value) Object.assign(row, value);
          });
        }
        const weather = demoWeather(scenario);
        currentPayload = {
          dataMode: 'DEMO', live: false,
          generatedAt: new Date().toISOString(),
          sheetSource: 'Bundled CSV file — local project copy',
          weatherSource: 'Illustrative scenario fixtures; not live observations',
          teamsAvailable: 3,
          decisions: calculateDecisions(cloned, weather, { availableTeams: 3 }),
          scenario
        };
      } catch (error) {
        currentPayload = { dataMode: 'DEMO ERROR', live: false, decisions: [], error: error.message };
        showError(error.message);
      }
    }
    latestResults = currentPayload.decisions || [];
    renderAll();
  }

  function showError(message) {
    const el = $('#errorBanner');
    if (!message) { el.classList.add('hidden'); el.textContent = ''; return; }
    el.textContent = message;
    el.classList.remove('hidden');
  }

  function statusClass(status) {
    if (status.includes('DEPLOY TEAM') || status.includes('WOULD DEPLOY')) return 'status-deploy';
    if (status.includes('MONITOR')) return 'status-monitor';
    if (status.includes('MANUAL REVIEW') || status.includes('DO NOT DEPLOY')) return 'status-review';
    if (status.includes('BLOCKED')) return 'status-blocked';
    return 'status-standby';
  }

  function statusShort(status) {
    if (status.includes('WOULD DEPLOY')) return 'WHAT-IF DEPLOY';
    if (status === 'DEPLOY TEAM') return 'DEPLOY TEAM';
    if (status.includes('MANUAL REVIEW')) return 'MANUAL REVIEW';
    if (status.includes('DO NOT DEPLOY')) return 'DO NOT DEPLOY';
    if (status.includes('MONITOR')) return 'MONITOR';
    if (status.includes('RESOURCE BLOCKED')) return 'RESOURCE BLOCKED';
    if (status.includes('STANDBY')) return 'STANDBY';
    return status;
  }

  function renderAll() {
    const live = Boolean(currentPayload?.live);
    $('#modeChip').className = `mode-chip ${live ? 'live' : ''}`;
    $('#modeChip').innerHTML = `<i></i> ${live ? 'LIVE SOURCES' : 'DEMO MODE'}`;
    $('#demoBanner').classList.toggle('hidden', live);
    $('#currentDate').textContent = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
    $('#cycleTime').textContent = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
    $('#updatedAt').textContent = currentPayload?.generatedAt ? new Date(currentPayload.generatedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC' : 'Not available';
    $('#kpiFlights').textContent = fmtInt(HISTORICAL.records);
    $('#kpiDelay').innerHTML = `${(HISTORICAL.delayRate * 100).toFixed(2)}<span>%</span>`;
    const allocated = latestResults.reduce((sum, item) => sum + number(item.recommended_teams), 0);
    const review = latestResults.filter(x => x.status?.includes('MANUAL REVIEW') || x.status?.includes('DO NOT DEPLOY')).length;
    $('#kpiTeams').innerHTML = `${allocated}<span class="value-unit"> / ${number(currentPayload?.teamsAvailable, 3)}</span>`;
    $('#kpiTeamsNote').textContent = currentPayload?.live ? 'Response capacity in configured Sheet / policy' : 'Fictional scenario capacity · simulated inputs';
    $('#kpiReview').textContent = String(review);
    $('#capacityCount').textContent = `${allocated} of ${number(currentPayload?.teamsAvailable, 3)}`;
    $('#capacityVisual').innerHTML = Array.from({ length: Math.max(1, number(currentPayload?.teamsAvailable, 3)) }, (_, i) => `<div class="capacity-unit ${i < allocated ? 'used' : ''}"></div>`).join('');
    $('#teamAllocation').textContent = `${allocated} / ${number(currentPayload?.teamsAvailable, 3)} TEAM UNITS ALLOCATED`;
    renderTable();
    updateAssistantStatus();
  }

  function renderTable() {
    const filter = $('#airportFilter').value;
    const visible = latestResults.filter(row => {
      if (filter === 'ALL') return true;
      if (filter === 'MANUAL REVIEW') return row.status.includes('MANUAL REVIEW') || row.status.includes('DO NOT DEPLOY');
      if (filter === 'DEPLOY TEAM') return row.status.includes('DEPLOY TEAM') || row.status.includes('WOULD DEPLOY');
      if (filter === 'MONITOR') return row.status.includes('MONITOR');
      return true;
    });
    if (!visible.length) {
      $('#decisionRows').innerHTML = '<tr><td colspan="7" class="empty-state">No airports match this filter.</td></tr>';
      return;
    }
    $('#decisionRows').innerHTML = visible.map(row => {
      const riskClass = `risk-${String(row.historical_risk_band || 'low').toLowerCase()}`;
      const weather = row.weather_category || 'UNKNOWN';
      const weatherClass = weather === 'UNKNOWN' ? 'unknown' : '';
      const score = row.composite_score === null || row.composite_score === undefined ? '—' : row.composite_score;
      return `<tr>
        <td><div class="airport-cell"><div class="airport-code">${escapeHtml(row.airport_code)}</div><div><div class="airport-name">${escapeHtml(row.airport_name)}</div><div class="airport-icao">${escapeHtml(row.icao_code || '')}</div></div></div></td>
        <td><span class="risk-pill ${riskClass}">${escapeHtml(row.historical_risk_band || 'UNKNOWN')}</span> <span class="score-caption">${fmtPct(row.historical_delay_rate_15)}</span></td>
        <td><span class="weather-pill ${weatherClass}">${escapeHtml(weather)}</span></td>
        <td><span class="score-cell">${escapeHtml(score)}</span><span class="score-caption">/ 6</span></td>
        <td><span class="status-pill ${statusClass(row.status || '')}">${escapeHtml(statusShort(row.status || 'UNKNOWN'))}</span></td>
        <td><span class="team-number">${number(row.recommended_teams)} / ${number(row.team_cap, 1)}</span></td>
        <td><button class="row-detail" data-detail="${escapeHtml(row.airport_code)}" aria-label="View ${escapeHtml(row.airport_code)} decision details">↗</button></td>
      </tr>`;
    }).join('');
    $$('[data-detail]').forEach(button => button.addEventListener('click', () => showDetails(button.dataset.detail)));
  }

  function showDetails(code) {
    const row = latestResults.find(item => item.airport_code === code);
    if (!row) return;
    $('#detailTitle').textContent = `${row.airport_code} · ${row.airport_name}`;
    const fields = [
      ['Historical records', fmtInt(row.historical_records)], ['Operated flights', fmtInt(row.operated_flights)],
      ['Historical 15+ delay rate', fmtPct(row.historical_delay_rate_15)], ['Historical risk score', `${row.historical_score ?? '—'} / 3`],
      ['Live / scenario category', row.weather_category || 'UNKNOWN'], ['Weather points', row.weather_score ?? '—'],
      ['Composite score', row.composite_score ?? 'Not calculated'], ['Team cap', row.team_cap ?? '—'],
      ['Teams recommended', row.recommended_teams ?? 0], ['Data mode', row.decision_mode || currentPayload.dataMode],
      ['Weather source', row.weather_source || currentPayload.weatherSource || 'Not available'],
      ['METAR age', row.metar_age_minutes === null || row.metar_age_minutes === undefined ? 'Not available' : `${row.metar_age_minutes} minutes`]
    ];
    $('#detailBody').innerHTML = `<div class="dialog-content"><div class="trace-grid">${fields.map(([label, value]) => `<div class="trace-item"><span>${escapeHtml(label.toUpperCase())}</span><b>${escapeHtml(value)}</b></div>`).join('')}</div><div class="trace-reason"><strong>Decision explanation:</strong> ${escapeHtml(row.reason || 'No explanation available.')}</div>${row.notes ? `<div class="trace-reason"><strong>Sheet notes:</strong> ${escapeHtml(row.notes)}</div>` : ''}<div class="trace-reason"><strong>Interpretation:</strong> ${currentPayload.live ? 'Live source mode. Verify the observation timestamp and source before operational use.' : 'Demo scenario only. The weather category is simulated and must not be presented as a live observation.'} A manager retains final authority.</div></div>`;
    $('#detailDialog').showModal();
  }

  function renderInsights() {
    const cards = [
      { id: 'I1', title: 'Volume is not the same as risk', metric: 'ORD: 29.53% · DAL: 36.48%', text: 'ORD had the largest airport record volume (32,301), but Dallas Love Field had the highest 15+ delay rate among the 132-airport cohort with at least 500 records.', check: 'Rates recomputed from delayed operated flights / operated flights. DAL is a network benchmark, not one of the six decision units.' },
      { id: 'I2', title: 'The weekday pattern repeats across all six airports', metric: 'Network Thu–Fri rate: 28.39% vs Tue–Wed: 16.54%', text: 'The pooled network rate was 1.72 times higher on Thursday and Friday than on Tuesday and Wednesday. All six selected airports showed the same direction.', check: 'Airport-level weighted rates recomputed within each airport. One-month descriptive pattern; weekday is not a standalone action trigger.' },
      { id: 'I3', title: 'Late scheduled departures had higher delay rates', metric: '20:00–20:59: 37.40% · 06:00–06:59: 7.51%', text: 'The network delay rate in the 20:00–20:59 scheduled departure block was approximately 4.98 times the 06:00–06:59 rate.', check: 'Grouped by scheduled departure-time block using operated-flight denominators. The data do not establish the mechanism.' },
      { id: 'I4', title: 'Priority changes when delay severity changes', metric: '15+, 30+ and 60+ minute thresholds', text: 'Raising the delay threshold reduces every airport rate. The top three remain ORD, DFW and DEN, while lower-ranked airports exchange places.', check: 'Recomputed from DepDelayMinutes using the same operated-flight denominators. Delay severity is not equivalent to passenger harm or cost.' },
      { id: 'I5', title: 'Monthly averages can hide severe days', metric: 'ORD · 19 Sep: 80.02% delay rate · 19.18% cancellations', text: 'ORD recorded 681 delayed operated flights and 202 cancellations on 19 September. MDW also showed exceptionally high disruption that day.', check: 'Daily rates recalculated from flight rows with separate delay and cancellation denominators. The event cause is not established by this dataset.' },
      { id: 'I6', title: 'Delay and cancellation rankings differ', metric: 'DAL highest delay rate · BOS highest cancellation rate', text: 'Among airports with at least 500 records, DAL led the delay-rate ranking at 36.48%, while BOS had the highest cancellation rate at 3.76%.', check: 'Separate airport rankings using the same 132-airport cohort. One-month rates; low-volume airports excluded.' },
      { id: 'I7', title: 'Historical weather attribution is not live weather', metric: '441,433 missing WeatherDelay values', text: 'The BTS WeatherDelay field is blank on 441,433 records and describes retrospectively attributed delay minutes, not current observed weather.', check: 'Checked source README definitions and missing-value counts. Current METAR observations are fetched separately from Aviation Weather Center.' }
    ];
    $('#insightGrid').innerHTML = cards.map(card => `<article class="insight-tile"><div class="insight-number">${card.id} / BIG-DATA FINDING</div><h3>${card.title}</h3><div class="insight-metric">${card.metric}</div><p>${card.text}</p><div class="insight-check"><strong>CHECK & LIMITATION:</strong> ${card.check}</div></article>`).join('');
  }

  function updateAssistantStatus() {
    const live = Boolean(currentPayload?.live);
    const status = $('#aiStatus');
    status.querySelector('b').textContent = live ? 'Secure decision service' : 'Decision explainer';
    status.querySelector('span:not(.ai-orb)').textContent = live ? 'AI availability depends on backend configuration' : 'AI backend not connected in demo mode';
  }

  function renderAnswerLocal(question) {
    const q = question.toLowerCase();
    if (q.includes('today') || q.includes('what should we do')) {
      if (!latestResults.length) return 'No decision output is available. Refresh the evidence or check the data configuration.';
      const lines = latestResults.map(r => `${r.airport_code}: ${statusShort(r.status)} · score ${r.composite_score ?? 'not calculated'} · teams ${r.recommended_teams || 0} — ${r.reason}`).join('\n');
      const demoWarn = currentPayload.live ? '' : '\n\nDEMO ONLY: Weather values are simulated, not live.';
      return `Current decision queue:\n${lines}${demoWarn}\n\nThree response teams are a fictional scenario assumption. Manager approval remains mandatory.`;
    }
    if (q.includes('why') || /\b(ord|den|dfw|atl|lax|sea)\b/i.test(question)) {
      const code = (question.toUpperCase().match(/\b(ORD|DEN|DFW|ATL|LAX|SEA)\b/) || [])[1] || 'ORD';
      const row = latestResults.find(r => r.airport_code === code);
      if (!row) return `I cannot find ${code} in the current six-airport decision set.`;
      return `${code} is currently ${statusShort(row.status)}.\n\nHistorical evidence: ${row.historical_risk_band} band, score ${row.historical_score}/3, based on a September 2026 15+ minute departure-delay rate of ${fmtPct(row.historical_delay_rate_15)}.\nCurrent ${currentPayload.live ? 'METAR' : 'simulated weather'}: ${row.weather_category}, worth ${row.weather_score ?? 'no'} weather points.\nComposite: ${row.composite_score ?? 'not calculated'} (historical score + weather points).\nAllocation: ${row.recommended_teams || 0} team(s), subject to the 3-team global cap and published tie-break rules.\n\nReason: ${row.reason}\n\n${currentPayload.live ? 'Check the METAR age and source before relying on this result.' : 'This is a demo scenario, not a live operational recommendation.'}`;
    }
    if (q.includes('weekday') || q.includes('thu') || q.includes('tue')) {
      return 'Historical insight I2: the pooled network 15+ minute departure-delay rate was 28.39% on Thursday–Friday versus 16.54% on Tuesday–Wednesday, a 1.72× ratio. The same direction held at all six selected airports (airport-level ratios 1.47×–1.83×). This is a one-month descriptive association, not proof that weekday causes delays. It is context for staffing attention, not a standalone deployment trigger.';
    }
    if (q.includes('time block') || q.includes('time of day') || q.includes('scheduled departure')) {
      return 'Historical insight I3: the 20:00–20:59 scheduled departure block had the highest network 15+ minute delay rate (37.40%, 8,653 of 23,139 operated flights). The 06:00–06:59 block had the lowest (7.51%, 2,856 of 38,044). The high-to-low rate ratio is about 4.98×. This is a network-level historical pattern, not a current airport forecast or a causal explanation.';
    }
    if (q.includes('financial') || q.includes('cost') || q.includes('passenger') || q.includes('compensation')) {
      return "OUT OF SCOPE: the dataset does not contain passenger counts, passenger-level disruption, compensation, airline cost or recovery-team cost. AeroGuard cannot estimate today's financial loss or passenger harm from these records. A finance or customer-operations dataset and an approved costing method would be required.";
    }
    if (q.includes('what-if') || q.includes('what if') || q.includes('rehears')) {
      return 'Use the Controlled What-If panel to select an airport, set a temporary METAR category and/or maximum team cap, then run rehearsal. The result is explicitly labelled WHAT-IF and does not change the stored Sheet. For an NCI test, record the before/after decision and show the corresponding override values.';
    }
    return 'I can answer questions about today’s airport recommendations, why a particular airport has its priority, historical weekday and time-block patterns, the documented score and allocation rules, and the tool’s limits. I cannot infer passenger impact, exact financial loss, flight-level forecasts, or operational safety instructions from this dataset.';
  }

  async function askQuestion(question) {
    addMessage(question, 'user');
    $('#chatSend').disabled = true;
    try {
      if (isLiveConfigured()) {
        const response = await fetch(`${baseUrl()}/api/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question }) });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || `AI endpoint returned ${response.status}.`);
        addMessage(body.answer || 'The assistant returned an empty answer.', 'assistant');
      } else {
        await new Promise(resolve => setTimeout(resolve, 200));
        addMessage(renderAnswerLocal(question), 'assistant');
      }
    } catch (error) {
      addMessage(`The AI service could not answer this question: ${error.message}\n\nThe deterministic decision output remains available above.`, 'assistant');
    } finally {
      $('#chatSend').disabled = false;
      $('#chatInput').focus();
    }
  }

  function addMessage(text, role) {
    const log = $('#chatLog');
    const empty = log.querySelector('.chat-empty');
    if (empty) empty.remove();
    const message = document.createElement('div');
    message.className = `chat-message ${role}`;
    message.textContent = text;
    log.appendChild(message);
    log.scrollTop = log.scrollHeight;
  }

  async function runRehearsal() {
    const code = $('#rehearsalAirport').value;
    const weather = $('#weatherOverride').value;
    const cap = $('#teamOverride').value;
    if (!weather && cap === '') { toast('Choose at least one rehearsal override.'); return; }
    const overrides = { [code]: {} };
    if (weather) overrides[code].live_weather_override = weather;
    if (cap !== '') overrides[code].max_team_units_override = cap;
    activeRehearsal = overrides;
    if (isLiveConfigured()) {
      await loadDecision({ overrides });
    } else {
      await loadDecision({ overrides });
    }
    goToView('overview');
    toast(`Rehearsal applied to ${code}. Results are what-if only.`);
  }

  async function resetRehearsal() {
    activeRehearsal = null;
    $('#weatherOverride').value = '';
    $('#teamOverride').value = '';
    await loadDecision();
    toast('Browser rehearsal cleared. Any existing Sheet overrides remain active.');
  }

  function goToView(viewName) {
    $$('.view').forEach(section => section.classList.toggle('active', section.id === `view-${viewName}`));
    $$('.nav-link').forEach(link => link.classList.toggle('active', link.dataset.view === viewName));
    const labels = { overview: 'DECISION OVERVIEW', insights: 'BIG-DATA INSIGHTS', policy: 'DECISION POLICY', assistant: 'ASK AEROGUARD' };
    $('#breadcrumbCurrent').textContent = labels[viewName] || 'DECISION OVERVIEW';
    $('#sidebar').classList.remove('open');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function toast(message) {
    const el = $('#toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function initEvents() {
    $$('.nav-link').forEach(link => link.addEventListener('click', () => goToView(link.dataset.view)));
    $$('[data-open-view]').forEach(link => link.addEventListener('click', () => goToView(link.dataset.openView)));
    $('#refreshButton').addEventListener('click', () => loadDecision({ overrides: activeRehearsal }));
    $('#airportFilter').addEventListener('change', renderTable);
    $('#demoScenario').addEventListener('change', () => { if (!isLiveConfigured()) { activeRehearsal = null; loadDecision(); } });
    $('#mobileMenu').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
    $('#closeDialog').addEventListener('click', () => $('#detailDialog').close());
    $('#runRehearsal').addEventListener('click', runRehearsal);
    $('#resetRehearsal').addEventListener('click', resetRehearsal);
    $('#chatForm').addEventListener('submit', event => { event.preventDefault(); const question = $('#chatInput').value.trim(); if (!question) return; $('#chatInput').value = ''; askQuestion(question); });
    $$('[data-question]').forEach(button => button.addEventListener('click', () => askQuestion(button.dataset.question)));
  }

  async function init() {
    initEvents();
    renderInsights();
    if (isLiveConfigured()) {
      try {
        const response = await fetch(`${baseUrl()}/api/health`, { cache: 'no-store' });
        if (response.ok) {
          const health = await response.json();
          if (!health.aiConfigured) $('#aiStatus').querySelector('span:not(.ai-orb)').textContent = 'AI key not configured on secure backend';
        }
      } catch (_) { /* Decision refresh below will report the operational error. */ }
    } else {
      airports = await loadLocalAirports().catch(error => { showError(error.message); return []; });
    }
    await loadDecision();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
