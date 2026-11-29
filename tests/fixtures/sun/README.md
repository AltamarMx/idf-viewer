# Sun fixtures

- `Tower.idf`: a 4 × 4 × 12 m zone in Golden, Colorado (39.742476°, −105.1786°, UTC−7, the
  site of the NREL SPA test case), with a daylight saving period, ShadowCalculation every 20
  days and "Keep Site Location Information" = Yes, so that the annual run with any weather
  file keeps this location. `tools/make_oracles.py --annual` stores EnergyPlus' solar altitude
  and azimuth at every timestep (`tests/oracles/Tower.annual.json`), which
  `tests/sun.test.ts` compares with the viewer's sun. The browser test "sun and shadows"
  checks that the tower's shadow falls 12 / tan(altitude) m away from it, opposite to the sun.
