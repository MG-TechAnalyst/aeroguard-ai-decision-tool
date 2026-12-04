/*
 * AeroGuard public configuration.
 * No AI key, password, token or other secret belongs in this file.
 * Leave API_BASE_URL empty for Demo Mode.
 * DEMO_AIRPORTS is a read-only embedded copy so index.html can also open
 * directly as a local file when browser fetch restrictions block the CSV.
 */
window.AEROGUARD_CONFIG = Object.freeze({
API_BASE_URL: "https://aeroguard-decision-api.mguptamanan.workers.dev",  APP_VERSION: "1.0.0",
  DEMO_DEFAULT_SCENARIO: "baseline",
  DEMO_AIRPORTS: [
  {
    "airport_code": "ORD",
    "airport_name": "Chicago O'Hare International",
    "icao_code": "KORD",
    "historical_records": "32301",
    "operated_flights": "31892",
    "dep15_count": "9417",
    "historical_delay_rate_15": "0.29527781261758435",
    "cancellations": "409",
    "historical_cancellation_rate": "0.01266214668276524",
    "historical_risk_band": "HIGH",
    "base_team_slots": "1",
    "live_weather_override": "",
    "max_team_units_override": "",
    "notes": ""
  },
  {
    "airport_code": "DEN",
    "airport_name": "Denver International",
    "icao_code": "KDEN",
    "historical_records": "27023",
    "operated_flights": "26973",
    "dep15_count": "6853",
    "historical_delay_rate_15": "0.2540688836985133",
    "cancellations": "50",
    "historical_cancellation_rate": "0.0018502756910779706",
    "historical_risk_band": "WATCH",
    "base_team_slots": "1",
    "live_weather_override": "",
    "max_team_units_override": "",
    "notes": ""
  },
  {
    "airport_code": "DFW",
    "airport_name": "Dallas/Fort Worth International",
    "icao_code": "KDFW",
    "historical_records": "26395",
    "operated_flights": "26266",
    "dep15_count": "7253",
    "historical_delay_rate_15": "0.27613645016370975",
    "cancellations": "129",
    "historical_cancellation_rate": "0.004887289259329419",
    "historical_risk_band": "HIGH",
    "base_team_slots": "1",
    "live_weather_override": "",
    "max_team_units_override": "",
    "notes": ""
  },
  {
    "airport_code": "ATL",
    "airport_name": "Hartsfield-Jackson Atlanta International",
    "icao_code": "KATL",
    "historical_records": "25424",
    "operated_flights": "25306",
    "dep15_count": "5146",
    "historical_delay_rate_15": "0.203350983956374",
    "cancellations": "118",
    "historical_cancellation_rate": "0.004641283826305853",
    "historical_risk_band": "WATCH",
    "base_team_slots": "1",
    "live_weather_override": "",
    "max_team_units_override": "",
    "notes": ""
  },
  {
    "airport_code": "LAX",
    "airport_name": "Los Angeles International",
    "icao_code": "KLAX",
    "historical_records": "15450",
    "operated_flights": "15389",
    "dep15_count": "2989",
    "historical_delay_rate_15": "0.19422964455130287",
    "cancellations": "61",
    "historical_cancellation_rate": "0.003948220064724919",
    "historical_risk_band": "LOW",
    "base_team_slots": "1",
    "live_weather_override": "",
    "max_team_units_override": "",
    "notes": ""
  },
  {
    "airport_code": "SEA",
    "airport_name": "Seattle-Tacoma International",
    "icao_code": "KSEA",
    "historical_records": "14667",
    "operated_flights": "14617",
    "dep15_count": "3134",
    "historical_delay_rate_15": "0.2144078812341794",
    "cancellations": "50",
    "historical_cancellation_rate": "0.0034090134315129202",
    "historical_risk_band": "WATCH",
    "base_team_slots": "1",
    "live_weather_override": "",
    "max_team_units_override": "",
    "notes": ""
  }
]
});
