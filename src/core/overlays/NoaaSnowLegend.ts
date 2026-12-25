import type { UnitsSystem } from 'places-shared/units';
import { precipitationDisplay } from './NoaaOverlayShared';

const RANGES: Readonly<Record<string, readonly (readonly [string, number, number])[]>> = {
  "noaa-snow-depth": [
    ["0 - 0.39", 0.0, 0.39],
    ["0.39 - 2.0", 0.39, 2.0],
    ["2.0 - 3.9", 2.0, 3.9],
    ["3.9 - 9.8", 3.9, 9.8],
    ["9.8 - 20", 9.8, 20.0],
    ["20 - 39", 20.0, 39.0],
    ["39 - 59", 39.0, 59.0],
    ["59 - 98", 59.0, 98.0],
    ["98 - 197", 98.0, 197.0],
    ["197 - 295", 197.0, 295.0],
    ["295 - 394", 295.0, 394.0],
    ["394 - 787", 394.0, 787.0],
  ],
  "noaa-snow-water-equivalent": [
    ["0 - 0.04", 0.0, 0.04],
    ["0.04 - 0.20", 0.04, 0.2],
    ["0.20 - 0.39", 0.2, 0.39],
    ["0.39 - 0.98", 0.39, 0.98],
    ["0.98 -2.00", 0.98, 2.0],
    ["2.00 - 3.90", 2.0, 3.9],
    ["3.90 -5.90", 3.9, 5.9],
    ["5.90 - 9.80", 5.9, 9.8],
    ["9.80 - 20", 9.8, 20.0],
    ["20 - 30", 20.0, 30.0],
    ["30 -39", 30.0, 39.0],
    ["39 - 79", 39.0, 79.0],
  ],
};

export function noaaSnowLegendLabels(id: string, labels: readonly string[], units: UnitsSystem): string[] | undefined {
  const ranges = RANGES[id];

  if (!ranges || labels.length !== ranges.length || labels.some((label, index) => label !== ranges[index][0])) return undefined;
  const amount = precipitationDisplay(units);
  const convert = (value: number) => amount.convert(value).toLocaleString(undefined, { maximumFractionDigits: 1 });

  return ranges.map(([, min, max]) => `${convert(min)} - ${convert(max)} ${amount.unit}`);
}
