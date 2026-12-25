import type { ServerRequestPolicy } from 'places-shared/services';
import type { OverlayChoice } from 'places-shared/overlay';
import { inches, inchesToMillimeters, type UnitsSystem } from 'places-shared/units';

export const NOAA_MAP_SERVICE_POLICY: ServerRequestPolicy = { id: 'places-environment:noaa-mapservices', label: 'NOAA', timeoutMs: 15_000, pauseMs: 60_000 };

export function isNoaaMapService(url: string): boolean {
  try {
    return new URL(url).hostname === 'mapservices.weather.noaa.gov';
  } catch {
    return false;
  }
}

export const NOAA_ATTRIBUTION = 'NOAA / National Weather Service';

export function labeledChoices(ids: readonly string[], separator: '-' | '_' = '-'): OverlayChoice[] {
  return ids.map(id => ({ id, label: id.split(separator).join(' ') }));
}

export function precipitationDisplay(units: UnitsSystem): { unit: 'mm' | 'in'; convert: (amountInches: number) => number } {
  return units === 'metric'
    ? { unit: 'mm', convert: amountInches => Number(inchesToMillimeters(inches(amountInches))) }
    : { unit: 'in', convert: amountInches => amountInches };
}

const EARTH_RADIUS_METERS = 6378137;
const RADIANS = Math.PI / 180;

export function longitudeToMercatorX(longitude: number): number {
  return longitude * RADIANS * EARTH_RADIUS_METERS;
}

export function mercatorXToLongitude(x: number): number {
  return x / EARTH_RADIUS_METERS / RADIANS;
}

export function latitudeToMercatorY(latitude: number): number {
  return Math.asinh(Math.tan(latitude * RADIANS)) * EARTH_RADIUS_METERS;
}

export function mercatorYToLatitude(y: number): number {
  return Math.atan(Math.sinh(y / EARTH_RADIUS_METERS)) / RADIANS;
}

export function utcHourToken(date: Date): string {
  return date.toISOString().slice(0, 13).replace(/[-T]/g, '');
}

export function tokenDate(token: string): string {
  return `${token.slice(0, 4)}-${token.slice(4, 6)}-${token.slice(6, 8)}`;
}
