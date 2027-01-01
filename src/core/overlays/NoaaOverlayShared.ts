import { NOAA_DEFAULTS } from '../services/NoaaPolicy';
import type { ServerRequestPolicy } from 'places-shared/services';
import type { OverlayChoice } from 'places-shared/overlay';
import { inches, inchesToMillimeters, type UnitsSystem } from 'places-shared/units';

export function noaaOverlayPolicy(url: string): ServerRequestPolicy | undefined {
  const { hostname, pathname } = new URL(url);

  if (hostname === 'mapservices.weather.noaa.gov') {
    const service = pathname.match(/^.*?\/(?:Map|Image|Feature)Server(?=\/|$)/i)?.[0] ?? '/';

    return { ...NOAA_DEFAULTS, id: 'places-environment:noaa-mapservices', service: service.toLowerCase(), maxConcurrentServices: 2 };
  }
  if (hostname === 'www.nohrsc.noaa.gov' || hostname === 'www.wpc.ncep.noaa.gov') {
    return { ...NOAA_DEFAULTS, id: `places-environment:${hostname}` };
  }
  return undefined;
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
