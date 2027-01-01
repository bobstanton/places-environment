import type { ManagedOverlayPreset, OverlayLoadRequest, OverlayParameterDefinition, OverlaySelection } from 'places-shared/overlay';
import { scalarToString } from 'places-shared/utils';
import { parseNamedCoordinate } from 'places-shared/geo';
import { DISPLAY_UNITS, displayUnits } from './NoaaOverlaySelection';
import type { NoaaOverlayClient } from './NoaaOverlayClient';
import { readNoaaGrid, type GridQuantity } from './NoaaGridImage';
import { NOAA_ATTRIBUTION, labeledChoices, tokenDate, utcHourToken } from './NoaaOverlayShared';

const archive = 'https://www.nohrsc.noaa.gov/snowfall/data/';
const portal = 'https://www.wpc.ncep.noaa.gov/Prob_Precip/';
const hour = 3_600_000;
const regions: Record<string, string> = { conus: 'co', alaska: 'ak', hawaii: 'hi', 'puerto-rico': 'pr' };
const scenarios: Record<string, string> = { expected: 'ipndfd', 'low-end': 'ip0p10', '25th-percentile': 'ip0p25', median: 'ip0p50', '75th-percentile': 'ip0p75', 'high-end': 'ip0p90' };
const forecastProducts = [
  { id: 'noaa-snowfall-forecast-environment', title: 'Forecast snowfall', code: 'pw', quantity: 'snow', thresholds: [0.1, 1, 2, 4, 6, 8, 12, 18] },
  { id: 'noaa-ice-accumulation-forecast-environment', title: 'Forecast ice accumulation', code: 'pz', quantity: 'ice', thresholds: [0.01, 0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5] },
  { id: 'noaa-liquid-precipitation-forecast-environment', title: 'Forecast liquid-equivalent precipitation', code: 'pp', quantity: 'liquid', thresholds: [0.01, 0.1, 0.25, 0.5, 1, 2, 3, 4, 6, 8, 12] },
] as const;

function choice(key: string, label: string, values: readonly string[], defaultValue = values[0]): OverlayParameterDefinition {
  return { key, label, type: 'choice', defaultValue, choices: labeledChoices(values) };
}

const time: OverlayParameterDefinition = { key: 'time', label: 'Period ending (UTC)', type: 'timestamp', defaultValue: 'latest' };
const location: OverlayParameterDefinition = { key: 'location', label: 'Point to sample', examples: ['41.408, -75.662'], type: 'string' };

interface GridFile { url: string; validFrom: string; validTo: string; issuedAt?: string; quantity: GridQuantity; }
type Catalog = (url: string) => Promise<string>;
type PickGrid = (selection: OverlaySelection, catalog: Catalog) => Promise<GridFile>;

function stamp(iso: string): string {
  const date = new Date(iso);

  if (!Number.isFinite(date.getTime()) || date.getTime() % hour !== 0) throw new Error('Select a whole UTC hour for the NOAA grid.');

  return utcHourToken(date);
}

function instant(token: string): string {
  return new Date(`${tokenDate(token)}T${token.slice(8, 10)}:00:00Z`).toISOString();
}

function files(html: string): string[] {
  return Array.from(html.matchAll(/href="([\w.-]+)"/gi), match => match[1]);
}

async function observed(selection: OverlaySelection, catalog: Catalog): Promise<GridFile> {
  const period = scalarToString(selection.parameters.period);
  const end = scalarToString(selection.parameters.time);
  const seasonal = period === 'season';
  const requested = end === 'latest' ? undefined : stamp(end);
  let token = requested;
  let seasonStart: string | undefined;

  if (!requested || seasonal) {
    const months = requested ? [requested.slice(0, 6)] :
      Array.from((await catalog(archive)).matchAll(/href="(\d{6})\/"/g), match => match[1]).sort().reverse();
    const prefix = seasonal ? 'sfav2_CONUS_??????????_to_' : `sfav2_CONUS_${  period  }_`;
    const filenamePattern = seasonal ? /^sfav2_CONUS_(\d{10})_to_(\d{10})\.tif$/ :
      new RegExp(`^sfav2_CONUS_${  period  }_(\\d{10})[.]tif$`);

    for (const month of months) {
      const filter = encodeURIComponent(`${prefix + (requested ?? '*')  }.tif`);
      const names = files(await catalog(`${archive + month  }/?P=${  filter}`));
      const matches = names.flatMap(name => {
        const match = filenamePattern.exec(name);

        return match ? [{ end: seasonal ? match[2] : match[1], start: seasonal ? match[1] : undefined }] : [];
      }).filter(match => !requested || match.end === requested).sort((a, b) => b.end.localeCompare(a.end));

      if (matches.length) {
        token = matches[0].end;
        seasonStart = matches[0].start;
        break;
      }
    }
  }

  if (!token || (seasonal && !seasonStart)) throw new Error('NOAA has no published snowfall grid for the selected period.');
  const validTo = instant(token);
  const validFrom = seasonStart ? instant(seasonStart) : new Date(Date.parse(validTo) - Number.parseInt(period) * hour).toISOString();
  const prefix = seasonStart ? `${seasonStart  }_to` : period;

  return { url: `${archive + token.slice(0, 6)  }/sfav2_CONUS_${  prefix  }_${  token  }.tif`, quantity: 'snow', validFrom, validTo };
}

function forecast(product: typeof forecastProducts[number]): PickGrid {
  return async ({ parameters }, catalog) => {
    const region = regions[scalarToString(parameters.region)];
    const cycle = parameters.cycle === 'latest'
      ? /\bwindow\.cycle\s*=\s*['"](\d{10})['"]/.exec(await catalog(`${portal  }current_cycle_${  region  }.js`))?.[1]
      : stamp(scalarToString(parameters.cycle));

    if (!cycle) throw new Error('NOAA has not published a forecast cycle for this region.');
    const period = scalarToString(parameters.period).replace(/h$/, '').padStart(2, '0');
    const statistic = scalarToString(parameters.statistic);
    const threshold = Number(statistic.replace(/^at-least-/, '').replace(/-in$/, ''));
    const probability = statistic.startsWith('at-least-');
    const code = probability ? `ige${  threshold.toFixed(threshold >= 10 ? 1 : 2).replace('.', 'p')}` : scenarios[statistic];
    const directory = `${portal  }hourly-data/${  region  }/${  cycle  }/geotiff/`;
    const prefix = `ppp_ndfd_${  region  }_${  product.code  }${period  }${code  }_${  cycle  }f`;
    const issuedAt = instant(cycle);
    const issue = Date.parse(issuedAt);
    const requestedEnd = parameters.time === 'latest' ? undefined : Date.parse(instant(stamp(scalarToString(parameters.time))));
    const entries = files(await catalog(`${directory  }?P=${  prefix  }*.geotiff`)).flatMap(name => {
      if (!name.startsWith(prefix)) return [];
      const match = /^(\d{3})\.geotiff$/.exec(name.slice(prefix.length));

      return match ? [{ name, end: issue + Number(match[1]) * hour }] : [];
    }).sort((a, b) => a.end - b.end);
    const file = requestedEnd === undefined ? entries.find(entry => parameters.cycle !== 'latest' || entry.end >= Date.now()) : entries.find(entry => entry.end === requestedEnd);

    if (!file) throw new Error('NOAA has no forecast grid for this cycle, validity, accumulation and statistic.');

    return { url: directory + file.name, quantity: probability ? 'probability' : product.quantity, issuedAt,
      validTo: new Date(file.end).toISOString(), validFrom: new Date(file.end - Number(period) * hour).toISOString() };
  };
}

function preset(client: NoaaOverlayClient, id: string, title: string, parameters: OverlayParameterDefinition[], pick: PickGrid): ManagedOverlayPreset {
  return { id, kind: 'managed', provider: 'environment', description: title, parameters: [...parameters, time, location, DISPLAY_UNITS], create(selection) {
    const point = selection.parameters.location === undefined ? undefined : parseNamedCoordinate(selection.parameters.location);

    if (selection.parameters.location !== undefined && !point) throw new Error('Invalid sampling location. Expected latitude, longitude.');
    let grid: Awaited<ReturnType<typeof readNoaaGrid>> | undefined;

    return { initial: [], async load(request: OverlayLoadRequest) {
      const { signal, forceRefresh } = request;
      const file = await pick(selection, url => client.text(url, selection.cachePolicy, signal, forceRefresh));
      const bytes = await client.grid(file.url, selection.cachePolicy, signal, forceRefresh);
      const statistic = scalarToString(selection.parameters.statistic).replace(/-/g, ' ');
      const label = statistic ? `${title  }, ${  statistic}` : title;
      const current = await readNoaaGrid(bytes, id, label, file.quantity, displayUnits(selection), signal);
      const end = `${file.validTo.slice(0, 16).replace('T', ' ')  } UTC`;
      const legend = { ...current.legend, title: `${label  }, ${  scalarToString(selection.parameters.period)  } ending ${  end}` };
      const sample = point ? await current.inspect(point, signal) : undefined;

      signal.throwIfAborted();
      grid = current;

      return { outputs: [{ id: 'grid', content: grid.content, boundsPolicy: 'exclude' }],
        metadata: { status: 'ready', title, attribution: NOAA_ATTRIBUTION, validFrom: file.validFrom, validTo: file.validTo,
          ...(file.issuedAt ? { issuedAt: file.issuedAt } : { observedAt: file.validTo }), requested: selection.parameters,
          resolved: { ...selection.parameters, time: file.validTo, ...(file.issuedAt ? { cycle: file.issuedAt } : {}) }, legends: [legend],
          fields: sample?.status === 'no-data' ? [{ label: title, value: 'No data at this location.' }] : sample?.fields } };
    }, inspect: request => grid ? grid.inspect(request.coordinate, request.signal) : Promise.resolve({ status: 'unavailable', fields: [] }) };
  } };
}

export function noaaPrecipitationGrids(client: NoaaOverlayClient): ManagedOverlayPreset[] {
  return [preset(client, 'noaa-snowfall-observed-environment', 'Analyzed snowfall', [choice('period', 'Accumulation', ['6h', '24h', '48h', '72h', 'season'], '24h')], observed),
    ...forecastProducts.map(product => preset(client, product.id, product.title, [
      choice('region', 'Region', product.quantity === 'liquid' ? Object.keys(regions) : ['conus', 'alaska']),
      choice('period', 'Accumulation', ['6h', '12h', '24h', '36h', '48h', '60h', '66h', '72h'], '24h'),
      choice('statistic', 'Statistic', [...Object.keys(scenarios), ...product.thresholds.map(n => `at-least-${  n  }-in`)]),
      { key: 'cycle', label: 'Forecast issue (UTC)', type: 'timestamp', defaultValue: 'latest' },
    ], forecast(product)))];
}
