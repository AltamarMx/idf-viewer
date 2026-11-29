/**
 * Position of the sun (C10), with the same formulas as EnergyPlus 26.2:
 * - declination and equation of time: SUN3 (WeatherManager.cc,
 *   CalculateDailySolarCoefficients), Fourier series fitted at USACERL from Threlkeld (1970);
 * - hour angle, altitude and azimuth: DetermineSunUpDown (WeatherManager.cc).
 *
 * Time is local standard time in hours (daylight saving time does not move the sun).
 * Directions are in EnergyPlus world coordinates: x east, y true north, z up.
 */

/** Sine of the declination, Fourier coefficients of SUN3. */
const SINE_DECLINATION = [
  0.005618, 0.0657911, -0.392779, 0.0006444, -0.00618495, -0.00010101, -0.00007951, -0.00011691,
  0.00002096,
];
/** Equation of time in hours, Fourier coefficients of SUN3. */
const EQUATION_OF_TIME = [
  0.00021971, -0.122649, 0.00762856, -0.156308, -0.0530028, -0.00388702, -0.00123978, -0.00270502,
  -0.00167992,
];

/** EnergyPlus' `SunIsUpValue`: the sun is up when the cosine of its zenith is at least this. */
const SUN_IS_UP = 0.00001;

const RAD = Math.PI / 180;

export interface SiteForSun {
  /** Degrees, north positive. */
  latitude: number;
  /** Degrees, east positive. */
  longitude: number;
  /** Hours from UTC, east positive. */
  timeZone: number;
}

export interface DailySun {
  sinDeclination: number;
  cosDeclination: number;
  /** Equation of time, hours. */
  equationOfTime: number;
}

export interface SunPosition {
  /** Degrees above the horizon (negative below). */
  altitude: number;
  /** Degrees clockwise from true north. */
  azimuth: number;
  /** Hour angle in degrees, positive in the morning (EnergyPlus' convention). */
  hourAngle: number;
  up: boolean;
  /** Unit vector toward the sun: x east, y north, z up. */
  direction: [number, number, number];
}

function fourier(c: number[], dayOfYear: number): number {
  const x = ((Math.PI * 2) / 366) * dayOfYear;
  const s = Math.sin(x);
  const k = Math.cos(x);
  const s2 = 2 * s * k;
  const c2 = k * k - s * s;
  return (
    (c[0] as number) +
    (c[1] as number) * s +
    (c[2] as number) * k +
    (c[3] as number) * s2 +
    (c[4] as number) * c2 +
    (c[5] as number) * (s * c2 + k * s2) +
    (c[6] as number) * (k * c2 - s * s2) +
    (c[7] as number) * (2 * s2 * c2) +
    (c[8] as number) * (c2 * c2 - s2 * s2)
  );
}

/** Declination and equation of time of a day (1 = January 1; February 29 counts in leap years). */
export function dailySun(dayOfYear: number): DailySun {
  const sinDeclination = fourier(SINE_DECLINATION, dayOfYear);
  return {
    sinDeclination,
    cosDeclination: Math.sqrt(1 - sinDeclination * sinDeclination),
    equationOfTime: fourier(EQUATION_OF_TIME, dayOfYear),
  };
}

/** Declination in degrees. */
export function declination(day: DailySun): number {
  return Math.asin(day.sinDeclination) / RAD;
}

/** The sun at `hours` of local standard time (0–24) on a day. */
export function sunPosition(site: SiteForSun, day: DailySun, hours: number): SunPosition {
  const hourAngle =
    15 * (12 - (hours + day.equationOfTime)) + (site.timeZone * 15 - site.longitude);
  const h = hourAngle * RAD;
  const sinLat = Math.sin(site.latitude * RAD);
  const cosLat = Math.cos(site.latitude * RAD);
  const up = day.sinDeclination * sinLat + day.cosDeclination * cosLat * Math.cos(h);
  const north = day.sinDeclination * cosLat - day.cosDeclination * sinLat * Math.cos(h);
  const east = day.cosDeclination * Math.sin(h);
  const altitude = Math.asin(Math.max(-1, Math.min(1, up))) / RAD;
  let azimuth = Math.atan2(east, north) / RAD;
  if (azimuth < 0) azimuth += 360;
  return {
    altitude,
    azimuth,
    hourAngle,
    up: up >= SUN_IS_UP,
    direction: [east, north, up],
  };
}

/**
 * Sunrise and sunset in hours of local standard time, when the center of the sun crosses the
 * horizon (no refraction, like EnergyPlus). Null when the sun stays up or down all day.
 */
export function sunriseSunset(
  site: SiteForSun,
  day: DailySun,
): { sunrise: number; sunset: number } | { allDay: 'up' | 'down' } {
  // Solar noon is where the hour angle is zero.
  const noon = 12 - day.equationOfTime + (site.timeZone * 15 - site.longitude) / 15;
  const altitudeAt = (t: number) => sunPosition(site, day, t).altitude;
  if (altitudeAt(noon) <= 0) return { allDay: 'down' };
  if (altitudeAt(noon - 12) > 0) return { allDay: 'up' };
  const cross = (from: number, to: number) => {
    // `from` is below the horizon and `to` above it, or the other way around.
    let a = from;
    let b = to;
    const rising = altitudeAt(a) < altitudeAt(b);
    for (let i = 0; i < 50; i++) {
      const mid = (a + b) / 2;
      if (altitudeAt(mid) > 0 === rising) b = mid;
      else a = mid;
    }
    return (a + b) / 2;
  };
  return { sunrise: cross(noon - 12, noon), sunset: cross(noon, noon + 12) };
}

/**
 * The sun EnergyPlus uses for shadows with `ShadowCalculation` "Periodic" (the default): the
 * average declination and equation of time of the days of each period, used for all of them
 * (SolarShading.cc, InitSolarCalculations). Periods start on the first day of the run period
 * (`begin`, a day of the year) and last `frequency` days, the last one cut at the end of the run
 * period (`length` days). Returns the first and last day of the year of the period of `dayOfYear`
 * and the period's sun, or null when the day is outside the run period.
 */
export function periodSun(
  dayOfYear: number,
  begin: number,
  length: number,
  frequency: number,
  daysInYear: number,
): { first: number; last: number; sun: DailySun } | null {
  const along = (((dayOfYear - begin) % daysInYear) + daysInYear) % daysInYear;
  if (along >= length) return null;
  const startAlong = Math.floor(along / frequency) * frequency;
  const count = Math.min(frequency, length - startAlong);
  const wrap = (d: number) => ((d - 1) % daysInYear) + 1;
  const first = wrap(begin + startAlong);
  let sumSin = 0;
  let sumEot = 0;
  // From the day of the year of the period's first day, counting on without wrapping (the
  // series repeats every 366 days anyway).
  for (let k = 0; k < count; k++) {
    const day = dailySun(first + k);
    sumSin += day.sinDeclination;
    sumEot += day.equationOfTime;
  }
  const sinDeclination = sumSin / count;
  return {
    first,
    last: wrap(first + count - 1),
    sun: {
      sinDeclination,
      cosDeclination: Math.sqrt(1 - sinDeclination * sinDeclination),
      equationOfTime: sumEot / count,
    },
  };
}
