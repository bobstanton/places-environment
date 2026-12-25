import type { Coordinate } from 'places-shared/geo';
import type { OverlayInspection, OverlayLegend, ImageOverlay } from 'places-shared/overlay';
import type { UnitsSystem } from 'places-shared/units';
import { latitudeToMercatorY, longitudeToMercatorX, mercatorXToLongitude, mercatorYToLatitude, precipitationDisplay } from './NoaaOverlayShared';
import { createElement } from 'places-shared/utils';

export type GridQuantity = 'snow' | 'ice' | 'liquid' | 'probability';
const levels = {
  snow: [0.1, 1, 2, 4, 6, 8, 12, 18, 24, 36, 48, 72],
  ice: [0.01, 0.05, 0.1, 0.15, 0.25, 0.5, 0.75, 1],
  liquid: [0.01, 0.1, 0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 12],
  probability: [1, 10, 20, 30, 40, 50, 60, 70, 80, 90],
};
const palette = ['#bdd7e7', '#6baed6', '#3182bd', '#08519c', '#08306b', '#ffdc69', '#ffac39', '#fa781b', '#e03b16', '#a81327', '#680c35', '#490745'];

export async function readNoaaGrid(bytes: ArrayBuffer, source: string, title: string, quantity: GridQuantity, units: UnitsSystem, signal: AbortSignal) {
  const { fromArrayBuffer } = await import('./GeoTiffReader');
  const image = await (await fromArrayBuffer(bytes)).getImage();
  const keys = image.getGeoKeys();
  const projected = keys?.ProjectedCSTypeGeoKey === 3857;

  if (!projected && (keys?.ProjectedCSTypeGeoKey || keys?.GeographicTypeGeoKey !== 4326)) throw new Error('Unsupported NOAA grid projection.');
  const width = image.getWidth(); const height = image.getHeight();
  const [west, south, east, north] = image.getBoundingBox();
  const [dx, dy] = image.getResolution();

  if (!(dx > 0 && dy < 0 && width * height <= 70_000_000 && [west, south, east, north].every(Number.isFinite))) throw new Error('Unsupported NOAA grid dimensions.');
  const bounds = projected
    ? { swLng: mercatorXToLongitude(west), neLng: mercatorXToLongitude(east), swLat: mercatorYToLatitude(south), neLat: mercatorYToLatitude(north) }
    : { swLng: west, neLng: east, swLat: south, neLat: north };
  const stops = levels[quantity];
  const rgb = stops.map((_, i) => Number.parseInt(palette[i].slice(1), 16));
  const probability = quantity === 'probability';
  const amount = precipitationDisplay(units);
  const unit = probability ? '%' : amount.unit;
  const display = (value: number) => probability ? value : amount.convert(value);
  const scaled = (value: number) => probability ? value * 100 : value;
  const noData = image.getGDALNoData();
  const valid = (v: number) => Number.isFinite(v) && v !== noData && v >= 0;
  const canvas = createElement(null, 'canvas');

  canvas.width = Math.min(width, 1500);
  const top = latitudeToMercatorY(bounds.neLat); const bottom = latitudeToMercatorY(bounds.swLat);

  canvas.height = Math.max(1, Math.min(1500, Math.round(canvas.width * (top - bottom) / longitudeToMercatorX(bounds.neLng - bounds.swLng))));
  const context = canvas.getContext('2d');

  if (!context) throw new Error('The map cannot draw the NOAA grid.');
  const pixels = context.createImageData(canvas.width, canvas.height);
  const row = (y: number) => {
    const m = top + (bottom - top) * (y + 0.5) / canvas.height;

    return Math.min(height - 1, Math.max(0, Math.floor((north - (projected ? m : mercatorYToLatitude(m))) / -dy)));
  };

  for (let y = 0; y < canvas.height; y += 32) {
    signal.throwIfAborted();
    const end = Math.min(canvas.height, y + 32);
    const first = row(y); const last = row(end - 1);
    const data = await image.readRasters({ window: [0, first, width, last + 1], samples: [0], width: canvas.width, height: last - first + 1, interleave: true, signal });

    for (let line = y; line < end; line++) {
      const offset = (row(line) - first) * canvas.width;

      for (let x = 0; x < canvas.width; x++) {
        const raw = data[offset + x];

        if (!valid(raw)) continue;
        const value = scaled(raw);

        if (value < stops[0]) continue;
        let index = 0;

        while (index + 1 < stops.length && value >= stops[index + 1]) index++;
        const color = rgb[index]; const pixel = 4 * (line * canvas.width + x);

        pixels.data[pixel] = (color >> 16) & 255;
        pixels.data[pixel + 1] = (color >> 8) & 255;
        pixels.data[pixel + 2] = color & 255;
        pixels.data[pixel + 3] = 255;
      }
    }
  }

  signal.throwIfAborted();
  context.putImageData(pixels, 0, 0);
  const middleLongitude = (bounds.swLng + bounds.neLng) / 2;
  const shift = 360 * Math.floor((middleLongitude + 180) / 360);
  const displayBounds = { ...bounds, swLng: bounds.swLng - shift, neLng: bounds.neLng - shift };
  const content: ImageOverlay = { type: 'image', source, url: canvas.toDataURL('image/png'), bounds: displayBounds, renderBand: 'background' };
  const legend: OverlayLegend = { kind: 'numeric', title, unit, stops: stops.map((value, i) => ({ value: display(value), color: palette[i] })) };

  async function inspect(point: Coordinate, abort: AbortSignal): Promise<OverlayInspection> {
    const lon = point.longitude + 360 * Math.round((middleLongitude - point.longitude) / 360);
    const x = Math.floor(((projected ? longitudeToMercatorX(lon) : lon) - west) / dx);
    const y = Math.floor((north - (projected ? latitudeToMercatorY(point.latitude) : point.latitude)) / -dy);

    if (x < 0 || y < 0 || x >= width || y >= height) return { status: 'no-data', fields: [] };
    const data = await image.readRasters({ window: [x, y, x + 1, y + 1], samples: [0], interleave: true, signal: abort });

    return valid(data[0]) ? { status: 'value', fields: [{ label: title, value: Number(display(scaled(data[0])).toFixed(2)), unit }] } : { status: 'no-data', fields: [] };
  }

  return { content, legend, inspect };
}
