import { NOAA_DEFAULTS } from '../services/NoaaPolicy';
import { SYNCED_CACHE_KEYS } from '../services/EnvironmentHost';
import { arrayOf, shape, optional, isText, isFiniteNumber, isOneOf, loggedRequestUrl as requestUrl, logger } from "places-shared/utils";
import { DistanceCalculator, longitudeDelta, type Coordinate } from "places-shared/geo";
import { FixedIntervalRateLimiter, runWithServerPolicy, trackApiUsage, type ApiUsageOrigin, type ApiUsageRecorder } from "places-shared/services";

const NOAA_USAGE = { provider: 'noaa', service: 'tides' } as const;

const TIDE_POLICY = { ...NOAA_DEFAULTS, id: 'places-environment:noaa-tides' };
const tideSpacing = new FixedIntervalRateLimiter(150);

const APPLICATION_ID = 'Places-Obsidian';

const NOAA_DATUMS = ['CRD', 'IGLD', 'LWD', 'MHHW', 'MHW', 'MTL', 'MSL', 'MLW', 'MLLW', 'NAVD', 'STND'] as const;

export type NoaaDatum = typeof NOAA_DATUMS[number];

export function parseNoaaDatum(value: string): NoaaDatum {
  const normalized = value.trim().toUpperCase();
  const datum = normalized === 'NAVD88' ? 'NAVD' : normalized;

  if (!isOneOf(NOAA_DATUMS, datum)) {
    throw new Error(`Unknown tide datum: ${value}. Values include MLLW, MHHW, MHW, MTL, MSL, MLW, NAVD88, STND.`);
  }

  return datum;
}

export type NoaaUnits = 'metric' | 'english';
export type NoaaTimeZone = 'gmt' | 'lst' | 'lst_ldt';
export type NoaaPredictionInterval = 'h' | 'hilo' | '1' | '5' | '6' | '10' | '15' | '30' | '60';

export interface TidePredictionOptions {
  datum?: NoaaDatum;
  units: NoaaUnits;
  timeZone?: NoaaTimeZone;
  interval?: NoaaPredictionInterval;
  origin?: ApiUsageOrigin;
}

export interface CoopsStation {
  id: string;
  name: string;
  lat: number;
  lon: number;
  state: string;
  type?: 'R' | 'S';
  tidal?: boolean;
  greatlakes?: boolean;
  forecast?: boolean;
  affiliations?: string;
}

export interface StationMetadata {
  id: string;
  name: string;
  lat: number;
  lng: number;  
  state?: string;
  type?: string;
  reference_id?: string;
  tidal?: boolean;
  greatlakes?: boolean;
  datums?: { self: string };
  forecast?: boolean;
  affiliations?: string;
}

export interface TidePrediction {
  t: string;
  v: string;
  type?: 'H' | 'L';
}

interface NoaaErrorResponse {
  error?: {
    message: string;
  };
}

export interface StationCatalogStore {
  get(key: string): { t: number; d: unknown } | null;
  set(key: string, data: unknown): Promise<void>;
}

export class NoaaApiService {
  private readonly BASE = 'https://api.tidesandcurrents.noaa.gov/api/prod';
  private readonly METADATA_BASE = 'https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi';

  private stationCache: StationMetadata[] | null = null;
  private stationCacheTime: number = 0;
  private stationCatalogPromise: Promise<StationMetadata[]> | null = null;
  private readonly STATION_CACHE_TTL = 60 * 60 * 1000;  
  private readonly STATION_CATALOG_PERSIST_TTL = 7 * 24 * 60 * 60 * 1000;

  constructor(private catalogStore?: StationCatalogStore, private usage?: ApiUsageRecorder) {}

  private request(url: string, origin?: ApiUsageOrigin) {
    return runWithServerPolicy(TIDE_POLICY, async () => {
      await tideSpacing.wait();
      return trackApiUsage(this.usage, { ...NOAA_USAGE, origin }, () => requestUrl({ url, throw: false }));
    });
  }


  private parseApiError(data: NoaaErrorResponse, context: string): void {
    if (data?.error?.message) {
      throw new Error(`[NOAA ${context}] ${data.error.message}`);
    }
  }

  private async getAllStations(origin?: ApiUsageOrigin): Promise<StationMetadata[]> {
    const now = Date.now();

    if (this.stationCache && (now - this.stationCacheTime) < this.STATION_CACHE_TTL) {
      return this.stationCache;
    }

    if (this.stationCatalogPromise !== null) return this.stationCatalogPromise;
    const promise = this.loadStationCatalog(now, origin);

    this.stationCatalogPromise = promise;

    try {
      return await promise;
    } finally {
      if (this.stationCatalogPromise === promise) this.stationCatalogPromise = null;
    }
  }

  private async loadStationCatalog(now: number, origin?: ApiUsageOrigin): Promise<StationMetadata[]> {
    const persisted = this.catalogStore?.get(SYNCED_CACHE_KEYS.stations) ?? null;

    if (persisted && validStations(persisted.d) && (now - persisted.t) < this.STATION_CATALOG_PERSIST_TTL) {
      this.stationCache = persisted.d;
      this.stationCacheTime = now;

      return this.stationCache;
    }

    try {
      this.stationCache = await this.fetchStationCatalog(origin);
      this.stationCacheTime = now;
      await this.catalogStore?.set(SYNCED_CACHE_KEYS.stations, this.stationCache);

      return this.stationCache;
    } catch (error) {
      if (persisted && validStations(persisted.d)) {
        this.stationCache = persisted.d;
        this.stationCacheTime = now;

        return this.stationCache;
      }

      throw error;
    }
  }

  private async fetchStationCatalog(origin?: ApiUsageOrigin): Promise<StationMetadata[]> {
    const url = `${this.METADATA_BASE}/stations.json?type=tidepredictions`;
    const resp = await this.request(url, origin);

    if (resp.status !== 200 || !resp.text) {
      throw new Error(`[NOAA] Failed to fetch stations: HTTP ${resp.status}`);
    }

    const data = parseNoaaJson(resp.text, stationsResponse);

    this.parseApiError(data, 'stations');

    return (Array.isArray(data?.stations) ? data.stations : []).map((s) => ({
      id: s.id,
      name: s.name,
      lat: s.lat,
      lng: s.lng,
      state: s.state,
      type: s.type,
      reference_id: s.reference_id,
      affiliations: s.affiliations,
    }));
  }

  async findNearestTideStation(location: Coordinate, origin?: ApiUsageOrigin): Promise<CoopsStation | undefined> {
    const [nearest] = await this.findNearbyTideStations(location, 1, origin);

    return nearest;
  }

  async findNearbyTideStations({ latitude: lat, longitude: lon }: Coordinate, maxResults: number, origin?: ApiUsageOrigin): Promise<CoopsStation[]> {
    const maxDelta = 0.9;
    const stations = await this.getAllStations(origin);

    return stations
      .filter(station => Number.isFinite(station.lat) && Number.isFinite(station.lng)
        && Math.abs(station.lat - lat) <= maxDelta
        && Math.abs(longitudeDelta(lon, station.lng)) <= maxDelta)
      .map(station => {
        const converted = this.stationMetadataToCoopsStation(station);

        return {
          station: converted,
          distance: DistanceCalculator.haversineDistance(lat, lon, converted.lat, converted.lon),
        };
      })
      .sort((left, right) => left.distance - right.distance)
      .slice(0, maxResults)
      .map(result => result.station);
  }

  async findTideStationById(stationId: string, origin?: ApiUsageOrigin): Promise<CoopsStation | undefined> {
    const catalogStation = (await this.getAllStations(origin)).find((s) => s.id === stationId);

    if (catalogStation) {
      return this.stationMetadataToCoopsStation(catalogStation);
    }

    const metadata = await this.getStationMetadata(stationId, origin);

    if (!metadata || metadata.tidal === false) {
      return undefined;
    }

    return this.stationMetadataToCoopsStation(metadata);
  }

  async findTideStationByName(query: string, origin?: ApiUsageOrigin): Promise<CoopsStation | undefined> {
    const normalizedQuery = query.trim().toLowerCase();

    if (!normalizedQuery) {
      return undefined;
    }

    const byId = await this.findTideStationById(normalizedQuery, origin);

    if (byId) {
      return byId;
    }

    const allStations = await this.getAllStations(origin);
    const exact = allStations.find((station) => station.name.toLowerCase() === normalizedQuery);
    const partial = allStations.find((station) => station.name.toLowerCase().includes(normalizedQuery));
    const station = exact ?? partial;

    return station ? this.stationMetadataToCoopsStation(station) : undefined;
  }

  async getTidePredictions(stationId: string, start: string, end: string, options: TidePredictionOptions): Promise<TidePrediction[]> {
    const {
      datum = 'MLLW',
      units,
      timeZone = 'lst_ldt',
      interval = 'hilo'
    } = options;

    const params = new URLSearchParams({
      application: APPLICATION_ID,
      format: 'json',
      product: 'predictions',
      interval,
      time_zone: timeZone,
      datum,
      units,
      begin_date: start.replace(/-/g, ''),
      end_date: end.replace(/-/g, ''),
      station: stationId
    });

    const url = `${this.BASE}/datagetter?${String(params)}`;
    const resp = await this.request(url, options.origin);

    if (resp.status !== 200 || !resp.text) {
      throw new Error(`[NOAA] Failed to fetch tide predictions: HTTP ${resp.status}`);
    }

    const data = parseNoaaJson(resp.text, predictionsResponse);

    this.parseApiError(data, 'predictions');

    return Array.isArray(data?.predictions) ? data.predictions : [];
  }

  async getStationMetadata(stationId: string, origin?: ApiUsageOrigin): Promise<StationMetadata | null> {
    try {
      const directUrl = `${this.METADATA_BASE}/stations/${stationId}.json`;
      const resp = await this.request(directUrl, origin);

      if (resp.status === 200 && resp.text) {
        const data = parseNoaaJson(resp.text, stationsResponse);

        this.parseApiError(data, 'station metadata');

        if (Array.isArray(data?.stations) && data.stations.length > 0) {
          return data.stations[0];
        }
      }
    } catch {
      logger.scope('Tides').debug('Station metadata unavailable', { stationId });
    }

    return null;
  }

  async getSupportedDatums(stationId: string, origin?: ApiUsageOrigin): Promise<string[]> {
    const metadata = await this.getStationMetadata(stationId, origin);

    if (!metadata?.datums) {
      throw new Error(`[NOAA] No datums metadata available for station ${stationId}`);
    }

    const datumsUrl = metadata.datums?.self;

    if (!datumsUrl || typeof datumsUrl !== 'string') {
      throw new Error(`[NOAA] Invalid datums URL for station ${stationId}`);
    }

    const resp = await this.request(datumsUrl, origin);

    if (resp.status !== 200 || !resp.text) {
      throw new Error(`[NOAA] Failed to fetch datums for station ${stationId}: HTTP ${resp.status}`);
    }

    const datumsData = parseNoaaJson(resp.text, datumsResponse);

    this.parseApiError(datumsData, 'datums');

    if (!Array.isArray(datumsData?.datums)) {
      throw new Error(`[NOAA] Invalid datums response format for station ${stationId}`);
    }

    return datumsData.datums
      .map((d) => d.name)
      .filter((name): name is string => Boolean(name));
  }

  private stationMetadataToCoopsStation(station: StationMetadata): CoopsStation {
    const stationType = station.type === 'R' || station.type === 'S' ? station.type : undefined;

    return {
      id: station.id,
      name: station.name,
      lat: station.lat,
      lon: station.lng,
      state: station.state ?? '',
      type: stationType,
      tidal: station.tidal,
      greatlakes: station.greatlakes,
      forecast: station.forecast,
      affiliations: station.affiliations,
    };
  }
}

const flag = optional((v): v is boolean => typeof v === 'boolean');
const text = optional(isText);
const validStations = arrayOf(shape({
  id: isText, name: isText, lat: isFiniteNumber, lng: isFiniteNumber,
  state: text, type: text, reference_id: text, affiliations: text,
  tidal: flag, greatlakes: flag, forecast: flag, datums: optional(shape({ self: isText })),
}));
const error = optional(shape({ message: isText }));
const stationsResponse = shape({ error, stations: optional(validStations) });
const predictionsResponse = shape({
  error, predictions: optional(arrayOf(shape({
    t: isText, v: isText, type: optional((v): v is 'H' | 'L' => v === 'H' || v === 'L'),
  }))),
});
const datumsResponse = shape({ error, datums: optional(arrayOf(shape({ name: text }))) });

function parseNoaaJson<T>(text: string, valid: (v: unknown) => v is T): T {
  const value: unknown = JSON.parse(text);

  if (!valid(value)) throw new Error('[NOAA] Invalid response format.');
  return value;
}
