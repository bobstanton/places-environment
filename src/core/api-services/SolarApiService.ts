import { SYNCED_CACHE_KEYS } from '../services/EnvironmentHost';
import { isRecord, loggedRequestUrl as requestUrl } from "places-shared/utils";
import { Coordinate } from "places-shared/geo";
import { CACHE_DEFAULT, cachePolicyRetention, isCacheEntryStale, type CachePolicy } from "places-shared/settings";
import { DateParser, conditionalProps } from "places-shared/settings";
import { formatCoordinate, logger, sleep } from "places-shared/utils";
import { trackApiUsage, type ApiUsageOrigin, type ApiUsageRecorder } from "places-shared/services";

const SOLAR_USAGE = { provider: 'sunrise-sunset', service: 'solar' } as const;

import type { SolarEvent } from '../types';

export interface SolarRequestOptions {
  timezone?: string;
  cachePolicy?: CachePolicy;
  origin?: ApiUsageOrigin;
}

interface SolarApiResponse {
  date: string;
  sunrise: string | null;
  sunset: string | null;
  solar_noon: string | null;
  day_length: number | null;
  civil_twilight_begin: string | null;
  civil_twilight_end: string | null;
  nautical_twilight_begin: string | null;
  nautical_twilight_end: string | null;
  astronomical_twilight_begin: string | null;
  astronomical_twilight_end: string | null;
  tzid: string;
}

function isSolarDay(value: unknown): value is SolarApiResponse {
  return isRecord(value) && typeof value.date === 'string';
}

export interface SolarEventStore {
  get(key: string): { t: number; d: unknown } | null;
  set(key: string, data: unknown, retention?: 'forever'): Promise<void>;
}

const SOLAR_STORE_MAX_ENTRIES = 1000;
const SOLAR_DEFAULT_MAX_AGE_MS = Infinity;

interface CachedSolarEvent {
  readonly event: SolarEvent;
  readonly cachedAt: number;
}

type PersistedSolarEntry = [string, SolarEvent, number];

function isPersistedSolarEntry(value: unknown): value is PersistedSolarEntry {
  if (!Array.isArray(value) || typeof value[0] !== 'string' || !Number.isFinite(value[2])) return false;
  const event: unknown = value[1];

  return isRecord(event) && Number.isFinite(event.day_length)
    && ['date', 'sunrise', 'sunset', 'solar_noon', 'civil_twilight_begin', 'civil_twilight_end',
      'nautical_twilight_begin', 'nautical_twilight_end', 'astronomical_twilight_begin',
      'astronomical_twilight_end'].every(field => typeof event[field] === 'string');
}

export class SolarApiService {
  private static readonly BASE_URL = 'https://api.sunrise-sunset.org/v2';

  private readonly pendingDays = new Map<string, CachedSolarEvent>();
  private readonly persistedDays = new Map<string, CachedSolarEvent>();
  private loadedPayload: unknown;
  private readonly inFlight = new Map<string, Promise<SolarEvent>>();
  private persistScheduled: Promise<void> | null = null;

  constructor(private store?: SolarEventStore, private usage?: ApiUsageRecorder) {}

  private loadPersisted(): void {
    const payload = this.store?.get(SYNCED_CACHE_KEYS.solar)?.d;

    if (payload === this.loadedPayload) return;
    this.loadedPayload = payload;
    this.persistedDays.clear();
    if (!Array.isArray(payload)) return;

    for (const entry of payload) {
      if (!isPersistedSolarEntry(entry)) continue;
      const [key, event, cachedAt] = entry;

      this.persistedDays.set(key, { event, cachedAt });
    }
  }

  private async persist(retention: 'forever' | undefined): Promise<void> {
    if (!this.store || !this.pendingDays.size) return;
    this.loadPersisted();
    const days = new Map(this.persistedDays);
    const pending = new Map(this.pendingDays);

    for (const [key, value] of pending) {
      const previous = days.get(key);

      if (previous && previous.cachedAt > value.cachedAt) continue;
      days.delete(key);
      days.set(key, value);
    }
    const entries: PersistedSolarEntry[] = Array.from(days, ([key, cached]) => [key, cached.event, cached.cachedAt]);

    await this.store.set(SYNCED_CACHE_KEYS.solar, entries.slice(-SOLAR_STORE_MAX_ENTRIES), retention);
    for (const [key, value] of pending) {
      if (this.pendingDays.get(key) === value) this.pendingDays.delete(key);
    }
  }

  private schedulePersist(retention: 'forever' | undefined): Promise<void> {
    if (!this.store || !this.pendingDays.size) return Promise.resolve();
    if (this.persistScheduled !== null) return this.persistScheduled;
    const scheduled = sleep(50)
      .then(() => this.persist(retention))
      .finally(() => {
        if (this.persistScheduled === scheduled) this.persistScheduled = null;
      });

    this.persistScheduled = scheduled;

    return scheduled;
  }

  private getCacheKey(location: Coordinate, date: string, timezone?: string): string {
    return `${formatCoordinate(location.latitude, location.longitude, 4)},${date},${timezone || 'local'}`;
  }

  private parseApiError(response: unknown, status: number, context: string): Error {
    const text = (key: string) => isRecord(response) && typeof response[key] === 'string' ? response[key] : '';
    const message = text('message') || text('error') || `HTTP error: ${status}`;

    return new Error(`[Solar API ${context}] ${message}`);
  }

  private nonNullTimestamp(value: string | null | undefined): string {
    return typeof value === 'string' ? value : '';
  }

  private requestDays(location: Coordinate, dates: string[], options: SolarRequestOptions): Promise<SolarEvent>[] {
    this.loadPersisted();
    const policy = options.cachePolicy ?? CACHE_DEFAULT;
    const requests = new Map<string, Promise<SolarEvent>>();

    for (let offset = 0; offset < dates.length; offset += 366) {
      const missing: Array<{ date: string; key: string }> = [];

      for (const date of dates.slice(offset, offset + 366)) {
        const key = this.getCacheKey(location, date, options.timezone);
        const cached = policy.enabled ? this.pendingDays.get(key) ?? this.persistedDays.get(key) : undefined;

        if (cached && !isCacheEntryStale(policy, cached.cachedAt, SOLAR_DEFAULT_MAX_AGE_MS)) {
          requests.set(date, Promise.resolve(cached.event));
        } else {
          const active = this.inFlight.get(key);

          if (active) requests.set(date, active);
          else missing.push({ date, key });
        }
      }

      if (missing.length === 0) continue;
      const batch = this.fetchSolarEvents(location, missing[0].date, missing[missing.length - 1].date, options);

      for (const { date, key } of missing) {
        const request = batch.then(events => {
          const event = events.get(date);

          if (!event) throw new Error(`Solar API returned no event for ${date}`);
          if (policy.enabled) this.pendingDays.set(key, { event, cachedAt: Date.now() });

          return event;
        }).finally(() => {
          if (this.inFlight.get(key) === request) this.inFlight.delete(key);
        });

        this.inFlight.set(key, request);
        requests.set(date, request);
      }
    }

    return dates.map(date => requests.get(date)!);
  }

  private async fetchSolarEvents(location: Coordinate, first: string, last: string, options: SolarRequestOptions): Promise<Map<string, SolarEvent>> {
    const single = first === last;
    const params = new URLSearchParams({
      lat: location.latitude.toString(),
      lng: location.longitude.toString(),
      ...(single ? { date: first } : { date_start: first, date_end: last }),
      ...conditionalProps({ tz: options.timezone }),
    });
    const url = `${SolarApiService.BASE_URL}?${String(params)}`;
    const response = await trackApiUsage(this.usage, { ...SOLAR_USAGE, ...(options.origin ? { origin: options.origin } : {}) }, () => requestUrl({ url, throw: false }));

    if (response.status >= 400) {
      throw this.parseApiError(response.json, response.status, `${first}-${last}`);
    }

    const data: unknown = response.json;
    const days: unknown = single ? [data] : isRecord(data) ? data.days : undefined;

    if (!Array.isArray(days) || !days.every(isSolarDay)) {
      throw new Error('Solar API returned an invalid response');
    }

    return new Map(days.map(day => [day.date, this.toSolarEvent(day)]));
  }

  private toSolarEvent(event: SolarApiResponse): SolarEvent {
    return {
      date: event.date,
      sunrise: this.nonNullTimestamp(event.sunrise),
      sunset: this.nonNullTimestamp(event.sunset),
      solar_noon: this.nonNullTimestamp(event.solar_noon),
      day_length: event.day_length ?? 0,
      civil_twilight_begin: this.nonNullTimestamp(event.civil_twilight_begin),
      civil_twilight_end: this.nonNullTimestamp(event.civil_twilight_end),
      nautical_twilight_begin: this.nonNullTimestamp(event.nautical_twilight_begin),
      nautical_twilight_end: this.nonNullTimestamp(event.nautical_twilight_end),
      astronomical_twilight_begin: this.nonNullTimestamp(event.astronomical_twilight_begin),
      astronomical_twilight_end: this.nonNullTimestamp(event.astronomical_twilight_end)
    };
  }

  async getSolarEvents(location: Coordinate, startDate: Date, endDate: Date, options: SolarRequestOptions = {}): Promise<SolarEvent[]> {
    const dates: string[] = [];
    const currentDate = new Date(startDate);

    while (currentDate <= endDate) {
      dates.push(DateParser.formatDateISO(currentDate));
      currentDate.setDate(currentDate.getDate() + 1);
    }

    const settled = await Promise.allSettled(this.requestDays(location, dates, options));
    const results: SolarEvent[] = [];
    const errors: string[] = [];

    settled.forEach((result, index) => {
      if (result.status === 'fulfilled') results.push(result.value);
      else errors.push(`${dates[index]}: ${String(result.reason)}`);
    });
    if (errors.length > 0) logger.scope('Places').warn(`[Solar API] ${errors.length} day(s) failed:`, errors);
    const policy = options.cachePolicy ?? CACHE_DEFAULT;

    if (policy.enabled) await this.schedulePersist(cachePolicyRetention(policy));

    return results.sort((a, b) => a.date.localeCompare(b.date));
  }
}
