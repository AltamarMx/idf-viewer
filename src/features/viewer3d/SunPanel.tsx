/**
 * Sun and shadows of the 3D view (C10): the sun of a date and time at the file's location,
 * placed with EnergyPlus' own formulas, its shadows on the model and on the ground (shadow
 * mapping, as in SketchUp) and the sun path diagram.
 */
import { type RefObject, useEffect, useMemo, useState } from 'react';
import type { CalendarView, GeometryView } from '../../core/session';
import type { SunView } from '../../core/solar/settings';
import {
  type DailySun,
  dailySun,
  declination,
  periodSun,
  type SunPosition,
  sunPosition,
  sunriseSunset,
} from '../../core/solar/sun';
import { idf } from '../../worker/client';
import { dayLabel } from '../charts/time';
import type { SceneView } from './scene';
import { sunPathBase, sunPathDrawing } from './sunPath';

export interface SunSettings {
  shadows: boolean;
  ground: boolean;
  path: boolean;
  /** Index of the day in the calendar (0 = January 1). */
  day: number;
  /** Minutes of local standard time. */
  minutes: number;
}

interface SunData {
  site: SunView;
  calendar: CalendarView;
}

const STEP_MINUTES = 10;
const QUICK_DATES: [number, number][] = [
  [3, 21],
  [6, 21],
  [9, 21],
  [12, 21],
];

/** Today's month and day in the file's calendar (February 29 becomes 28 in other years). */
function todayIndex(dates: [number, number][]): number {
  const now = new Date();
  const m = now.getMonth() + 1;
  const d = Math.min(now.getDate(), m === 2 && dates.length < 366 ? 28 : 31);
  return Math.max(
    0,
    dates.findIndex(([dm, dd]) => dm === m && dd === d),
  );
}

/** "13:05" for minutes of the day (24:00 at the end). */
export function clock(minutes: number): string {
  const m = Math.round(minutes);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

function degrees(value: number): string {
  return `${value.toFixed(1)}°`;
}

/** Altitude of the sun at solar noon, in degrees. */
function noonAltitude(latitude: number, day: DailySun): number {
  return 90 - Math.abs(latitude - declination(day));
}

/** State of the sun, its data from the worker and what it draws in the scene. */
export function useSun(view: RefObject<SceneView | null>, geometry: GeometryView) {
  const [settings, setSettings] = useState<SunSettings>({
    shadows: false,
    ground: true,
    path: false,
    day: 0,
    minutes: 12 * 60,
  });
  const [data, setData] = useState<SunData | null>(null);
  const [playing, setPlaying] = useState(false);
  const active = settings.shadows || settings.path;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new file has its own location
  useEffect(() => {
    setData(null);
    setPlaying(false);
  }, [geometry]);
  useEffect(() => {
    if (!active || data) return;
    let live = true;
    Promise.all([idf.sunView(), idf.calendar()]).then(([site, calendar]) => {
      if (!live) return;
      setData({ site, calendar });
      setSettings((s) => ({ ...s, day: todayIndex(calendar.dates) }));
    });
    return () => {
      live = false;
    };
  }, [active, data]);

  const location = data?.site.location;
  const dayOfYear = settings.day + 1;
  const daily = useMemo(() => dailySun(dayOfYear), [dayOfYear]);
  const position = useMemo(
    () => (location ? sunPosition(location, daily, settings.minutes / 60) : null),
    [location, daily, settings.minutes],
  );
  const times = useMemo(
    () => (location ? sunriseSunset(location, daily) : null),
    [location, daily],
  );
  const base = useMemo(
    () => (location && data ? sunPathBase(location, data.calendar.leap) : null),
    [location, data],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-apply after the scene is rebuilt for new geometry
  useEffect(() => {
    view.current?.setSun(
      settings.shadows && position
        ? { direction: position.up ? position.direction : null, ground: settings.ground }
        : null,
    );
  }, [settings.shadows, settings.ground, position, geometry]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-apply after the scene is rebuilt for new geometry
  useEffect(() => {
    view.current?.setSunPath(
      settings.path && base && location && position
        ? sunPathDrawing(base, location, dayOfYear, position)
        : null,
    );
  }, [settings.path, base, location, position, dayOfYear, geometry]);

  // Play the day: from sunrise to sunset, over and over.
  useEffect(() => {
    if (!playing || !times) return;
    const [from, to] =
      'allDay' in times
        ? times.allDay === 'up'
          ? [0, 24 * 60]
          : [0, 0]
        : [times.sunrise * 60, times.sunset * 60];
    if (to <= from) {
      setPlaying(false);
      return;
    }
    const timer = setInterval(() => {
      setSettings((s) => {
        const next = s.minutes + STEP_MINUTES;
        return {
          ...s,
          minutes: next > to || next < from ? Math.ceil(from / STEP_MINUTES) * STEP_MINUTES : next,
        };
      });
    }, 100);
    return () => clearInterval(timer);
  }, [playing, times]);

  return { settings, setSettings, data, position, daily, times, active, playing, setPlaying };
}

type SunState = ReturnType<typeof useSun>;

export function SunPanel({ sun, onSelect }: { sun: SunState; onSelect: (id: number) => void }) {
  const { settings, setSettings, data, position, daily, times, playing, setPlaying } = sun;
  const set = (patch: Partial<SunSettings>) => setSettings((s) => ({ ...s, ...patch }));
  const location = data?.site.location;
  const calendar = data?.calendar;
  const dst = calendar?.dst[settings.day] ?? false;

  return (
    <div className="layers-panel sun-panel">
      <div className="layers-row">
        <label>
          <input
            type="checkbox"
            checked={settings.shadows}
            onChange={(e) => set({ shadows: e.target.checked })}
          />{' '}
          Shadows
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings.ground}
            disabled={!settings.shadows}
            onChange={(e) => set({ ground: e.target.checked })}
          />{' '}
          Ground
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings.path}
            onChange={(e) => set({ path: e.target.checked })}
          />{' '}
          Sun path
        </label>
      </div>

      {sun.active && !data && <span className="count">Reading the location…</span>}
      {data && !location && (
        <p className="notice warn sun-note">
          This file has no Site:Location, so the viewer cannot place the sun.
        </p>
      )}

      {calendar && location && (
        <>
          <label className="layers-slider">
            Date
            <input
              type="range"
              aria-label="Date"
              min={0}
              max={calendar.dates.length - 1}
              value={settings.day}
              onChange={(e) => set({ day: Number(e.target.value) })}
            />
            <span className="count">{dayLabel(settings.day, calendar.dates)}</span>
          </label>
          <div className="btn-group sun-dates">
            {QUICK_DATES.map(([m, d]) => {
              const index = calendar.dates.findIndex(([dm, dd]) => dm === m && dd === d);
              return (
                <button
                  key={`${m}-${d}`}
                  type="button"
                  className={`btn small${index === settings.day ? ' primary' : ''}`}
                  onClick={() => set({ day: index })}
                >
                  {dayLabel(index, calendar.dates)}
                </button>
              );
            })}
          </div>
          <label className="layers-slider">
            Time
            <input
              type="range"
              aria-label="Time"
              min={0}
              max={24 * 60}
              step={STEP_MINUTES}
              value={settings.minutes}
              onChange={(e) => set({ minutes: Number(e.target.value) })}
            />
            <span className="count">{clock(settings.minutes)}</span>
          </label>
          <div className="count sun-clock">
            Local standard time (UTC{location.timeZone >= 0 ? '+' : '−'}
            {Math.abs(location.timeZone)})
            {dst && `; ${clock((settings.minutes + 60) % (24 * 60))} with daylight saving time`}
          </div>
          <div className="openings-play">
            <button type="button" className="btn small" onClick={() => setPlaying(!playing)}>
              {playing ? 'Pause' : 'Play the day'}
            </button>
          </div>
          {position && <SunReadout position={position} times={times} />}
          <p className="count sun-location">
            <button type="button" className="link" onClick={() => onSelect(location.id)}>
              {location.name || 'Site:Location'}
            </button>{' '}
            · {degrees(location.latitude)}, {degrees(location.longitude)}
          </p>
          <SunNotes data={data} day={settings.day} daily={daily} />
        </>
      )}
    </div>
  );
}

function SunReadout({
  position,
  times,
}: {
  position: SunPosition;
  times: ReturnType<typeof sunriseSunset> | null;
}) {
  return (
    <div className="sun-readout">
      {position.up ? (
        <div>
          Sun at <strong>{degrees(position.altitude)}</strong> altitude,{' '}
          <strong>{degrees(position.azimuth)}</strong> azimuth (clockwise from north)
        </div>
      ) : (
        <div>The sun is below the horizon.</div>
      )}
      {times && (
        <div className="count">
          {'allDay' in times
            ? times.allDay === 'up'
              ? 'The sun does not set on this date.'
              : 'The sun does not rise on this date.'
            : `Sunrise ${clock(times.sunrise * 60)}, sunset ${clock(times.sunset * 60)} (standard time)`}
        </div>
      )}
    </div>
  );
}

/** How EnergyPlus treats these shadows in the simulation. */
function SunNotes({ data, day, daily }: { data: SunData; day: number; daily: DailySun }) {
  const { site, calendar } = data;
  const notes: string[] = [];
  const latitude = site.location?.latitude ?? 0;
  const shadow = site.shadowCalculation;
  if (site.solarDistribution.toLowerCase() === 'minimalshadowing') {
    notes.push(
      'Building uses Solar Distribution "MinimalShadowing": in the simulation, EnergyPlus casts no exterior shadows on this building except those of window and door reveals.',
    );
  }
  if (shadow.method === 'Scheduled' || shadow.method === 'Imported') {
    notes.push(
      `ShadowCalculation uses "${shadow.method}": EnergyPlus takes the sunlit fraction of each surface from ${shadow.method === 'Scheduled' ? 'schedules' : 'a file'}, not from this geometry.`,
    );
  } else if (shadow.updateMethod.toLowerCase() === 'timestep') {
    notes.push('EnergyPlus updates these shadows every timestep, with the sun of each day.');
  } else if (site.runPeriod) {
    const period = periodSun(
      day + 1,
      site.runPeriod.begin,
      site.runPeriod.length,
      shadow.frequency,
      site.daysInYear,
    );
    if (period) {
      const diff = noonAltitude(latitude, period.sun) - noonAltitude(latitude, daily);
      const from = dayLabel(period.first - 1, calendar.dates);
      const to = dayLabel(period.last - 1, calendar.dates);
      const span = period.first === period.last ? from : `${from} to ${to}`;
      notes.push(
        `In the simulation, EnergyPlus casts the shadows of ${span} with the average sun of those days (ShadowCalculation updates every ${shadow.frequency} days): ${
          Math.abs(diff) < 0.05
            ? 'practically the sun of this date.'
            : `at solar noon it is ${Math.abs(diff).toFixed(1)}° ${diff > 0 ? 'higher' : 'lower'} than on this date.`
        }`,
      );
    }
  }
  // WeatherManager.cc, ResolveLocationInformation.
  notes.push(
    site.location?.keep
      ? 'Site:Location has Keep Site Location Information = Yes: EnergyPlus keeps this location with any weather file.'
      : `In run periods, EnergyPlus uses the location of the weather file instead when it differs from Site:Location by more than 1° of latitude or longitude, in time zone or by more than 10% in elevation${site.location?.keep === false ? ' (unless Keep Site Location Information is Yes)' : ''}.`,
  );
  return (
    <ul className="sun-notes">
      {notes.map((n) => (
        <li key={n} className="count">
          {n}
        </li>
      ))}
    </ul>
  );
}
