/**
 * What the sun and shadows of the 3D view need from the file (C10): the location, how
 * EnergyPlus treats exterior shadows (Building "Solar Distribution" and ShadowCalculation) and
 * the run period, for the period-averaged sun of EnergyPlus' shadow calculation.
 */
import type { IdfModel } from '../model/model';
import { FieldReader } from '../model/reader';
import { dayOfYear, type YearCalendar } from '../schedules/calendar';
import type { Schema } from '../schema/types';

export interface SunView {
  /** Site:Location, with the IDD defaults for blank fields; absent when there is none. */
  location?: {
    id: number;
    name: string;
    latitude: number;
    longitude: number;
    timeZone: number;
    /**
     * "Keep Site Location Information" (26.2+): Yes keeps this location with any weather file.
     * Undefined in versions without the field.
     */
    keep?: boolean;
  };
  buildingId?: number;
  /** Building "Solar Distribution" (IDD default FullExterior). */
  solarDistribution: string;
  shadowCalculation: {
    id?: number;
    /** PolygonClipping, PixelCounting, Scheduled or Imported (names of 9.3+). */
    method: string;
    /** Periodic or Timestep (names of 9.3+). */
    updateMethod: string;
    /** Days between updates with Periodic. */
    frequency: number;
  };
  /** First RunPeriod: its first day of the year and its length in days (within one year). */
  runPeriod?: { begin: number; length: number };
  daysInYear: number;
}

/** 8.0–9.2 names of ShadowCalculation, as the 9.3+ ones. */
const OLD_UPDATE: Record<string, string> = {
  averageoverdaysinfrequency: 'Periodic',
  timestepfrequency: 'Timestep',
};
const OLD_METHOD: Record<string, string> = {
  internalcalculation: 'PolygonClipping',
  scheduledshading: 'Scheduled',
  importedshading: 'Imported',
};

export function sunView(
  model: IdfModel,
  schema: Schema | undefined,
  calendar: YearCalendar,
): SunView {
  const reader = (key: string) => {
    const obj = model.ofClass(key)[0];
    return obj ? { obj, r: new FieldReader(obj, schema?.classes[key]) } : undefined;
  };
  const daysInYear = calendar.leap ? 366 : 365;
  const view: SunView = {
    solarDistribution: 'FullExterior',
    shadowCalculation: { method: 'PolygonClipping', updateMethod: 'Periodic', frequency: 20 },
    daysInYear,
  };

  const site = reader('site:location');
  if (site) {
    view.location = {
      id: site.obj.id,
      name: site.r.str('Name'),
      latitude: site.r.numOr('Latitude', 0),
      longitude: site.r.numOr('Longitude', 0),
      timeZone: site.r.numOr('Time Zone', 0),
      keep: site.r.has('Keep Site Location Information')
        ? site.r.strOr('Keep Site Location Information').toLowerCase() === 'yes'
        : undefined,
    };
  }

  const building = reader('building');
  if (building) {
    view.buildingId = building.obj.id;
    view.solarDistribution = building.r.strOr('Solar Distribution') || 'FullExterior';
  }

  const shadow = reader('shadowcalculation');
  if (shadow) {
    const { r } = shadow;
    const s = view.shadowCalculation;
    s.id = shadow.obj.id;
    if (r.has('Shading Calculation Method')) {
      s.method = r.strOr('Shading Calculation Method') || s.method;
      s.updateMethod = r.strOr('Shading Calculation Update Frequency Method') || s.updateMethod;
      s.frequency = r.numOr('Shading Calculation Update Frequency', 20);
    } else {
      const update = r.strOr('Calculation Method').toLowerCase();
      s.updateMethod = OLD_UPDATE[update] ?? s.updateMethod;
      s.frequency = r.numOr('Calculation Frequency', 20);
      const external = r.strOr('External Shading Calculation Method').toLowerCase();
      s.method = OLD_METHOD[external] ?? s.method;
    }
    // EnergyPlus uses 20 for zero or less (above 31 it only warns).
    if (!(s.frequency > 0)) s.frequency = 20;
    s.frequency = Math.round(s.frequency);
  }

  const runPeriod = reader('runperiod');
  if (runPeriod) {
    const { r } = runPeriod;
    // Day of the year, 1 = January 1 like EnergyPlus (the calendar's dayOfYear is 0-based).
    const day = (month: string, dom: string, fallback: [number, number]) => {
      const n = dayOfYear(r.num(month) ?? fallback[0], r.num(dom) ?? fallback[1], calendar.leap);
      return n < 0 ? dayOfYear(fallback[0], fallback[1], calendar.leap) + 1 : n + 1;
    };
    const begin = day('Begin Month', 'Begin Day of Month', [1, 1]);
    const end = day('End Month', 'End Day of Month', [12, 31]);
    const length = end >= begin ? end - begin + 1 : daysInYear - begin + end + 1;
    view.runPeriod = { begin, length };
  }
  return view;
}
