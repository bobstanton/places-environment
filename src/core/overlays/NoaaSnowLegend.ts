import type { OverlayParameterDefinition } from 'places-shared/overlay';
import type { UnitsSystem } from 'places-shared/units';
import { precipitationDisplay } from './NoaaOverlayShared';

export const SNOW_DEPTH_DISPLAY: readonly OverlayParameterDefinition[] = [
  { key: 'palette', type: 'choice', label: 'Snow colors', defaultValue: 'noaa',
    choices: [{ id: 'noaa', label: 'NOAA' }, { id: 'blue', label: 'Blue' }] },
  { key: 'interpolation', type: 'choice', label: 'Snow depth interpolation', defaultValue: 'nearest',
    choices: [{ id: 'nearest', label: 'Sharp cells' }, { id: 'linear', label: 'Smooth' }] },
];

export const SNOW_BLUES = [
  { from: 0xabc1bf, to: 0xd7f2ff },
  { from: 0x66c1c4, to: 0xb0e1fa },
  { from: 0x63a9cb, to: 0x80cdef },
  { from: 0x5079c8, to: 0x46b3e4 },
  { from: 0x3c3fc2, to: 0x2196d5 },
  { from: 0x5720c3, to: 0x147ac3 },
  { from: 0x7d01bb, to: 0x175bb0 },
  { from: 0xb404b1, to: 0x214298 },
  { from: 0xa91377, to: 0x232e7a },
  { from: 0x992b50, to: 0x191e56 },
  { from: 0x8b4545, to: 0x0c1033 },
] as const;

const RANGES: Readonly<Record<string, readonly (readonly [string, number, number])[]>> = {
  "noaa-snow-depth-environment": [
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
  "noaa-snow-water-equivalent-environment": [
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
