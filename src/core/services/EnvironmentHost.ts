import type { UnitsSystem } from "places-shared/units";
import type { ApiUsageRecorder } from "places-shared/services";

export const ENVIRONMENT_BLOCK_SYNTAX = { colonTextKeys: ['coordinates', 'location'] } as const;

export const SYNCED_CACHE_KEYS = {
  weather: 'weather',
  tides: 'v4',
  stations: 'noaa-station-catalog',
  solar: 'solar-events',
} as const;

export interface EnvironmentCacheEntry {
  t: number;
  d: unknown;
}

export interface EnvironmentHost {
  get(cacheKey: string, retention?: 'forever'): EnvironmentCacheEntry | null;
  set(cacheKey: string, data: unknown, retention?: 'forever'): Promise<void>;
  getDefaultUnits(): UnitsSystem;
  locationFromNote(sourcePath: string | undefined): string | null;
  apiUsage?: ApiUsageRecorder;
}
