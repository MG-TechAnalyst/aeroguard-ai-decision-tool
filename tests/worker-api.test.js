import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';

const sampleRows = [
  ['ORD','Chicago O’Hare International','KORD',32301,31892,9417,0.2952778126,0.0126621467,'HIGH',1,'','',''],
  ['DEN','Denver International','KDEN',27023,26973,6853,0.2540688837,0.0018502757,'WATCH',1,'','',''],
  ['DFW','Dallas/Fort Worth International','KDFW',26395,26266,7253,0.2761364502,0.0048872893,'HIGH',1,'','',''],
  ['ATL','Hartsfield-Jackson Atlanta International','KATL',25424,25306,5146,0.2033509839,0.0046412838,'WATCH',1,'','',''],
  ['LAX','Los Angeles International','KLAX',15450,15389,2989,0.1942296446,0.0039482201,'LOW',1,'','',''],
  ['SEA','Seattle-Tacoma International','KSEA',14667,14617,3134,0.2144078812,0.0034090134,'WATCH',1,'','','']
];
const headers = ['airport_code','airport_name','icao_code','historical_records','operated_flights','dep15_count','historical_delay_rate_15','historical_cancellation_rate','historical_risk_band','base_team_slots','live_weather_override','max_team_units_override','notes'];
const csv = [headers.join(','), ...sampleRows.map(row => row.map(value => String(value).includes(',') ? `"${String(value).replaceAll('"','""')}"` : String(value)).join(','))].join('\n');

test('health endpoint does not expose secrets', async () => {
  const response = await worker.fetch(new Request('https://api.example/api/health'), { OPENAI_API_KEY: 'secret-for-test', SHEET_CSV_URL: 'https://sheet.example/file.csv' });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.aiConfigured, true);
  assert.equal(body.sheetConfigured, true);
  assert.equal(JSON.stringify(body).includes('secret-for-test'), false);
});

test('live decision endpoint reads Sheet and METAR and returns auditable decisions', async () => {
  const originalFetch = globalThis.fetch;
  const nowSeconds = Math.floor(Date.now()/1000);
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.startsWith('https://sheet.example/')) return new Response(csv, { status: 200, headers: { 'Content-Type':'text/csv' } });
    if (url.startsWith('https://aviationweather.gov/')) {
      const weather = [
        ['KORD','LIFR'],['KDEN','VFR'],['KDFW','MVFR'],['KATL','IFR'],['KLAX','VFR'],['KSEA','IFR']
      ].map(([icaoId,fltCat])=>({icaoId,fltCat,obsTime:nowSeconds,rawOb:`TEST ${icaoId} ${fltCat}`}));
      return new Response(JSON.stringify(weather), { status: 200, headers: { 'Content-Type':'application/json' } });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  try {
    const response = await worker.fetch(new Request('https://api.example/api/decision'), { SHEET_CSV_URL: 'https://sheet.example/airport_inputs.csv', RESPONSE_TEAM_CAP: '3', ALLOWED_ORIGIN: '*' });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.live, true);
    assert.equal(body.decisions.length, 6);
    assert.equal(body.decisions.reduce((sum,row)=>sum+row.recommended_teams,0),3);
    assert.equal(body.decisions.find(row=>row.airport_code==='ORD').status,'DEPLOY TEAM');
    assert.equal(body.decisions[0].weather_source,'AVIATION WEATHER CENTER METAR');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('AI ask rejects without a secure API key after refreshing context', async () => {
  const originalFetch = globalThis.fetch;
  const nowSeconds = Math.floor(Date.now()/1000);
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.startsWith('https://sheet.example/')) return new Response(csv, { status: 200, headers: { 'Content-Type':'text/csv' } });
    if (url.startsWith('https://aviationweather.gov/')) {
      const weather = ['KORD','KDEN','KDFW','KATL','KLAX','KSEA'].map(icaoId=>({icaoId,fltCat:'VFR',obsTime:nowSeconds}));
      return new Response(JSON.stringify(weather), { status: 200, headers: { 'Content-Type':'application/json' } });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  try {
    const request = new Request('https://api.example/api/ask', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({question:'Why is ORD at this priority?'}) });
    const response = await worker.fetch(request, { SHEET_CSV_URL:'https://sheet.example/airport_inputs.csv' });
    const body = await response.json();
    assert.equal(response.status,503);
    assert.match(body.error,/OPENAI_API_KEY/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('AI ask refreshes evidence and returns Responses API explanation without exposing the key', async () => {
  const originalFetch = globalThis.fetch;
  const nowSeconds = Math.floor(Date.now()/1000);
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith('https://sheet.example/')) return new Response(csv, { status: 200, headers: { 'Content-Type':'text/csv' } });
    if (url.startsWith('https://aviationweather.gov/')) {
      const weather = ['KORD','KDEN','KDFW','KATL','KLAX','KSEA'].map(icaoId=>({icaoId,fltCat:'VFR',obsTime:nowSeconds}));
      return new Response(JSON.stringify(weather), { status: 200, headers: { 'Content-Type':'application/json' } });
    }
    if (url === 'https://api.openai.com/v1/responses') {
      const requestBody = JSON.parse(init.body);
      assert.equal(requestBody.model,'gpt-4.1-mini');
      assert.match(requestBody.input,/Why is ORD/);
      assert.match(requestBody.input,/570266/);
      assert.equal(requestBody.store,false);
      return new Response(JSON.stringify({ output:[{ type:'message', content:[{ type:'output_text', text:'ORD is explained from its historical band and current test METAR.' }] }] }), { status:200, headers:{'Content-Type':'application/json'} });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  try {
    const request = new Request('https://api.example/api/ask', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({question:'Why is ORD at this priority?'}) });
    const response = await worker.fetch(request, { SHEET_CSV_URL:'https://sheet.example/airport_inputs.csv', OPENAI_API_KEY:'test-secret-key', OPENAI_MODEL:'gpt-4.1-mini' });
    const body = await response.json();
    assert.equal(response.status,200);
    assert.match(body.answer,/ORD is explained/);
    assert.equal(body.evidenceMode,'LIVE');
    assert.equal(JSON.stringify(body).includes('test-secret-key'),false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
