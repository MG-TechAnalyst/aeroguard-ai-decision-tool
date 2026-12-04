import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateDecisions, normalizeMetars } from '../worker/index.js';

const now = new Date('2026-12-04T13:30:00Z');
const rows = [
  { airport_code:'ORD', airport_name:'Chicago O’Hare', icao_code:'KORD', historical_records:'32301', operated_flights:'31892', dep15_count:'9417', historical_delay_rate_15:'0.2952778', historical_cancellation_rate:'0.012662', historical_risk_band:'HIGH', base_team_slots:'1', live_weather_override:'', max_team_units_override:'', notes:'' },
  { airport_code:'DEN', airport_name:'Denver', icao_code:'KDEN', historical_records:'27023', operated_flights:'26973', dep15_count:'6853', historical_delay_rate_15:'0.2540689', historical_cancellation_rate:'0.001850', historical_risk_band:'WATCH', base_team_slots:'1', live_weather_override:'', max_team_units_override:'', notes:'' },
  { airport_code:'DFW', airport_name:'Dallas/Fort Worth', icao_code:'KDFW', historical_records:'26395', operated_flights:'26266', dep15_count:'7253', historical_delay_rate_15:'0.2761364', historical_cancellation_rate:'0.004887', historical_risk_band:'HIGH', base_team_slots:'1', live_weather_override:'', max_team_units_override:'', notes:'' },
  { airport_code:'ATL', airport_name:'Atlanta', icao_code:'KATL', historical_records:'25424', operated_flights:'25306', dep15_count:'5146', historical_delay_rate_15:'0.203351', historical_cancellation_rate:'0.004641', historical_risk_band:'WATCH', base_team_slots:'1', live_weather_override:'', max_team_units_override:'', notes:'' },
  { airport_code:'LAX', airport_name:'Los Angeles', icao_code:'KLAX', historical_records:'15450', operated_flights:'15389', dep15_count:'2989', historical_delay_rate_15:'0.1942296', historical_cancellation_rate:'0.003948', historical_risk_band:'LOW', base_team_slots:'1', live_weather_override:'', max_team_units_override:'', notes:'' },
  { airport_code:'SEA', airport_name:'Seattle', icao_code:'KSEA', historical_records:'14667', operated_flights:'14617', dep15_count:'3134', historical_delay_rate_15:'0.2144079', historical_cancellation_rate:'0.003409', historical_risk_band:'WATCH', base_team_slots:'1', live_weather_override:'', max_team_units_override:'', notes:'' }
];
const metar = (category, age) => ({ category, observed_at: new Date(now.getTime() - age*60000).toISOString() });
const weather = { KORD:metar('LIFR',10), KDEN:metar('VFR',15), KDFW:metar('MVFR',20), KATL:metar('IFR',25), KLAX:metar('VFR',5), KSEA:metar('IFR',70) };

test('allocates exactly three teams using score and documented tie-breaks', () => {
  const out = calculateDecisions(rows, weather, { now, availableTeams:3 });
  const map = Object.fromEntries(out.map(x => [x.airport_code,x]));
  assert.equal(map.ORD.recommended_teams,1);
  assert.equal(map.DFW.recommended_teams,1);
  assert.equal(map.ATL.recommended_teams,1);
  assert.equal(map.LAX.status,'MONITOR');
  assert.equal(out.reduce((s,x)=>s+x.recommended_teams,0),3);
});

test('fails safe for stale METAR', () => {
  const stale = { ...weather, KSEA:metar('IFR',120) };
  const out = calculateDecisions(rows, stale, { now });
  assert.equal(out.find(x=>x.airport_code==='SEA').status,'MANUAL REVIEW — METAR STALE');
  assert.equal(out.find(x=>x.airport_code==='SEA').recommended_teams,0);
});

test('fails safe for missing METAR', () => {
  const incomplete = { ...weather }; delete incomplete.KDEN;
  const out = calculateDecisions(rows, incomplete, { now });
  assert.equal(out.find(x=>x.airport_code==='DEN').status,'MANUAL REVIEW — LIVE DATA UNAVAILABLE');
});

test('applies both rehearsal columns and marks output as what-if', () => {
  const testRows = rows.map(x => ({...x}));
  const lax = testRows.find(x=>x.airport_code==='LAX');
  lax.live_weather_override = 'LIFR';
  lax.max_team_units_override = '0';
  const out = calculateDecisions(testRows, weather, { now });
  const result = out.find(x=>x.airport_code==='LAX');
  assert.equal(result.composite_score,4);
  assert.equal(result.status,'WHAT-IF: RESOURCE BLOCKED');
  assert.equal(result.recommended_teams,0);
  assert.equal(result.decision_mode,'REHEARSAL ONLY');
});

test('honours [HOLD] notes', () => {
  const testRows = rows.map(x=>({...x}));
  testRows[0].notes='[HOLD] Await operations manager review';
  const out = calculateDecisions(testRows, weather, { now });
  assert.equal(out[0].status,'MANUAL REVIEW — HOLD');
});

test('honours [NO_DEPLOY] notes', () => {
  const testRows = rows.map(x=>({...x}));
  testRows[0].notes='[NO_DEPLOY] airport constraint';
  const out = calculateDecisions(testRows, weather, { now });
  assert.equal(out[0].status,'DO NOT DEPLOY');
});

test('breaks equal-score tie by cancellation rate then delay rate then airport code', () => {
  const testRows = rows.slice(0,3).map(x=>({...x, historical_risk_band:'HIGH'}));
  const tieWeather = { KORD:metar('VFR',1), KDEN:metar('VFR',1), KDFW:metar('VFR',1) };
  const out = calculateDecisions(testRows, tieWeather, { now, availableTeams:1 });
  assert.equal(out.find(x=>x.recommended_teams===1).airport_code,'ORD');
});

test('normalizes AWC METAR response without silently defaulting unknown category', () => {
  const data = normalizeMetars([
    { icaoId:'KORD', fltCat:'LIFR', obsTime: Math.floor(now.getTime()/1000), rawOb:'METAR KORD' },
    { icaoId:'KDEN', fltCat:'UNKNOWN', obsTime: Math.floor(now.getTime()/1000) }
  ]);
  assert.equal(data.KORD.category,'LIFR');
  assert.equal(data.KDEN.category,null);
  assert.ok(data.KORD.observed_at);
});
