import type * as GeoJSON from 'geojson';
import { DistanceCalculator, parseNamedCoordinate, type Coordinate } from 'places-shared/geo';
import { km } from 'places-shared/units';
import { parseLongDistanceAsKilometers } from 'places-shared/settings';
import type { OverlayParameterDefinition, OverlaySelection, OverlayJsonValue } from 'places-shared/overlay';
import { normalizeOverlayTimestamp } from 'places-shared/overlay';
import { scalarToString } from 'places-shared/utils';
import { VALID_FROM_FIELDS, VALID_TO_FIELDS, featureTimestamp, type ArcGisLayer } from './ArcGisOverlay';
import { labeledChoices } from './NoaaOverlayShared';

export const DISPLAY_UNITS: OverlayParameterDefinition = {
  key: 'units', label: 'Display units', description: 'Overrides the vault units setting', type: 'choice',
  choices: [{ id: 'imperial', label: 'Imperial' }, { id: 'metric', label: 'Metric' }],
};

export function displayUnits(selection: OverlaySelection): OverlaySelection['units'] {
  const value = selection.parameters.units;

  return value === 'imperial' || value === 'metric' ? value : selection.units;
}

export const SPATIAL_PARAMETERS: readonly OverlayParameterDefinition[] = [
  { key: 'location', label: 'Location', type: 'string', description: 'Latitude, longitude. Choose one of location, bounds, or geometry', examples: ['41.408, -75.662'] },
  { key: 'radius', label: 'Radius', type: 'distance', description: 'Distance around location. Bare numbers use the vault distance unit', examples: ['25km'] },
  { key: 'bounds', label: 'Bounds', type: 'json', description: '[west, south, east, north]', examples: ['[-75.70, 41.38, -75.62, 41.44]'] },
  { key: 'geometry', label: 'Geometry', type: 'json', description: 'GeoJSON geometry in longitude, latitude', examples: ['{"type": "Point", "coordinates": [-75.662, 41.408]}'] },
];
const RELATIONS = new Map([['intersects', 'esriSpatialRelIntersects'], ['contains', 'esriSpatialRelContains'], ['within', 'esriSpatialRelWithin'], ['touches', 'esriSpatialRelTouches'], ['overlaps', 'esriSpatialRelOverlaps'], ['crosses', 'esriSpatialRelCrosses']]);

export const SPATIAL_RELATION: OverlayParameterDefinition = { key: 'spatialRelation', label: 'Spatial relationship', description: 'How features must overlap the selected area or point', type: 'choice', choices: [...RELATIONS.keys()].map(id => ({ id, label: id })), defaultValue: 'intersects' };
const TIME_RELATIONS = ['include-both', 'include-start', 'include-end', 'exclude-both'] as const;

export const TEMPORAL_PARAMETERS: readonly OverlayParameterDefinition[] = [
  { key: 'time', label: 'Time', description: 'Select records valid at this instant', type: 'timestamp', defaultValue: 'latest' },
  { key: 'timeRange', label: 'Time range', type: 'json', description: 'Select a time range in place of a single instant. Timestamps without an offset use local time', examples: ['[2026-11-18T06:00Z, 2026-11-18T12:00Z]'] },
  { key: 'timeRelation', label: 'Time boundaries', description: 'Which ends of the time range count as a match', type: 'choice', choices: labeledChoices(TIME_RELATIONS), defaultValue: 'include-both' },
];
export const LATEST_PARAMETER: OverlayParameterDefinition = { key: 'time', label: 'Time', type: 'choice', choices: [{ id: 'latest', label: 'latest' }], defaultValue: 'latest' };

export interface SpatialSelection {
  coordinate?: Coordinate;
  geometry?: Record<string, unknown>;
  geometryType?: string;
  area?: Record<string, unknown>;
  areaType?: 'esriGeometryEnvelope' | 'esriGeometryPolygon';
  coverage?: readonly [number, number, number, number];
  radiusKm?: number;
  relation: string;
}

function position(raw: unknown): number[] {
  if (!isFiniteNumberArray(raw) || raw.length < 2 || raw[0] < -180 || raw[0] > 180 || raw[1] < -90 || raw[1] > 90) throw new Error('Invalid geometry coordinates.');

  return raw.slice(0, 2);
}

function isFiniteNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(item => typeof item === 'number' && Number.isFinite(item));
}

function selectionJson(value: OverlayJsonValue, name: string): OverlayJsonValue {
  if (typeof value !== 'string') return value;

  try {
    return JSON.parse(value) as OverlayJsonValue;
  } catch {
    throw new Error(`Invalid ${name}. Expected valid JSON.`);
  }
}

function line(raw: unknown, ring = false): number[][] {
  if (!Array.isArray(raw) || raw.length < (ring ? 4 : 2)) throw new Error('Invalid geometry coordinates.');
  const points = raw.map(position);

  if (ring && (points[0][0] !== points[points.length - 1][0] || points[0][1] !== points[points.length - 1][1])) throw new Error('Polygon rings must be closed.');

  return points;
}

function polygon(raw: unknown): number[][][] {
  if (!Array.isArray(raw) || !raw.length) throw new Error('Invalid polygon coordinates.');

  return raw.map((rawRing, index) => {
    const ring = line(rawRing, true);
    const area = ring.slice(1).reduce((sum, point, i) => sum + ring[i][0] * point[1] - point[0] * ring[i][1], 0);

    return (index === 0 ? area > 0 : area < 0) ? ring.reverse() : ring;
  });
}

function circleRings(origin: Coordinate, distanceKm: number): number[][][] {
  const ring: number[][] = [];

  for (let index = 0; index <= 72; index++) {
    const point = DistanceCalculator.destinationPoint(origin, km(distanceKm), index * 5);
    let longitude = point.longitude;
    const previous = ring[ring.length - 1]?.[0] ?? origin.longitude;

    while (longitude - previous > 180) longitude -= 360;
    while (longitude - previous < -180) longitude += 360;
    ring.push([longitude, point.latitude]);
  }

  if (Math.abs(ring[0][0] - ring[ring.length - 1][0]) > 180) throw new Error('A radius enclosing a pole requires an explicit polygon geometry.');
  ring[ring.length - 1] = [...ring[0]];

  const clip = (points: number[][], boundary: number, inside: (longitude: number) => boolean): number[][] => {
    const result: number[][] = [];

    for (let index = 0; index < points.length; index++) {
      const current = points[index];
      const previous = points[(index + points.length - 1) % points.length];

      if (inside(current[0]) !== inside(previous[0])) result.push([boundary, previous[1] + (current[1] - previous[1]) * (boundary - previous[0]) / (current[0] - previous[0])]);
      if (inside(current[0])) result.push(current);
    }

    return result;
  };

  return [-360, 0, 360].flatMap(shift => {
    const shifted = ring.slice(0, -1).map(point => [point[0] + shift, point[1]]);
    const clipped = clip(clip(shifted, -180, longitude => longitude >= -180), 180, longitude => longitude <= 180);

    if (clipped.length < 3) return [];

    return [[...clipped, [...clipped[0]]]];
  });
}

export function spatialSelection(selection: OverlaySelection): SpatialSelection {
  const parameters = selection.parameters;
  const relation = RELATIONS.get(scalarToString(parameters.spatialRelation ?? 'intersects'));

  if (!relation) throw new Error('Invalid spatial relationship.');
  const result: SpatialSelection = { relation };
  let rings: number[][][] | undefined;

  if (['location', 'bounds', 'geometry'].filter(key => parameters[key] !== undefined).length > 1) throw new Error('Specify location, bounds, or geometry.');
  const sr = { wkid: 4326 };

  if (parameters.location !== undefined) {
    const point = parseNamedCoordinate(parameters.location);

    if (!point) throw new Error('Invalid location. Expected latitude, longitude.');
    result.coordinate = point;
    result.geometry = { x: point.longitude, y: point.latitude, spatialReference: sr };
    result.geometryType = 'esriGeometryPoint';
  }

  if (parameters.radius !== undefined) {
    if (!result.coordinate) throw new Error('Radius requires location.');
    const distance = parseLongDistanceAsKilometers(parameters.radius, selection.units);

    if (distance === undefined || !Number.isFinite(distance) || distance <= 0) throw new Error('Invalid radius.');
    result.radiusKm = Number(distance);
    rings = circleRings(result.coordinate, Number(distance));
    result.area = { rings, spatialReference: sr };
    result.areaType = 'esriGeometryPolygon';
  }

  if (parameters.bounds !== undefined) {
    const bounds = selectionJson(parameters.bounds, 'bounds');

    if (!isFiniteNumberArray(bounds) || bounds.length !== 4) throw new Error('Invalid bounds. Expected [west, south, east, north].');
    const [west, south, east, north] = bounds;

    if (west < -180 || east > 180 || south < -90 || north > 90 || west >= east || south >= north) throw new Error('Invalid bounds. Expected west < east and south < north.');
    result.area = { xmin: west, ymin: south, xmax: east, ymax: north, spatialReference: sr };
    result.areaType = 'esriGeometryEnvelope';
    result.coverage = [west, south, east, north];
  }

  if (parameters.geometry !== undefined) {
    const raw = selectionJson(parameters.geometry, 'geometry');

    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !('type' in raw) || !('coordinates' in raw)) throw new Error('Expected a GeoJSON geometry.');
    const coordinates = raw.coordinates;

    switch (raw.type) {
      case 'Point': { const point = position(coordinates);

 result.coordinate = { longitude: point[0], latitude: point[1] }; result.geometry = { x: point[0], y: point[1], spatialReference: sr }; result.geometryType = 'esriGeometryPoint'; break; }
      case 'MultiPoint':
        if (!Array.isArray(coordinates) || !coordinates.length) throw new Error('Invalid multipoint coordinates.');
        result.geometry = { points: coordinates.map(position), spatialReference: sr }; result.geometryType = 'esriGeometryMultipoint'; break;
      case 'LineString': result.geometry = { paths: [line(coordinates)], spatialReference: sr }; result.geometryType = 'esriGeometryPolyline'; break;
      case 'MultiLineString':
        if (!Array.isArray(coordinates) || !coordinates.length) throw new Error('Invalid multiline coordinates.');
        result.geometry = { paths: coordinates.map(path => line(path)), spatialReference: sr }; result.geometryType = 'esriGeometryPolyline'; break;
      case 'Polygon': rings = polygon(coordinates); result.area = { rings, spatialReference: sr }; result.areaType = 'esriGeometryPolygon'; break;
      case 'MultiPolygon':
        if (!Array.isArray(coordinates) || !coordinates.length) throw new Error('Invalid multipolygon coordinates.');
        rings = coordinates.flatMap(polygon); result.area = { rings, spatialReference: sr }; result.areaType = 'esriGeometryPolygon'; break;
      default: throw new Error('Unsupported GeoJSON geometry.');
    }
  }

  if (result.area && !result.geometry) { result.geometry = result.area; result.geometryType = result.areaType; }

  if (!result.coverage && rings) {
    const points = rings.flat();

    result.coverage = points.reduce<[number, number, number, number]>((bounds, point) => [Math.min(bounds[0], point[0]), Math.min(bounds[1], point[1]), Math.max(bounds[2], point[0]), Math.max(bounds[3], point[1])], [180, 90, -180, -90]);
  }

  if (parameters.spatialRelation !== undefined && parameters.spatialRelation !== 'intersects' && !result.geometry) throw new Error('Spatial relationship requires a location or geometry.');

  return result;
}

export function spatialQuery(spatial: SpatialSelection, layer?: ArcGisLayer): Record<string, string> {
  if (!spatial.geometry || !spatial.geometryType) return {};
  if (layer?.supportedSpatialRelationships && !layer.supportedSpatialRelationships.includes(spatial.relation)) throw new Error('The selected spatial relationship is unavailable.');
  const useDistance = spatial.radiusKm !== undefined && layer?.advancedQueryCapabilities?.supportsQueryWithDistance === true;
  const geometry = spatial.radiusKm !== undefined && !useDistance ? spatial.area : spatial.geometry;
  const geometryType = spatial.radiusKm !== undefined && !useDistance ? spatial.areaType : spatial.geometryType;

  return { geometry: JSON.stringify(geometry), geometryType: geometryType!, inSR: '4326', spatialRel: spatial.relation, ...(useDistance ? { distance: String(spatial.radiusKm), units: 'esriSRUnit_Kilometer' } : {}) };
}

export interface TemporalSelection { start: number; end: number; relation: typeof TIME_RELATIONS[number]; }

export function temporalSelection(selection: OverlaySelection): TemporalSelection | undefined {
  const { time, timeRange, timeRelation, forecastHour } = selection.parameters;

  if (timeRange !== undefined && time !== undefined && time !== 'latest') throw new Error('Specify time or timeRange.');
  if (forecastHour !== undefined && (timeRange !== undefined || (time !== undefined && time !== 'latest'))) throw new Error('Choose a forecast hour or a validity time, not both.');
  const relation = TIME_RELATIONS.find(candidate => candidate === (timeRelation ?? 'include-both'));

  if (!relation) throw new Error('Invalid time relationship.');
  if (timeRange === undefined && (time === undefined || time === 'latest')) return undefined;

  const timestamp = (value: OverlayJsonValue): number => {
    const instant = normalizeOverlayTimestamp(value);

    if (instant === undefined) throw new Error('Time selections require ISO timestamps.');

    return Date.parse(instant);
  };
  const range = timeRange === undefined ? undefined : selectionJson(timeRange, 'timeRange');

  if (range !== undefined && (!Array.isArray(range) || range.length !== 2)) throw new Error('Invalid timeRange. Expected [start, end].');
  const endpoints = range as readonly OverlayJsonValue[] | undefined;
  const start = timestamp(endpoints ? endpoints[0] : time!);
  const end = timestamp(endpoints ? endpoints[1] : time!);

  if (start > end) throw new Error('timeRange start must not follow its end.');

  return { start, end, relation };
}

export function matchesTime(start: number, end: number, selection: TemporalSelection): boolean {
  const includeStart = selection.relation === 'include-both' || selection.relation === 'include-start';
  const includeEnd = selection.relation === 'include-both' || selection.relation === 'include-end';

  return (includeEnd ? start <= selection.end : start < selection.end) && (includeStart ? end >= selection.start : end > selection.start);
}

export function filterValidity(features: GeoJSON.Feature[], selection: TemporalSelection | undefined): GeoJSON.Feature[] {
  if (!selection) return features;
  let known = 0;
  const result = features.filter(feature => {
    const from = featureTimestamp(feature, VALID_FROM_FIELDS);
    const to = featureTimestamp(feature, VALID_TO_FIELDS);

    if (!from) return false;
    known++;

    return matchesTime(Date.parse(from), Date.parse(to ?? from), selection);
  });

  if (features.length && !known) throw new Error('NOAA did not supply validity dates for the selected features.');

  return result;
}
