import type * as GeoJSON from 'geojson';
import { type ManagedOverlayPreset, type OverlayParameterDefinition, type OverlayLoadRequest, type OverlaySelection, type OverlayOutput, type OverlayMetadata, type RasterTileOverlay, type OverlayLegend, type OverlayInspection, type OverlayInspectionRequest } from 'places-shared/overlay';
import type { Coordinate } from 'places-shared/geo';
import { isGeoJsonFeatureCollection } from 'places-shared/geo';
import { arrayOf, isFiniteNumber, isRecord, isText, optional, scalarToString, shape } from 'places-shared/utils';
import { noaaSnowLegendLabels, SNOW_BLUES, SNOW_DEPTH_DISPLAY } from './NoaaSnowLegend';
import { NoaaOverlayClient, type NoaaOverlayHost } from './NoaaOverlayClient';
import { noaaPrecipitationGrids } from './NoaaPrecipitationGrids';
import { noaaSnowReports } from './NoaaSnowReports';
import { noaaSnowAnalysis } from './NoaaSnowAnalysis';
import { NOAA_VECTOR_SOURCES, noaaVectorVariants, readNoaaLayers, selectNoaaVariant, selectNoaaRaster, noaaParameterChoices, readNoaaAirServices, noaaPrecipitationPeriods, noaaWinterDays, type NoaaVectorSource } from './NoaaCatalog';
import { arcGisColor, arcGisLegend, featureValidity, styleArcGisFeature, type ArcGisLayer } from './ArcGisOverlay';
import { NOAA_ATTRIBUTION, noaaOverlayPolicy, precipitationDisplay } from './NoaaOverlayShared';
import { DISPLAY_UNITS, displayUnits, SPATIAL_PARAMETERS, SPATIAL_RELATION, TEMPORAL_PARAMETERS, LATEST_PARAMETER, spatialSelection, spatialQuery, temporalSelection, matchesTime, filterValidity, type SpatialSelection, type TemporalSelection } from './NoaaOverlaySelection';

const isPixelResult = shape({ layerId: isFiniteNumber, attributes: isRecord });
const isLegendLayer = shape({
  layerId: optional(isFiniteNumber),
  legend: arrayOf(shape({ label: isText, imageData: isText, contentType: isText })),
});
const isForecastPage = arrayOf(shape({ attributes: isRecord }));
const isRasterMetadata = shape({ rasterFunctionInfos: arrayOf(shape({ name: isText })) });

const RASTER = 'https://mapservices.weather.noaa.gov/raster/rest/services/';

interface RasterCatalog {
  id: string;
  title: string;
  url: string;
  parentName?: string;
  parameters?: readonly OverlayParameterDefinition[];
  selects?: 'air-service' | 'winter-day' | 'accumulation-period';
  pointValue?: 'coverage' | 'inches' | 'meters' | 'millimeters';
}
const SELECTION_DEFAULTS = { 'air-service': { product: 'smoke-surface', averaging: '1h' }, 'winter-day': { day: 'day-4' }, 'accumulation-period': { period: '24h' } } as const;
const renderingRule = (rasterFunction: string): string => JSON.stringify({ rasterFunction });
const lockRaster = (rasterId: number): string => JSON.stringify({ mosaicMethod: 'esriMosaicLockRaster', lockRasterIds: [rasterId], mosaicOperation: 'MT_FIRST' });

function recordLimit(maxRecordCount: number | undefined): number {
  const limit = Math.min(maxRecordCount ?? 1000, 1000);

  if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('NOAA returned an invalid record limit.');

  return limit;
}

function pointGeometry(coordinate: Coordinate): string { return JSON.stringify({ x: coordinate.longitude, y: coordinate.latitude, spatialReference: { wkid: 4326 } }); }

export function createNoaaOverlayPresets(host: NoaaOverlayHost, enabled: () => boolean = () => true, fetcher?: typeof window.fetch): ManagedOverlayPreset[] {
  const client = new NoaaOverlayClient(host, enabled, fetcher);
  const rasters: RasterCatalog[] = [
    { id: 'noaa-snow-depth-environment', title: 'Modeled snow depth', pointValue: 'meters', parameters: [DISPLAY_UNITS, ...SNOW_DEPTH_DISPLAY], url: `${RASTER}snow/NOHRSC_Snow_Analysis/MapServer`, parentName: 'Snow Depth' },
    { id: 'noaa-snow-water-equivalent-environment', title: 'Modeled snow-water equivalent', pointValue: 'millimeters', parameters: [DISPLAY_UNITS], url: `${RASTER}snow/NOHRSC_Snow_Analysis/MapServer`, parentName: 'Snow Water Equivalent' },
    { id: 'noaa-snow-ice-coverage-environment', title: 'Snow and ice coverage', url: `${RASTER}obs/usnic_ims_snow_ice_1km/ImageServer`, pointValue: 'coverage' },
    { id: 'noaa-precipitation-observed-environment', title: 'Observed precipitation', url: `${RASTER}obs/mrms_qpe/ImageServer`, selects: 'accumulation-period', pointValue: 'inches', parameters: [{ key: 'period', label: 'Accumulation', type: 'choice', choices: [], allowCustom: true, defaultValue: '24h' }] },
    { id: 'noaa-winter-weather-outlook-environment', title: 'Winter weather outlook', url: `${RASTER}outlooks/winter_weather_outlook/MapServer`, selects: 'winter-day', parameters: [{ key: 'day', label: 'Day', type: 'choice', choices: [], allowCustom: true, defaultValue: 'day-4' }] },
  ];
  const air = rasterPreset({ id: 'noaa-air-quality-environment', title: 'Air quality', url: `${RASTER}air_quality`, selects: 'air-service', parameters: [
    { key: 'product', label: 'Product', type: 'choice', choices: [], allowCustom: true, defaultValue: 'smoke-surface' },
    { key: 'averaging', label: 'Averaging', type: 'choice', choices: [], allowCustom: true, defaultValue: '1h' },
    { key: 'biasCorrection', label: 'Bias correction', type: 'boolean', defaultValue: false },
    { key: 'forecastHour', label: 'Forecast hour', description: 'Hours after issue. Choose a forecast hour or a validity time', examples: ['24'], type: 'number', min: 0 },
    { key: 'time', label: 'Forecast validity', type: 'timestamp', defaultValue: 'latest' },
  ] }, client);

  return [...rasters.map(source => rasterPreset(source, client)), air, ...NOAA_VECTOR_SOURCES.map(source => vectorPreset(source, client)), ...noaaPrecipitationGrids(client), noaaSnowAnalysis(client), noaaSnowReports(client)];
}

function vectorPreset(source: NoaaVectorSource, client: NoaaOverlayClient): ManagedOverlayPreset {
  const parameters: OverlayParameterDefinition[] = [];
  const catalogUrl = `${source.url}/layers?f=json`;

  noaaParameterChoices(parameters, [], source.defaults);
  client.loadCachedJson(catalogUrl, cached => noaaParameterChoices(parameters, noaaVectorVariants(source, readNoaaLayers(cached)), source.defaults));

  parameters.push(...(source.validity ? TEMPORAL_PARAMETERS : [LATEST_PARAMETER]), ...SPATIAL_PARAMETERS, SPATIAL_RELATION);
  if (source.forecastHour) parameters.push({ key: 'forecastHour', label: 'Forecast hour', description: 'Hours after issue when no validity time is set', examples: ['24'], type: 'number', min: 0 });

  return {
    kind: 'managed', id: source.id, description: source.title, provider: 'environment', parameters,
    create(selection) {
      spatialSelection(selection);
      const validity = temporalSelection(selection);
      const forecastHour = source.forecastHour && !validity ? selection.parameters.forecastHour ?? 24 : undefined;

      return { initial: [], load: async request => {
        const layers = readNoaaLayers(await client.json(catalogUrl, selection.cachePolicy, request.signal, request.forceRefresh));
        const variants = noaaVectorVariants(source, layers);

        noaaParameterChoices(parameters, variants, source.defaults);
        const variant = selectNoaaVariant(variants, selection.parameters);
        const layer = variant.layer;
        const url = `${source.url}/${layer.id}`;

        const where = forecastHour !== undefined ? `fcsthr = '${scalarToString(forecastHour).padStart(3, '0')}'` : '1=1';
        const features = await queryFeatures(url, layer, where, client, selection, request);
        const renderer = layer.drawingInfo?.renderer;
        const geojson: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: features.map((feature, index) => styleArcGisFeature(feature, renderer, `${source.id}:${layer.id}`, index)) };
        let legend = arcGisLegend(layer.name.replace(/_/g, ' '), renderer);

        if (source.inchLegend && renderer?.uniqueValueInfos?.length) {
          const amount = precipitationDisplay(selection.units);
          const stops = renderer.uniqueValueInfos.flatMap(item => {
            const value = Number(item.value);
            const color = arcGisColor(item.symbol.color);

            return Number.isFinite(value) && color ? [{ value: amount.convert(value), color }] : [];
          }).sort((a, b) => a.value - b.value);

          legend = { kind: 'numeric', title: layer.name, unit: amount.unit, stops };
        }

        return { outputs: [{ id: 'features', boundsPolicy: 'exclude', content: { type: 'geojson', source: source.id, geojson, renderBand: 'background' } }], metadata: {
          status: features.length ? 'ready' : 'empty', title: source.title, attribution: NOAA_ATTRIBUTION,
          requested: selection.parameters, resolved: forecastHour === undefined ? selection.parameters : { ...selection.parameters, forecastHour }, ...featureValidity(features), legends: legend ? [legend] : [],
          ...(selection.parameters.location === undefined ? {} : { fields: geojson.features.length ? [...new Set(geojson.features.map(feature => String(feature.properties?.category ?? feature.properties?.name ?? 'Available')))].map(value => ({ label: source.title, value })) : [{ label: source.title, value: 'No data at this location.' }] }),
        } };
      } };
    },
  };
}

export async function queryFeatures(url: string, layer: ArcGisLayer, where: string, client: NoaaOverlayClient, selection: OverlaySelection, request: OverlayLoadRequest): Promise<GeoJSON.Feature[]> {
  const spatial = spatialQuery(spatialSelection(selection), layer);
  const temporal = temporalSelection(selection);
  const base = { f: 'geojson', where, outFields: '*', outSR: '4326', returnGeometry: 'true', ...spatial };
  const limit = recordLimit(layer.maxRecordCount);
  const features: GeoJSON.Feature[] = [];
  const read = async (parameters: Record<string, string>) => {
    request.signal.throwIfAborted();
    const data = await client.json(`${url}/query?${new URLSearchParams(parameters)}`, selection.cachePolicy, request.signal, request.forceRefresh);

    if (!isGeoJsonFeatureCollection(data)) throw new Error('NOAA returned an invalid geographic response.');
    features.push(...data.features);

    return data;
  };

  if (layer.advancedQueryCapabilities?.supportsPagination) {
    const identities = new Set<string | number>();

    for (let offset = 0; ; offset += limit) {
      const data = await read({ ...base, resultOffset: String(offset), resultRecordCount: String(limit), ...(layer.objectIdField ? { orderByFields: layer.objectIdField } : {}) });

      const ids = data.features.map((feature): unknown => feature.id ?? feature.properties?.[layer.objectIdField ?? 'objectid']).filter((id): id is string | number => typeof id === 'string' || typeof id === 'number');

      if ((!data.features.length && data.exceededTransferLimit) || (ids.length === data.features.length && ids.some(id => identities.has(id)))) {
        features.length = 0;
        break;
      }

      if (!data.exceededTransferLimit && data.features.length < limit) return filterValidity(features, temporal);
      for (const id of ids) identities.add(id);
    }
  }

  const ids = await client.json(`${url}/query?${new URLSearchParams({ f: 'json', where, returnIdsOnly: 'true', ...spatial })}`, selection.cachePolicy, request.signal, request.forceRefresh);

  if (!arrayOf(isFiniteNumber)(ids.objectIds)) throw new Error('NOAA did not supply feature identities for paging.');

  for (let offset = 0; offset < ids.objectIds.length; offset += limit) {
    const data = await read({ ...base, objectIds: ids.objectIds.slice(offset, offset + limit).join(',') });

    if (data.exceededTransferLimit) throw new Error('NOAA truncated a feature batch.');
  }

  return filterValidity(features, temporal);
}

function rasterPreset(source: RasterCatalog, client: NoaaOverlayClient): ManagedOverlayPreset {
  const parameters = [...(source.parameters ?? []).filter(parameter => parameter.key !== 'time'), ...(source.selects === 'air-service' ? TEMPORAL_PARAMETERS : [LATEST_PARAMETER]), ...SPATIAL_PARAMETERS];
  const { selects } = source;

  if (selects) client.loadCachedJson(`${source.url}${source.url.endsWith('/MapServer') ? '/layers' : ''}?f=json`, cached => {
    const variants = selects === 'air-service' ? readNoaaAirServices(cached, source.url) : selects === 'winter-day' ? noaaWinterDays(readNoaaLayers(cached)) : isRasterMetadata(cached) ? noaaPrecipitationPeriods(cached) : [];

    noaaParameterChoices(parameters, variants, SELECTION_DEFAULTS[selects]);
  });

  return { kind: 'managed', id: source.id, description: source.title, provider: 'environment', parameters,
    create(selection) {
      const spatial = spatialSelection(selection);
      const coordinate = spatial.coordinate;
      const temporal = temporalSelection(selection);

      if (spatial.geometry && !coordinate && !spatial.area) throw new Error('Raster geometry requires a Point, Polygon, or MultiPolygon.');
      if (selection.parameters.forecastHour !== undefined && selection.parameters.time !== 'latest') throw new Error('Choose a forecast hour or a validity time, not both.');
      const snowDepth = source.id === 'noaa-snow-depth-environment';
      const blue = snowDepth && selection.parameters.palette === 'blue';
      const smooth = snowDepth && selection.parameters.interpolation === 'linear';
      const key = JSON.stringify([source.id, Object.fromEntries(Object.entries(selection.parameters).filter(([key]) => key !== 'location' && key !== 'palette' && key !== 'interpolation'))]);
      const output = (resolved: ResolvedNoaaRaster, generation: string, time?: number, rasterId?: number): OverlayOutput => {
        const { url, layer, rule: renderingFunction } = resolved;
        const query = new URLSearchParams({ f: 'image', format: 'png32', transparent: 'true', bboxSR: '3857', imageSR: '3857', size: '512,512', _rev: generation });

        if (layer !== undefined) query.set('layers', `show:${layer}`);
        if (renderingFunction) query.set('renderingRule', renderingRule(renderingFunction));
        if (layer === undefined) query.set('interpolation', 'RSP_NearestNeighbor');

        if (spatial.area) {
          if (layer !== undefined) query.set('clipping', JSON.stringify({ geometry: spatial.area, geometryType: spatial.areaType }));
          else query.set('renderingRule', JSON.stringify({ rasterFunction: 'Clip', rasterFunctionArguments: { ClippingGeometry: spatial.area, ClippingType: 1, ...(renderingFunction ? { Raster: { rasterFunction: renderingFunction } } : {}) } }));
        }

        if (time !== undefined) query.set('time', String(time));
        if (rasterId !== undefined) query.set('mosaicRule', lockRaster(rasterId));
        const tiles = [`${url}/${layer === undefined ? 'exportImage' : 'export'}?${query}&bbox={bbox-epsg-3857}`];
        const requestPolicy = noaaOverlayPolicy(url);
        const content: RasterTileOverlay = { type: 'raster-tile', source: source.id, tiles, revision: generation, tileSize: 512, attribution: NOAA_ATTRIBUTION, renderBand: 'background', tileProvider: 'environment', ...(requestPolicy ? { requestPolicy } : {}), cacheMode: client.caching(selection.cachePolicy) ? 'default' : 'bypass', style: { opacity: 0.65 }, boundsPolicy: 'exclude',
          ...(blue ? { palette: SNOW_BLUES } : {}),
          resampling: smooth ? 'linear' : 'nearest', ...(smooth ? { tileZoom: { maxZoom: 7 } } : {}),
          ...(spatial.coverage ? { coverage: spatial.coverage } : {}) };

        return { id: 'imagery', content, boundsPolicy: 'exclude' };
      };
      const generation = client.generation(key, selection.cachePolicy);
      let displayed: { resolved: ResolvedNoaaRaster; time?: number; rasterId?: number } | undefined;
      const inspectPoint = async (resolved: ResolvedNoaaRaster, point: Coordinate, request: OverlayLoadRequest, time?: number, rasterId?: number): Promise<OverlayInspection> => {
        const { url, layer, rule } = resolved;
        const parameters = new URLSearchParams({ f: 'json', geometry: pointGeometry(point), geometryType: 'esriGeometryPoint', returnGeometry: 'false' });

        if (layer !== undefined) {
          parameters.set('sr', '4326'); parameters.set('layers', `all:${layer}`);
          parameters.set('mapExtent', `${point.longitude - 0.01},${point.latitude - 0.01},${point.longitude + 0.01},${point.latitude + 0.01}`);
          parameters.set('imageDisplay', '512,512,96'); parameters.set('tolerance', '0');
        } else if (source.pointValue !== 'coverage' && rule) parameters.set('renderingRule', renderingRule(rule));
        if (time !== undefined) parameters.set('time', String(time));
        if (rasterId !== undefined) parameters.set('mosaicRule', lockRaster(rasterId));
        const data = await client.json(`${url}/identify?${parameters}`, selection.cachePolicy, request.signal, request.forceRefresh);
        const values = isRecord(data.properties) ? data.properties.Values : undefined;
        const results = arrayOf(isPixelResult)(data.results) ? data.results : [];
        const raw: unknown = layer === undefined
          ? (source.pointValue === 'inches' && Array.isArray(values) ? values[0] ?? data.value : data.value)
          : results.find(result => result.layerId === layer)?.attributes['Service Pixel Value'];

        if ((typeof raw !== 'string' && typeof raw !== 'number') || String(raw).trim() === '' || /^no\s*data$/i.test(String(raw).trim())) return { status: 'no-data', fields: [] };

        if (source.pointValue === 'coverage') {
          const value = Number(raw);

          return [1, 2, 3, 4].includes(value) ? { status: 'value', fields: [{ label: 'Coverage', value: value === 3 ? 'Ice' : value === 4 ? 'Snow' : 'No snow or ice' }] } : { status: 'no-data', fields: [] };
        }

        if (source.pointValue === 'meters' || source.pointValue === 'millimeters') {
          const value = Number(raw);

          if (!Number.isFinite(value) || value < 0) return { status: 'no-data', fields: [] };
          const mm = source.pointValue === 'meters' ? value * 1000 : value;
          const metric = displayUnits(selection) === 'metric';

          return { status: 'value', fields: [{ label: source.title, value: Number((metric ? mm : mm / 25.4).toFixed(2)), unit: metric ? 'mm' : 'in' }] };
        }

        if (source.pointValue === 'inches' && Number.isFinite(Number(raw))) {
          const amount = precipitationDisplay(selection.units);

          return { status: 'value', fields: [{ label: source.title, value: amount.convert(Number(raw)), unit: amount.unit }] };
        }

        return { status: 'value', fields: [{ label: source.title, value: String(raw), qualifier: 'Source pixel value' }] };
      };

      return {
        initial: [],
        load: async request => {
          const resolved = await resolveNoaaRaster(source, client, parameters, selection, request);
          const forecast = source.selects === 'air-service' ? await selectForecastRaster(resolved, client, selection, request, spatial, temporal) : undefined;
          const time = forecast?.time;
          const rasterId = forecast?.rasterId;
          const validity = forecast?.validity ?? {};
          const point = coordinate ? await inspectPoint(resolved, coordinate, request, time, rasterId) : undefined;

          if (spatial.area && resolved.layer === undefined && !resolved.rule) throw new Error('The NOAA rendering function is unavailable.');

          request.signal.throwIfAborted();
          displayed = { resolved, time, rasterId };

          return { outputs: [output(resolved, request.forceRefresh ? client.generation(key, selection.cachePolicy, true) : generation, time, rasterId)], metadata: { status: 'ready', title: source.title, attribution: NOAA_ATTRIBUTION, requested: selection.parameters, resolved: time === undefined ? selection.parameters : { ...selection.parameters, time: new Date(time).toISOString() }, ...validity,
            ...(point ? { fields: point.status === 'value' ? point.fields : [{ label: source.title, value: 'No data at this location.' }] } : {}),
          } };
        },
        async inspect(request: OverlayInspectionRequest): Promise<OverlayInspection> {
          if (!displayed) return { status: 'unavailable', fields: [] };

          return inspectPoint(displayed.resolved, request.coordinate, request, displayed.time, displayed.rasterId);
        },
        metadata: async request => {
          if (request.includeLegends === false) return { status: 'ready', title: source.title, legends: [] };
          const { url, layer, rule } = await resolveNoaaRaster(source, client, parameters, selection, request);
          const legendUrl = layer === undefined ? `${url}/legend?f=json${rule ? `&renderingRule=${encodeURIComponent(renderingRule(rule))}` : ''}` : `${url}/legend?f=json`;
          const result = await client.json(legendUrl, selection.cachePolicy, request.signal, request.forceRefresh);
          const layers = arrayOf(isLegendLayer)(result.layers) ? result.layers : [];
          const entries = layers.find(candidate => layer === undefined || candidate.layerId === layer)?.legend;
          const legends: OverlayLegend[] = [];

          if (entries?.length) {
            const sourceLabels = entries.map(entry => entry.label);
            const snowLabels = noaaSnowLegendLabels(source.id, sourceLabels, displayUnits(selection));
            const labels = snowLabels ?? sourceLabels;

            const numeric = entries.map(entry => entry.label.trim() === '' ? NaN : Number(entry.label));
            const ramp = entries.length > 12 && numeric.every((value, index) => Number.isFinite(value) && (index === 0 || value > numeric[index - 1]));

            legends.push({ kind: ramp ? 'ramp' : 'categorical', title: source.title, ...(source.parentName && !snowLabels ? { unit: 'in' } : {}), entries: entries.map((entry, index) => {
              const label = labels[index] ?? entry.label;
              const swatch = blue && snowLabels && SNOW_BLUES[index - 1];

              return swatch ? { label, color: '#' + swatch.to.toString(16).padStart(6, '0') } : { label, url: `data:${entry.contentType};base64,${entry.imageData}` };
            }) });
          }

          return { status: 'ready', title: source.title, legends };
        },
      };
    },
  };
}

interface ResolvedNoaaRaster { readonly url: string; readonly layer?: number; readonly rule?: string; readonly metadata: ArcGisLayer; }

async function resolveNoaaRaster(source: RasterCatalog, client: NoaaOverlayClient, parameters: OverlayParameterDefinition[], selection: OverlaySelection, request: OverlayLoadRequest): Promise<ResolvedNoaaRaster> {
  const read = (url: string) => client.json(url, selection.cachePolicy, request.signal, request.forceRefresh);
  let url = source.url;

  if (source.selects === 'air-service') {
    const services = readNoaaAirServices(await read(`${url}?f=json`), url);

    noaaParameterChoices(parameters, services, SELECTION_DEFAULTS['air-service']);
    const matches = services.filter(service => service.selection.product === selection.parameters.product && service.selection.averaging === selection.parameters.averaging && service.corrected === selection.parameters.biasCorrection);

    if (matches.length !== 1) throw new Error('This air-quality product, averaging, and bias-correction combination is unavailable.');
    url = matches[0].url;
  }

  if (source.url.endsWith('/MapServer')) {
    const layers = readNoaaLayers(await read(`${url}/layers?f=json`));

    if (source.selects === 'winter-day') noaaParameterChoices(parameters, noaaWinterDays(layers), SELECTION_DEFAULTS['winter-day']);
    const parent = source.parentName ?? `WWO Day ${scalarToString(selection.parameters.day).replace(/^day-/, '')}`;
    const layer = selectNoaaRaster(layers, parent);

    return { url, layer: layer.id, metadata: layer };
  }

  const metadata = await read(`${url}?f=json`);

  if (!isRasterMetadata(metadata) || !metadata.rasterFunctionInfos.length) throw new Error('NOAA did not advertise imagery rendering functions.');
  let rule: string | undefined;

  if (source.selects === 'accumulation-period') {
    const periods = noaaPrecipitationPeriods(metadata);

    noaaParameterChoices(parameters, periods, SELECTION_DEFAULTS['accumulation-period']);
    const matches = periods.filter(period => period.selection.period === selection.parameters.period);

    if (matches.length !== 1) throw new Error('The selected NOAA accumulation period is unavailable.');
    rule = matches[0].name;
  } else {
    rule = metadata.rasterFunctionInfos[0].name;
    if (rule === 'None') rule = undefined;
  }

  return { url, metadata, rule };
}

interface ForecastRaster { readonly time: number; readonly rasterId: number; readonly validity: Pick<OverlayMetadata, 'validFrom' | 'validTo' | 'issuedAt'>; }

async function selectForecastRaster({ url, metadata }: ResolvedNoaaRaster, client: NoaaOverlayClient, selection: OverlaySelection, request: OverlayLoadRequest, spatial: SpatialSelection, temporal: TemporalSelection | undefined): Promise<ForecastRaster> {
  const field = metadata.timeInfo?.startTimeField;
  const identity = metadata.objectIdField ?? metadata.objectIdFieldName ?? metadata.fields?.find(field => field.type === 'esriFieldTypeOID')?.name;

  if (!identity) throw new Error('Missing forecast raster ID field.');
  if (!metadata.allowedMosaicMethods?.split(',').includes('LockRaster')) throw new Error('LockRaster missing from forecast metadata.');

  if (!field || !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(field)) throw new Error('NOAA did not advertise a forecast-time field.');
  const records: Array<{ attributes: Record<string, unknown> }> = [];
  const identities = new Set<unknown>();
  const limit = recordLimit(metadata.maxRecordCount);

  for (let offset = 0; ; offset += limit) {
    const data = await client.json(`${url}/query?${new URLSearchParams({ f: 'json', where: '1=1', outFields: '*', returnGeometry: 'false', resultOffset: String(offset), resultRecordCount: String(limit), orderByFields: identity, ...spatialQuery(spatial) })}`, selection.cachePolicy, request.signal, request.forceRefresh);

    if (!isForecastPage(data.features)) throw new Error('Missing or invalid forecast features.');
    if (!data.features.length && data.exceededTransferLimit) throw new Error('Empty forecast page with more results indicated.');

    for (const feature of data.features) {
      const id = feature.attributes[identity];

      if (id !== undefined && identities.has(id)) throw new Error('NOAA did not advance forecast catalog paging.');
      if (id !== undefined) identities.add(id);
    }

    records.push(...data.features);
    if (!data.exceededTransferLimit) break;
  }

  const requested = selection.parameters.time === 'latest' ? Date.now() : Date.parse(scalarToString(selection.parameters.time));
  const rows = records.map(feature => feature.attributes).filter(row => typeof row[field] === 'number').sort((a, b) => Number(a[field]) - Number(b[field]) || Number(a.idp_issueddate ?? 0) - Number(b.idp_issueddate ?? 0));
  const forecastHour = selection.parameters.forecastHour;
  const selected = temporal ? rows.filter(row => matchesTime(Number(row[field]), Number(row[metadata.timeInfo?.endTimeField ?? field]), temporal)).reverse()[0]
    : forecastHour !== undefined ? rows.filter(row => row.idp_fcst_hour === forecastHour).sort((a, b) => Number(b.idp_issueddate ?? 0) - Number(a.idp_issueddate ?? 0))[0]
    : [...rows].reverse().find(row => Number(row[field]) <= requested && Number(row[metadata.timeInfo?.endTimeField ?? field]) >= requested)
    ?? (selection.parameters.time === 'latest' ? rows.filter(row => Number(row[field]) === Number(rows.find(row => Number(row[field]) >= requested)?.[field])).reverse()[0] : undefined);

  if (!selected) throw new Error('The requested forecast validity is unavailable.');
  const time = Number(selected[field]);
  const rasterId = Number(selected[identity]);

  if (!Number.isSafeInteger(rasterId)) throw new Error('The selected NOAA forecast has no valid raster identity.');

  return { time, rasterId, validity: { validFrom: new Date(time).toISOString(), ...(typeof selected[metadata.timeInfo?.endTimeField ?? ''] === 'number' ? { validTo: new Date(Number(selected[metadata.timeInfo?.endTimeField ?? ''])).toISOString() } : {}), ...(typeof selected.idp_issueddate === 'number' ? { issuedAt: new Date(selected.idp_issueddate).toISOString() } : {}) } };
}
