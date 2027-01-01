import type { OverlayParameterDefinition, OverlayChoice, OverlayParameters } from 'places-shared/overlay';
import type { ArcGisLayer } from './ArcGisOverlay';
import { labeledChoices } from './NoaaOverlayShared';

export interface NoaaVectorSource {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly family: 'fire' | 'wssi' | 'wssi-probability' | 'winter-probability' | 'product';
  readonly defaults: Readonly<Record<string, string>>;
  readonly validity?: true;
  readonly forecastHour?: true;
  readonly inchLegend?: true;
}
export type NoaaLayer = ArcGisLayer & { id: number; name: string };
export interface NoaaVariant { readonly layer: NoaaLayer; readonly selection: Readonly<Record<string, string>>; }

export const NOAA_VECTOR_SOURCES: readonly NoaaVectorSource[] = [
  { id: "noaa-fire-weather-environment", title: "Fire weather", url: "https://mapservices.weather.noaa.gov/vector/rest/services/fire_weather/SPC_firewx/MapServer", family: "fire", validity: true, defaults: {"day": "day-1", "product": "wind-low-humidity"} },
  { id: "noaa-precipitation-forecast-environment", title: "Forecast precipitation", url: "https://mapservices.weather.noaa.gov/vector/rest/services/precip/wpc_qpf/MapServer", family: "product", validity: true, inchLegend: true, defaults: {"product": "qpf-24-hour-day-1"} },
  { id: "noaa-wssi-environment", title: "Winter storm severity", url: "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/wpc_wssi/MapServer", family: "wssi", validity: true, defaults: {"product": "overall-impact", "day": "day-1"} },
  { id: "noaa-wssi-probability-environment", title: "Winter storm impact probability", url: "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/wpc_wssi_p/MapServer", family: "wssi-probability", validity: true, forecastHour: true, defaults: {"product": "overall-winter-storms", "threshold": "wwa"} },
  { id: "noaa-winter-precipitation-probability-environment", title: "Snow and ice probability", url: "https://mapservices.weather.noaa.gov/vector/rest/services/precip/wpc_prob_winter_precip/MapServer", family: "winter-probability", validity: true, defaults: {"day": "day-1", "threshold": "at-least-4-inches-of-snow"} },
  { id: "noaa-climate-6-10-day-environment", title: "6-10 day climate outlook", url: "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/cpc_6_10_day_outlk/MapServer", family: "product", validity: true, defaults: {"product": "cpc-6-10-day-temperature-outlook"} },
  { id: "noaa-climate-8-14-day-environment", title: "8-14 day climate outlook", url: "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/cpc_8_14_day_outlk/MapServer", family: "product", validity: true, defaults: {"product": "cpc-8-14-day-temperature-outlook"} },
  { id: "noaa-climate-monthly-precipitation-environment", title: "Monthly precipitation outlook", url: "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/cpc_mthly_precip_outlk/MapServer", family: "product", defaults: {"product": "monthly-precipitation-outlook"} },
  { id: "noaa-climate-monthly-temperature-environment", title: "Monthly temperature outlook", url: "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/cpc_mthly_temp_outlk/MapServer", family: "product", defaults: {"product": "monthly-temperature-outlook"} },
  { id: "noaa-climate-seasonal-precipitation-environment", title: "Seasonal precipitation outlook", url: "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/cpc_sea_precip_outlk/MapServer", family: "product", defaults: {"product": "lead-1"} },
  { id: "noaa-climate-seasonal-temperature-environment", title: "Seasonal temperature outlook", url: "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/cpc_sea_temp_outlk/MapServer", family: "product", defaults: {"product": "lead-1"} },
  { id: "noaa-drought-outlook-environment", title: "Drought outlook", url: "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/cpc_drought_outlk/MapServer", family: "product", defaults: {"product": "monthly-drought-outlook-for-us-and-puerto-rico"} },
  { id: "noaa-flood-outlook-environment", title: "Long-range flood outlook", url: "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/long_range_flood_outlook/MapServer", family: "product", defaults: {"product": "long-range-flood-outlook-3-months-5-percent"} },
  { id: "noaa-significant-river-flood-outlook-environment", title: "Significant river-flood outlook", url: "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/sig_riv_fld_outlk/MapServer", family: "product", validity: true, defaults: {"product": "flood-outlook"} },
];

export function noaaSlug(value: string): string { return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

export function readNoaaLayers(data: unknown): NoaaLayer[] {
  if (!data || typeof data !== 'object' || !('layers' in data) || !Array.isArray(data.layers)) throw new Error('NOAA did not supply a layer catalog.');
  const identities = new Set<number>();
  const isLayer = (layer: Partial<ArcGisLayer> | null): layer is NoaaLayer => typeof layer?.id === 'number' && Number.isSafeInteger(layer.id) && layer.id >= 0 && typeof layer.name === 'string';

  return data.layers.map((layer: Partial<ArcGisLayer> | null) => {
    if (!isLayer(layer) || identities.has(layer.id)) throw new Error('NOAA returned an invalid layer catalog.');
    identities.add(layer.id);

    return layer;
  });
}

export function noaaVectorVariants(source: NoaaVectorSource, layers: readonly NoaaLayer[]): NoaaVariant[] {
  return layers.flatMap(layer => {
    if (layer.type !== 'Feature Layer' || !layer.geometryType || !layer.capabilities?.split(',').includes('Query') || !layer.name) return [];
    const name = noaaSlug(layer.name);
    let selection: Record<string, string>;

    switch (source.family) {
      case 'fire': {
        const match = /^day-(\d+)-(outlook(?:-dry-thunderstorm)?|dry-thunderstorm|winds-and-low-humidity)$/.exec(name);

        if (!match) return [];
        selection = { day: `day-${match[1]}`, product: match[2].includes('dry-thunderstorm') ? 'dry-thunderstorm' : 'wind-low-humidity' };
        break;
      }
      case 'wssi': {
        const match = /^(.+)-days?-(\d+(?:-\d+)?)$/.exec(name);

        if (!match) return [];
        selection = { product: match[1], day: `day-${match[2]}` };
        break;
      }
      case 'wssi-probability': {
        const match = /^(.+)-([^-]+)-impacts$/.exec(name);

        if (!match) return [];
        selection = { product: match[1], threshold: match[2] };
        break;
      }
      case 'winter-probability': {
        const match = /^day-(\d+)-probability-of-(.+)$/.exec(name);

        if (!match) return [];
        selection = { day: `day-${match[1]}`, threshold: match[2] };
        break;
      }
      case 'product': selection = { product: name };
    }

    return [{ layer, selection }];
  });
}

export function selectNoaaVariant(variants: readonly NoaaVariant[], parameters: OverlayParameters): NoaaVariant {
  const matches = variants.filter(variant => Object.entries(variant.selection).every(([key, value]) => parameters[key] === value));

  if (matches.length !== 1) throw new Error(matches.length ? 'The NOAA product selection is ambiguous.' : 'The selected NOAA product combination is unavailable.');

  return matches[0];
}

export function noaaParameterChoices(parameters: OverlayParameterDefinition[], variants: readonly { selection: Readonly<Record<string, string>> }[], defaults: Readonly<Record<string, string>>): void {
  for (const [key, defaultValue] of Object.entries(defaults)) {
    const choices: OverlayChoice[] = [];

    for (const variant of variants) {
      const id = variant.selection[key];

      if (id === undefined || choices.some(choice => choice.id === id)) continue;
      const alternatives = variants.filter(candidate => candidate.selection[key] === id);
      const when = Object.fromEntries(Object.keys(defaults).filter(axis => axis !== key).map(axis => [axis, [...new Set(alternatives.map(candidate => candidate.selection[axis]))]]));

      choices.push({ ...labeledChoices([id])[0], ...(Object.keys(when).length ? { when } : {}) });
    }

    const index = parameters.findIndex(parameter => parameter.key === key);
    const definition: OverlayParameterDefinition = { key, label: index < 0 ? key : parameters[index].label, type: 'choice', choices, allowCustom: true, defaultValue };

    if (index < 0) parameters.push(definition);
    else parameters[index] = definition;
  }
}

export function selectNoaaRaster(layers: readonly NoaaLayer[], parentName: string): NoaaLayer {
  const matches = layers.filter(layer => layer.type === 'Raster Layer' && layer.parentLayer?.name === parentName && layer.capabilities?.split(',').includes('Map'));

  if (matches.length !== 1) throw new Error(matches.length ? 'The NOAA imagery selection is ambiguous.' : 'The selected NOAA imagery is unavailable.');

  return matches[0];
}

export interface NoaaAirService { readonly url: string; readonly selection: Readonly<Record<string, string>>; readonly corrected: boolean; }

export function noaaPrecipitationPeriods(metadata: ArcGisLayer): Array<{ name: string; selection: Readonly<Record<string, string>> }> {
  return metadata.rasterFunctionInfos?.flatMap(info => {
    const match = /^rft_(\d+)hr$/.exec(info.name);

    return match ? [{ name: info.name, selection: { period: `${Number(match[1])}h` } }] : [];
  }) ?? [];
}

export function noaaWinterDays(layers: readonly ArcGisLayer[]): Array<{ selection: Readonly<Record<string, string>> }> {
  return layers.flatMap(layer => {
    const day = layer.type === 'Raster Layer' && /^WWO Day (\d+)$/.exec(layer.parentLayer?.name ?? '');

    return day ? [{ selection: { day: `day-${day[1]}` } }] : [];
  });
}

export function readNoaaAirServices(data: unknown, root: string): NoaaAirService[] {
  if (!data || typeof data !== 'object' || !('services' in data) || !Array.isArray(data.services)) throw new Error('NOAA did not supply an air-quality service catalog.');

  return data.services.flatMap((service: { name?: string; type?: string }): NoaaAirService[] => {
    if (service.type !== 'ImageServer' || !service.name?.startsWith('air_quality/')) return [];
    const name = service.name.slice('air_quality/'.length);
    const particles = /^ndgd_([am])pm25_hr(\d+)(_bc)?$/.exec(name);
    const ozone = /^ndgd_ozone_(\d+)hr_(avg|max)_time(_bc)?$/.exec(name);
    const aerosol = /^ndgd_(smoke|dust)_(sfc|vert)(?:_(\d+)hr_avg)?_time$/.exec(name);
    let selection: Record<string, string>;
    let corrected = false;

    if (particles) {
      selection = { product: particles[1] === 'a' ? 'pm25-average' : 'pm25-maximum', averaging: `${Number(particles[2])}h` };
      corrected = Boolean(particles[3]);
    } else if (ozone) {
      selection = { product: ozone[2] === 'avg' ? 'ozone-average' : 'ozone-maximum', averaging: `${Number(ozone[1])}h` };
      corrected = Boolean(ozone[3]);
    } else if (aerosol) {
      selection = { product: `${aerosol[1]}-${aerosol[2] === 'sfc' ? 'surface' : 'column'}`, averaging: aerosol[3] ? `${Number(aerosol[3])}h` : 'instantaneous' };
    } else return [];

    return [{ url: `${root}/${name}/ImageServer`, selection, corrected }];
  });
}
