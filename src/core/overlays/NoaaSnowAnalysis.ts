import { unzipSync, strFromU8 } from 'fflate';
import type { ImageOverlayBounds, ManagedOverlayPreset, OverlayOutput } from 'places-shared/overlay';
import { createElement, scalarToString } from 'places-shared/utils';
import type { NoaaOverlayClient } from './NoaaOverlayClient';
import { labeledChoices, latitudeToMercatorY, mercatorYToLatitude, tokenDate } from './NoaaOverlayShared';

const root = 'https://www.nohrsc.noaa.gov';
const products: Record<string, string> = {
  'snow-precipitation': 'ruc_snow_precip_24hr', 'non-snow-precipitation': 'ruc_nonsnow_precip_24hr',
  'snow-depth': 'nsm_depth', 'snow-water-equivalent': 'nsm_swe', 'water-equivalent-change': 'nsm_swe_change_24hr',
  'snowpack-temperature': 'nsm_ave_temp_24hr', 'snowmelt': 'nsm_melt_24hr', 'surface-sublimation': 'nsm_surface_sub_24hr',
  'blowing-snow-sublimation': 'nsm_blowing_snow_sub_24hr', 'snow-density': 'nsm_density', 'snow-cover': 'nsm_sc',
};

interface Tile { id: string; url: string; bounds: ImageOverlayBounds; }

function imageUrl(node: Element, prefix: string): string | undefined {
  const href = node.querySelector('Icon > href')?.textContent?.trim();

  if (!href) return;
  const url = new URL(href, root);

  url.pathname = url.pathname.replace(/\/{2,}/g, '/');
  if (url.origin === root && url.pathname.startsWith(prefix) && url.pathname.endsWith('.png')) return url.href;
}

function readSnowArchive(buffer: ArrayBuffer, day: string, product: string) {
  const contents = unzipSync(new Uint8Array(buffer), { filter: f => f.name.endsWith('.kml') && f.originalSize < 8_000_000 });
  const kml = Object.values(contents)[0];

  if (!kml) throw new Error('NOAA supplied no snow analysis map in the archive.');
  const xml = new DOMParser().parseFromString(strFromU8(kml), 'application/xml');
  const prefix = `/snow_model/GE/${  day  }/${  product  }/`;
  const tiles: Tile[] = [];
  let legend: string | undefined;

  for (const overlay of xml.querySelectorAll('GroundOverlay')) {
    const url = imageUrl(overlay, prefix);

    if (!url) continue;
    const box = overlay.querySelector('LatLonBox');
    const [west, south, east, north] = ['west', 'south', 'east', 'north'].map(k => Number.parseFloat(box?.querySelector(k)?.textContent ?? ''));

    if (![west, south, east, north].every(Number.isFinite) || east <= west || north <= south) throw new Error('Invalid georeferencing in the NOAA archive.');
    tiles.push({ id: url.split('/').pop()!, url, bounds: { swLat: south, swLng: west, neLat: north, neLng: east } });

    if (!legend) {
      const key = `/snow_model/GE/${  product  }_`;

      for (const node of overlay.parentElement?.querySelectorAll('ScreenOverlay') ?? []) {
        const candidate = imageUrl(node, key);

        if (candidate) { legend = candidate; break; }
      }
    }
  }

  if (!tiles.length) throw new Error('NOAA did not publish this field for the selected date.');

  return { tiles, legend };
}

async function projectTile(bytes: ArrayBuffer, bounds: ImageOverlayBounds): Promise<string> {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));

  try {
    const canvas = createElement(null, 'canvas');

    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');

    if (!ctx) throw new Error('Could not draw the NOAA analysis tile.');
    const top = latitudeToMercatorY(bounds.neLat); const bottom = latitudeToMercatorY(bounds.swLat);

    for (let y = 0; y < canvas.height; y++) {
      const lat = mercatorYToLatitude(top + (bottom - top) * (y + 0.5) / canvas.height);
      const row = Math.min(bitmap.height - 1, Math.floor((bounds.neLat - lat) * bitmap.height / (bounds.neLat - bounds.swLat)));

      ctx.drawImage(bitmap, 0, row, bitmap.width, 1, 0, y, canvas.width, 1);
    }

    return canvas.toDataURL('image/png');
  } finally {
 bitmap.close(); 
}
}

export function noaaSnowAnalysis(client: NoaaOverlayClient): ManagedOverlayPreset {
  const id = 'noaa-national-snow-analysis-environment';

  return { kind: 'managed', provider: 'environment', id, description: 'National Snow Analyses', parameters: [
    { key: 'product', type: 'choice', label: 'Field', choices: labeledChoices(Object.keys(products)), defaultValue: 'snow-precipitation' },
    { key: 'date', type: 'string', label: 'Analysis date (UTC)', examples: ['2026-11-18'], defaultValue: 'latest' },
  ], create(selection) {
    const product = products[scalarToString(selection.parameters.product)];
    const date = scalarToString(selection.parameters.date);

    if (date !== 'latest' && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || !new Date(date).toISOString().startsWith(date))) throw new Error('Expected an analysis date as YYYY-MM-DD or latest.');
    const title = `National Snow Analyses, modeled ${  scalarToString(selection.parameters.product).replace(/-/g, ' ')}`;
    const images = new Map<string, string>();
    let archive: ReturnType<typeof readSnowArchive> | undefined;
    let loadedDay: string | undefined;

    return { initial: [], viewportDependent: true, async inspect({ coordinate }) {
      const tile = archive?.tiles.find(({ bounds }) => coordinate.latitude >= bounds.swLat && coordinate.latitude <= bounds.neLat &&
        coordinate.longitude >= bounds.swLng && coordinate.longitude <= bounds.neLng);

      if (!tile || !loadedDay) return { status: 'no-data', fields: [] };

      return { status: 'value', fields: [
        { label: 'Analysis date', value: tokenDate(loadedDay) },
        { label: 'Source', value: 'NOAA / NOHRSC (modeled)' },
        { label: 'Point value', value: 'Unavailable for this image.' },
      ] };
    }, async load({ signal, viewport, forceRefresh }) {
      const day = date === 'latest' ? (await client.text(`${root  }/earth/`, selection.cachePolicy, signal, forceRefresh))
        .match(/\/snow_model\/GE\/(\d{8})\/nohrsc_nsm_\1\d{2}\.kmz/)?.[1] : date.replace(/-/g, '');

      if (!day) throw new Error('NOAA has no published snow analysis date.');

      if (loadedDay !== day || forceRefresh || !archive) {
        const buffer = await client.grid(`${root  }/snow_model/GE/${  day  }/nohrsc_nsm_${  day  }05.kmz`, selection.cachePolicy, signal, forceRefresh);

        signal.throwIfAborted();
        archive = readSnowArchive(buffer, day, product); loadedDay = day; images.clear();
      }

      const visible = archive.tiles.filter(({ bounds: b }) => !viewport || viewport.bounds.some(([w,s,e,n]) => b.neLng > w && b.swLng < e && b.neLat > s && b.swLat < n));
      const outputs = await Promise.all(visible.map(async tile => {
        let url = images.get(tile.url);

        if (!url) {
          url = await projectTile(await client.grid(tile.url, selection.cachePolicy, signal, forceRefresh), tile.bounds);
          signal.throwIfAborted();
          images.set(tile.url, url);
        }

        return { id: tile.id, boundsPolicy: 'exclude', content: { type: 'image', renderBand: 'background', source: id, bounds: tile.bounds, url } } satisfies OverlayOutput;
      }));

      return { outputs, metadata: { title, status: outputs.length ? 'ready' : 'empty', attribution: 'NOAA / NOHRSC',
        observedAt: `${tokenDate(day)  }T05:00:00Z`,
        legends: archive.legend ? [{ kind: 'image', title, url: archive.legend, label: `${tokenDate(day)  }, NOAA, US units` }] : [] } };
    } };
  } };
}
