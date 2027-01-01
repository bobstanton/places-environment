import type { Feature, Point } from 'geojson';
import { scalarToString } from 'places-shared/utils';
import type { ManagedOverlayPreset } from 'places-shared/overlay';
import { DISPLAY_UNITS, displayUnits } from './NoaaOverlaySelection';
import type { NoaaOverlayClient } from './NoaaOverlayClient';
import { labeledChoices, utcHourToken } from './NoaaOverlayShared';

const root = 'https://www.nohrsc.noaa.gov/nsa/';
const regions = ['National', 'Allegheny_Front', 'Central_Rockies', 'Eastern_Coastal', 'Great_Basin', 'Intermountains', 'Midwest', 'Northern_Great_Lakes', 'Northern_Rockies', 'Northeast', 'Northwest', 'Southern_Appalachia', 'Southern_Great_Lakes', 'Sierra_Nevada', 'South', 'Southwest', 'Upper_Midwest', 'Western_Coastal', 'Western_Plains'];
const elements: Record<string, string> = { snowfall: 'snowfall', 'snow-depth': 'snowdepth', 'snow-water-equivalent': 'swe' };

function reportFeatures(text: string, measuredOnly: boolean): Feature<Point>[] {
  const lines = text.split(/\r?\n/);
  const header = lines.findIndex(line => line.startsWith('Station_Id|'));

  if (header < 0) throw new Error('NOAA did not return a station report table.');
  const fields = lines[header].split('|');
  const features: Feature<Point>[] = [];

  for (const line of lines.slice(header + 1)) {
    if (!line.trim()) continue;
    const values = line.split('|');
    const read = (key: string) => values[fields.indexOf(key)]?.trim();
    const lat = read('Latitude'); const lon = read('Longitude'); const amount = read('Amount');

    if (!lat || !lon || !amount) continue;
    const coords = [Number(lon), Number(lat)];

    if (!coords.every(Number.isFinite) || Math.abs(coords[0]) > 180 || Math.abs(coords[1]) > 90 || !Number.isFinite(Number(amount))) continue;
    if (measuredOnly && Number(amount) === 0) continue;
    const duration = read('Duration');

    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: coords }, properties: {
      name: read('Name'), station: read('Station_Id'), source: 'Measured at station', element: read('Physical_Element'), amount: Number(amount),
      units: read('Amount_Units') || read('Units'), 'Reported (UTC)': read('DateTime_Report(UTC)'),
      ...(duration ? { duration: `${duration  } ${  read('Duration_Units')}` } : {}), elevation: read('Elevation'), zip: read('Zip_Code'),
    } });
  }

  return features;
}

export function noaaSnowReports(client: NoaaOverlayClient): ManagedOverlayPreset {
  const id = 'noaa-snow-station-reports-environment';

  return { kind: 'managed', provider: 'environment', id, description: 'Snow station reports (measured)', parameters: [
    { key: 'product', label: 'Reported measurement', type: 'choice', choices: labeledChoices(Object.keys(elements)), defaultValue: 'snowfall' },
    { key: 'region', label: 'NOHRSC region', type: 'choice', choices: labeledChoices(regions, '_'), defaultValue: 'National' },
    { key: 'time', label: 'Report period ending (UTC)', description: 'Report period ending at 00, 06, 12, or 18 UTC', type: 'timestamp', defaultValue: 'latest' },
    DISPLAY_UNITS,
    { key: 'nonzeroOnly', label: 'Hide zero reports', type: 'boolean', defaultValue: false },
  ], create(selection) {
    const { time, nonzeroOnly } = selection.parameters;
    const product = scalarToString(selection.parameters.product);
    const region = scalarToString(selection.parameters.region);
    const element = elements[product]; const units = displayUnits(selection) === 'metric' ? 'm' : 'e';

    return { initial: [], async load({ signal, forceRefresh }) {
      const read = (url: string) => client.text(url, selection.cachePolicy, signal, forceRefresh);
      let end: Date;

      if (time === 'latest') {
        const page = await read(`${root  }?region=${  region}`);
        const href = /href="(?:\/nsa\/)?reports\.html\?([^"]+)"/i.exec(page)?.[1];
        const query = new URLSearchParams(href?.replace(/&amp;/g, '&'));

        if (!['dy', 'dm', 'dd'].every(key => /^\d+$/.test(query.get(key) ?? ''))) throw new Error('NOAA did not advertise a station report date.');
        end = new Date(Date.UTC(Number(query.get('dy')), Number(query.get('dm')) - 1, Number(query.get('dd')), 12));
      } else end = new Date(scalarToString(time));
      if (end.getTime() % (6 * 3600_000) !== 0) throw new Error('Choose a station report ending at 00, 06, 12 or 18 UTC.');
      const token = utcHourToken(end);
      const url = `${root  }discussions_text/${  region  }/${  element  }/${  token.slice(0, 6)  }/${  element  }_${  token  }_${  units  }.txt`;
      const features = reportFeatures(await read(url), nonzeroOnly === true);

      return { outputs: [{ id: 'stations', boundsPolicy: 'exclude', content: { type: 'geojson', source: id, geojson: { type: 'FeatureCollection', features } } }],
        metadata: { title: `Measured ${product.replace(/-/g, ' ')} at stations`, status: features.length ? 'ready' : 'empty', validTo: end.toISOString(),
          attribution: 'NOAA / NOHRSC, provisional station reports', requested: selection.parameters, resolved: { ...selection.parameters, time: end.toISOString() } } };
    } };
  } };
}
