import type { WeatherResponse } from './OpenMeteoApiService';

type SeriesBlock = NonNullable<WeatherResponse['daily']>;

export function numberSeries(block: SeriesBlock | undefined, variable: string): (number | null)[] | undefined {
  return block?.[variable]?.map(value => typeof value === 'number' ? value : null);
}

export function seriesNumber(block: SeriesBlock | undefined, variable: string, index: number): number | null {
  const value = block?.[variable]?.[index];

  return typeof value === 'number' ? value : null;
}

export function seriesDate(block: SeriesBlock | undefined, variable: string, index: number): Date | null {
  const value = block?.[variable]?.[index];

  return value instanceof Date ? value : null;
}
