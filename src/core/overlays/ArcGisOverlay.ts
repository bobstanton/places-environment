import type * as GeoJSON from 'geojson';
import type { OverlayLegend, OverlayMetadata } from 'places-shared/overlay';

export interface ArcGisSymbol { color?: number[]; outline?: { color?: number[]; width?: number }; size?: number; }
export interface ArcGisRenderer {
  type?: string;
  field1?: string;
  field2?: string;
  field3?: string;
  fieldDelimiter?: string;
  field?: string;
  symbol?: ArcGisSymbol;
  defaultSymbol?: ArcGisSymbol;
  uniqueValueInfos?: Array<{ value: string | number; label: string; symbol: ArcGisSymbol }>;
  classBreakInfos?: Array<{ classMinValue?: number; classMaxValue: number; label: string; symbol: ArcGisSymbol }>;
}
export interface ArcGisLayer {
  id?: number;
  name?: string;
  type?: string;
  geometryType?: string;
  parentLayer?: { id: number; name: string };
  maxRecordCount?: number;
  objectIdField?: string;
  objectIdFieldName?: string;
  fields?: Array<{ name: string; type: string; alias?: string }>;
  advancedQueryCapabilities?: { supportsPagination?: boolean; supportsQueryWithDistance?: boolean };
  supportedSpatialRelationships?: string[];
  drawingInfo?: { renderer?: ArcGisRenderer };
  timeInfo?: { startTimeField: string; endTimeField?: string };
  rasterFunctionInfos?: Array<{ name: string }>;
  capabilities?: string;
  allowedMosaicMethods?: string;
}

export const VALID_FROM_FIELDS = ['validstartdatetime', 'start_time', 'start_date', 'valid', 'validstart'] as const;
export const VALID_TO_FIELDS = ['validenddatetime', 'end_time', 'end_date', 'expire', 'validend'] as const;
const ISSUED_FIELDS = ['issue_time', 'fcst_date', 'inittime', 'issue'] as const;

export function featureTimestamp(feature: GeoJSON.Feature, fields: readonly string[]): string | undefined {
  const properties: Record<string, unknown> = feature.properties ?? {};

  return arcGisTimestamp(fields.map(field => properties[field]).find(value => value !== null && value !== undefined));
}

export function arcGisColor(value?: number[]): string | undefined {
  if (!value || value.length < 3 || value.slice(0, 3).some(channel => !Number.isFinite(channel) || channel < 0 || channel > 255)) return undefined;

  return `#${value.slice(0, 3).map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;
}

export function styleArcGisFeature(feature: GeoJSON.Feature, renderer: ArcGisRenderer | undefined, sourceId: string, index: number): GeoJSON.Feature {
  const properties: Record<string, unknown> = feature.properties ?? {};
  const field = renderer?.field1 ?? renderer?.field;
  const fields = [field, renderer?.field2, renderer?.field3].filter((value): value is string => Boolean(value));
  const value = fields.length > 1 ? fields.map(field => properties[field]).join(renderer?.fieldDelimiter ?? ',') : field ? properties[field] : undefined;
  const unique = renderer?.uniqueValueInfos?.find(item => String(item.value) === String(value));
  const range = renderer?.classBreakInfos?.find(item => Number(value) <= item.classMaxValue && (item.classMinValue === undefined || Number(value) >= item.classMinValue));
  const symbol = unique?.symbol ?? range?.symbol ?? renderer?.symbol ?? renderer?.defaultSymbol;
  const color = arcGisColor(symbol?.color);
  const identity = feature.id ?? properties.objectid ?? properties.OBJECTID;

  return { ...feature, id: `${sourceId}:${typeof identity === 'string' || typeof identity === 'number' ? String(identity) : index}`, properties: { ...properties,
    ...(color ? { fill: color, stroke: arcGisColor(symbol?.outline?.color) ?? color, 'fill-opacity': (symbol?.color?.[3] ?? 100) / 255, 'stroke-width': symbol?.outline?.width ?? 1 } : {}),
    ...(unique || range ? { category: unique?.label ?? range?.label, ...(properties.name === undefined ? { name: unique?.label ?? range?.label } : {}) } : {}),
  } };
}

export function arcGisLegend(title: string, renderer?: ArcGisRenderer): OverlayLegend | undefined {
  const entries: readonly { label: string; symbol: ArcGisSymbol }[] | undefined = renderer?.uniqueValueInfos ?? renderer?.classBreakInfos;

  if (!entries?.length) return undefined;

  return { kind: 'categorical', title, entries: entries.flatMap(item => {
    const color = arcGisColor(item.symbol.color?.[3] === 0 ? item.symbol.outline?.color : item.symbol.color);

    return color ? [{ label: item.label, color }] : [];
  }) };
}

export function arcGisTimestamp(value: unknown): string | undefined {
  if (typeof value === 'number') return Number.isFinite(new Date(value).getTime()) ? new Date(value).toISOString() : undefined;
  if (typeof value !== 'string') return undefined;
  const compact = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?$/.exec(value);
  const wpc = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(value);
  const wssi = /^(\d{2})Z (\d{2})\/(\d{2})\/(\d{2})$/.exec(value);
  const issued = /^(\d{4}-\d{2}-\d{2}) (\d{2})(\d{2})Z$/.exec(value);
  const normalized = compact ? `${compact[1]}-${compact[2]}-${compact[3]}T${compact[4]}:${compact[5]}:${compact[6] ?? '00'}Z`
    : wpc ? `${wpc[1]}T${wpc[2]}:${wpc[3]}:${wpc[4]}Z`
    : wssi ? `20${wssi[4]}-${wssi[2]}-${wssi[3]}T${wssi[1]}:00:00Z`
    : issued ? `${issued[1]}T${issued[2]}:${issued[3]}:00Z` : value;

  if (!compact && !/^\d{4}-\d{2}-\d{2}(?:T.*(?:Z|[+-]\d{2}:\d{2}))?$/.test(normalized)) return undefined;
  const ms = Date.parse(normalized);

  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

export function featureValidity(features: readonly GeoJSON.Feature[]): Pick<OverlayMetadata, 'issuedAt' | 'validFrom' | 'validTo'> {
  const values = (fields: readonly string[]) => features.flatMap(feature => featureTimestamp(feature, fields) ?? []).sort();
  const starts = values(VALID_FROM_FIELDS);
  const ends = values(VALID_TO_FIELDS);
  const issues = values(ISSUED_FIELDS);

  return { validFrom: starts[0], validTo: ends[ends.length - 1], issuedAt: issues[issues.length - 1] };
}
