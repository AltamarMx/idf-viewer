/**
 * Sun of the 3D view (C10): EnergyPlus' solar position formulas, checked against the NREL
 * SPA test case and, when the reference exists, against the solar altitude and azimuth
 * EnergyPlus reports at every timestep (tests/oracles/Tower.annual.json).
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openFile } from '../src/core/session';
import {
  dailySun,
  declination,
  periodSun,
  sunPosition,
  sunriseSunset,
} from '../src/core/solar/sun';
import { dayArc, dayNumber, sunPathBase } from '../src/features/viewer3d/sunPath';
import { diskSchemaLoader, fileBuffer, ROOT } from './helpers';

const loader = diskSchemaLoader();
const open = (path: string) => openFile({ name: path, buffer: fileBuffer(path) }, loader);

/** The site of the SPA test case (Reda and Andreas, NREL/TP-560-34302, 2008, table A4.1). */
const GOLDEN = { latitude: 39.742476, longitude: -105.1786, timeZone: -7 };

describe('solar position', () => {
  it('is within a few tenths of a degree of the NREL SPA test case', () => {
    // 17 October 2003, 12:30:30 local standard time. SPA: zenith 50.11162° (topocentric, with
    // 0.016° of refraction, which EnergyPlus does not apply), azimuth 194.34024°.
    const sun = sunPosition(GOLDEN, dailySun(290), 12 + 30.5 / 60);
    const zenith = 90 - sun.altitude;
    expect(Math.abs(zenith - (50.11162 + 0.016))).toBeLessThan(0.4);
    expect(Math.abs(sun.azimuth - 194.34024)).toBeLessThan(0.05);
    // EnergyPlus' Fourier series puts the sun 0.33° higher here (its declination is a day off).
    expect(zenith).toBeCloseTo(49.797, 2);
  });

  it('measures azimuth clockwise from north and points the direction at the sun', () => {
    const day = dailySun(dayNumber(3, 21, false));
    const morning = sunPosition(GOLDEN, day, 9);
    const noon = sunPosition(GOLDEN, day, 12);
    const afternoon = sunPosition(GOLDEN, day, 15);
    expect(morning.azimuth).toBeGreaterThan(90);
    expect(morning.azimuth).toBeLessThan(180);
    expect(noon.azimuth).toBeCloseTo(180, -1);
    expect(afternoon.azimuth).toBeGreaterThan(180);
    // Equinox at noon: altitude about 90° − latitude.
    expect(noon.altitude).toBeGreaterThan(49);
    expect(noon.altitude).toBeLessThan(51.5);
    for (const p of [morning, noon, afternoon]) {
      const [x, y, z] = p.direction;
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 9);
      expect(Math.asin(z) * (180 / Math.PI)).toBeCloseTo(p.altitude, 9);
      const azimuth = (Math.atan2(x, y) * (180 / Math.PI) + 360) % 360;
      expect(azimuth).toBeCloseTo(p.azimuth, 9);
    }
    // Morning sun in the east (x > 0), afternoon in the west.
    expect(morning.direction[0]).toBeGreaterThan(0);
    expect(afternoon.direction[0]).toBeLessThan(0);
  });

  it('finds sunrise and sunset, and days when the sun does not set or rise', () => {
    const day = dailySun(dayNumber(3, 21, false));
    const times = sunriseSunset(GOLDEN, day);
    if ('allDay' in times) throw new Error('expected sunrise and sunset');
    expect(times.sunrise).toBeGreaterThan(5.8);
    expect(times.sunrise).toBeLessThan(6.3);
    expect(times.sunset).toBeGreaterThan(17.9);
    expect(times.sunset).toBeLessThan(18.4);
    expect(Math.abs(sunPosition(GOLDEN, day, times.sunrise).altitude)).toBeLessThan(1e-6);
    const svalbard = { latitude: 78.2, longitude: 15.6, timeZone: 1 };
    expect(sunriseSunset(svalbard, dailySun(dayNumber(6, 21, false)))).toEqual({ allDay: 'up' });
    expect(sunriseSunset(svalbard, dailySun(dayNumber(12, 21, false)))).toEqual({
      allDay: 'down',
    });
  });

  it('averages the sun over each period of the shadow calculation, like EnergyPlus', () => {
    // Run period from January 1, every 20 days: March 21 (day 80) is in March 2–21.
    const period = periodSun(80, 1, 365, 20, 365);
    expect(period).toMatchObject({ first: 61, last: 80 });
    const diff = declination(period?.sun ?? dailySun(1)) - declination(dailySun(80));
    expect(diff).toBeCloseTo(-3.73, 1);
    // The last period is cut at the end of the run period.
    expect(periodSun(363, 1, 365, 20, 365)).toMatchObject({ first: 361, last: 365 });
    // A run period across the new year: October 27 for 100 days.
    expect(periodSun(10, 300, 100, 20, 365)).toMatchObject({ first: 360, last: 14 });
    expect(periodSun(150, 300, 100, 20, 365)).toBeNull();
  });
});

describe('sun path diagram', () => {
  it('draws each day from horizon to horizon and every hour the sun is up', () => {
    const arc = dayArc(GOLDEN, dayNumber(6, 21, false));
    expect(arc[0]?.[2]).toBeCloseTo(0, 6);
    expect(arc.at(-1)?.[2]).toBeCloseTo(0, 6);
    const base = sunPathBase(GOLDEN, false);
    expect(base.months).toHaveLength(12);
    // About 5:00 to 19:00 standard time in June: the hours 5 to 19 have a line.
    expect(base.hourLabels.map((h) => h.text)).toEqual(
      Array.from({ length: 15 }, (_, i) => String(5 + i)),
    );
    expect(dayNumber(3, 1, true)).toBe(61);
    expect(dayNumber(3, 1, false)).toBe(60);
  });
});

describe('what the sun needs from the file', () => {
  it('reads the location, the shadow settings and the run period', async () => {
    const sun = (await open('tests/fixtures/sun/Tower.idf')).sunView();
    expect(sun.location).toMatchObject({ ...GOLDEN, name: 'Golden CO', keep: true });
    expect(sun.solarDistribution).toBe('FullExterior');
    expect(sun.shadowCalculation).toMatchObject({
      method: 'PolygonClipping',
      updateMethod: 'Periodic',
      frequency: 20,
    });
    expect(sun.runPeriod).toEqual({ begin: 1, length: 365 });
  });

  it('uses the IDD defaults and the names of 8.x', async () => {
    const example = (await open('examples/1ZoneUncontrolled.idf')).sunView();
    expect(example.solarDistribution).toBe('MinimalShadowing');
    expect(example.shadowCalculation).toMatchObject({ updateMethod: 'Periodic', frequency: 20 });
    expect(example.location?.keep).toBe(false);
    const old = (await open('tests/fixtures/1ZoneUncontrolled-8.2.idf')).sunView();
    expect(old.location?.latitude).toBeCloseTo(39.74, 2);
    expect(old.location?.keep).toBeUndefined();
  });
});

const ORACLE = resolve(ROOT, 'tests/oracles/Tower.annual.json');

interface Series {
  profiles: number[][];
  days: number[];
}

describe.skipIf(!existsSync(ORACLE))('solar position against EnergyPlus', () => {
  it('matches the solar altitude and azimuth at every timestep of the year', () => {
    const oracle = JSON.parse(readFileSync(ORACLE, 'utf8'));
    const site = oracle.timestep.site as Record<string, Series>;
    const perHour = oracle.timestep.timestepsPerHour as number;
    const altitude = site['Site Solar Altitude Angle'] as Series;
    const azimuth = site['Site Solar Azimuth Angle'] as Series;
    const problems: string[] = [];
    altitude.days.forEach((profile, d) => {
      const day = dailySun(d + 1);
      altitude.profiles[profile]?.forEach((expected, k) => {
        // EnergyPlus reports the sun at the end of each timestep.
        const sun = sunPosition(GOLDEN, day, (k + 1) / perHour);
        const az = azimuth.profiles[azimuth.days[d] as number]?.[k] as number;
        const dAz = Math.abs(((sun.azimuth - az + 540) % 360) - 180);
        if (Math.abs(sun.altitude - expected) > 0.01 || (expected > 0 && dAz > 0.01)) {
          problems.push(
            `${oracle.calendar.dates[d]} step ${k}: ${sun.altitude.toFixed(3)}/${sun.azimuth.toFixed(3)} vs ${expected}/${az}`,
          );
        }
      });
    });
    expect(problems.slice(0, 10)).toEqual([]);
  });
});
