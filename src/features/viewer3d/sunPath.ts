/**
 * Sun path diagram (C10): the arc of the sun on the 21st of each month and, for each hour of
 * standard time, the figure-eight the sun traces over the year at that hour (analemma). Points
 * are unit vectors toward the sun (x east, y north, z up); the scene scales and places them.
 */
import {
  dailySun,
  type SiteForSun,
  type SunPosition,
  sunPosition,
  sunriseSunset,
} from '../../core/solar/sun';
import type { Vec3 } from './explode';

/** What depends only on the site. */
export interface SunPathBase {
  /** The 21st of each month, from sunrise to sunset. */
  months: Vec3[][];
  /** One line per hour: the sun at that hour on every few days of the year, while it is up. */
  hours: Vec3[][];
  /** Where to write each hour: on the equinox arc, else the summer solstice arc. */
  hourLabels: { at: Vec3; text: string }[];
}

export interface SunPathDrawing {
  base: SunPathBase;
  /** The arc of the chosen day. */
  day: Vec3[];
  /** The sun at the chosen time, when it is up. */
  sun: Vec3 | null;
}

const MONTH_STARTS = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
/** Sine of 3°: hour labels go at least this high. */
const LABEL_MIN_SINE = Math.sin((3 * Math.PI) / 180);

/** Day of the year (1 = January 1) of a month and day; leap years count February 29. */
export function dayNumber(month: number, day: number, leap: boolean): number {
  return (MONTH_STARTS[month - 1] as number) + day + (leap && month > 2 ? 1 : 0);
}

/** The sun's arc on a day, from sunrise to sunset, every `step` hours. */
export function dayArc(site: SiteForSun, dayOfYear: number, step = 1 / 12): Vec3[] {
  const day = dailySun(dayOfYear);
  const times = sunriseSunset(site, day);
  if ('allDay' in times) {
    if (times.allDay === 'down') return [];
    const points: Vec3[] = [];
    for (let t = 0; t <= 24 + 1e-9; t += step) points.push(sunPosition(site, day, t).direction);
    return points;
  }
  const points: Vec3[] = [];
  points.push(sunPosition(site, day, times.sunrise).direction);
  for (let t = Math.ceil(times.sunrise / step) * step; t < times.sunset; t += step) {
    points.push(sunPosition(site, day, t).direction);
  }
  points.push(sunPosition(site, day, times.sunset).direction);
  return points;
}

/** The month arcs and hour lines of a site. */
export function sunPathBase(site: SiteForSun, leap: boolean): SunPathBase {
  const months: Vec3[][] = [];
  for (let m = 1; m <= 12; m++) {
    const arc = dayArc(site, dayNumber(m, 21, leap));
    if (arc.length > 1) months.push(arc);
  }

  const days = leap ? 366 : 365;
  const equinox = dailySun(dayNumber(3, 21, leap));
  const summer = dailySun(dayNumber(site.latitude >= 0 ? 6 : 12, 21, leap));
  const hours: Vec3[][] = [];
  const hourLabels: { at: Vec3; text: string }[] = [];
  for (let h = 0; h < 24; h++) {
    // Every 4 days, back to the first one to close the figure-eight; split where the sun sets.
    let line: Vec3[] = [];
    const lines: Vec3[][] = [];
    for (let d = 1; d <= days + 4; d += 4) {
      const p = sunPosition(site, dailySun(((d - 1) % days) + 1), h);
      if (p.up) line.push(p.direction);
      else if (line.length > 0) {
        lines.push(line);
        line = [];
      }
    }
    if (line.length > 0) lines.push(line);
    const drawn = lines.filter((l) => l.length > 1);
    if (drawn.length === 0) continue;
    hours.push(...drawn);
    // Written on the equinox arc, where the hours are evenly 15° apart; hours of summer only
    // on the summer solstice arc; otherwise at the highest point of the line.
    const atEquinox = sunPosition(site, equinox, h);
    const atSummer = sunPosition(site, summer, h);
    const label =
      atEquinox.direction[2] >= LABEL_MIN_SINE
        ? atEquinox.direction
        : atSummer.direction[2] >= LABEL_MIN_SINE
          ? atSummer.direction
          : drawn.flat().reduce((best, p) => (p[2] > best[2] ? p : best));
    hourLabels.push({ at: label, text: String(h) });
  }

  return { months, hours, hourLabels };
}

/** The diagram for the chosen day of the year and the sun at the chosen time. */
export function sunPathDrawing(
  base: SunPathBase,
  site: SiteForSun,
  dayOfYear: number,
  sun: SunPosition,
): SunPathDrawing {
  return { base, day: dayArc(site, dayOfYear), sun: sun.up ? sun.direction : null };
}
