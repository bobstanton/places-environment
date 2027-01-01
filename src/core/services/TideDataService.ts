import type { BlockRenderContext } from 'places-shared/ui';
import { DecodedDataCache, validatedEntry, withFreshness } from './DecodedDataCache';
 
import { ENVIRONMENT_BLOCK_SYNTAX, SYNCED_CACHE_KEYS, type EnvironmentHost } from './EnvironmentHost';
import { TideCodeBlockSettings, TideCodeBlockDefaultSettings, TideData, TideStation } from '../types';
import { CoopsStation, NoaaApiService, parseNoaaDatum, type NoaaDatum, type TidePrediction } from '../api-services/NoaaApiService';
import { SolarApiService } from '../api-services/SolarApiService';
import { TideDescriptionService } from './TideDescriptionService';
import { UnitsSystem } from "places-shared/units";
import { Coordinate, DistanceCalculator } from "places-shared/geo";
import { CodeBlockReader, cachePolicyRetention, describeCachePolicy, isCacheEntryStale, parseBoolean, parseCacheSetting, parseEnumWithDefault, parseIntWithBounds, DateParser, parseCoordinateList } from "places-shared/settings";
import { providerExpiresAt } from '../weather/VaultQueryProviderShared';
import { isFiniteNumber, isRecord, isText, isOneOf, formatCoordinate, logger, getErrorMessage } from "places-shared/utils";
import { processBatches } from '../utilities/BatchProcessing';
import { computeStationUtcOffsetMs, getTideTimeline, parseNaiveTimestamp, stationWallClockString, synthesizeHourlyFromExtremes } from '../utilities/TideTime';

const TIDE_BATCH_SIZE = 3;
const TIDE_BATCH_DELAY_MS = 150;
const TIDE_DEFAULT_MAX_AGE_MS = Infinity;

type TideBatchRequest = {
  settings: TideCodeBlockSettings;
  sourceLocation?: Coordinate;
  station?: CoopsStation;
};

interface CompressedTideSolarEvent {
  d: string;
  sr: string;
  ss: string;
  sn: string;
  dl: number;
  ctb: string;
  cte: string;
  ntb: string;
  nte: string;
  atb: string;
  ate: string;
}

interface CompressedTideDescription {
  d: string;
  lt: 'Neap' | 'Intermediate' | 'Spring';
  tr: number;
  desc: string;
  mp: { p: number; n: string; e: string; i: number };
}

interface CompressedTideData {
  s: {
    i: string;
    n: string;
    lat: number;
    lon: number;
    d?: number;
    st: string;
    ty?: 'R' | 'S';
    ds: string[];
  };
  d: string;
  u: TideData['units'];
  m: { r: string; s: string; e: string; o?: number; rl?: [number, number] };
  h: Array<[number, 'H' | 'L', number]>;
  hr: Array<[number, number]>;
  sol?: CompressedTideSolarEvent[];
  desc?: CompressedTideDescription[];
}

function isNumberPair(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && value.every(isFiniteNumber);
}

function isCompressedTideData(value: unknown): value is CompressedTideData {
  if (!isRecord(value) || !isRecord(value.s) || !isRecord(value.m)) return false;
  const { s, m, h, hr, sol, desc } = value;

  return isText(value.d) && isOneOf(['ft', 'm'], value.u)
    && isText(s.i) && isText(s.n) && isFiniteNumber(s.lat) && isFiniteNumber(s.lon)
    && (s.d === undefined || isFiniteNumber(s.d)) && isText(s.st) && isOneOf([undefined, 'R', 'S'], s.ty)
    && Array.isArray(s.ds) && s.ds.every(isText)
    && isText(m.r) && isText(m.s) && isText(m.e)
    && (m.o === undefined || isFiniteNumber(m.o)) && (m.rl === undefined || isNumberPair(m.rl))
    && Array.isArray(hr) && hr.every(isNumberPair)
    && Array.isArray(h) && h.every(row => Array.isArray(row) && row.length === 3
      && isFiniteNumber(row[0]) && isOneOf(['H', 'L'], row[1]) && isFiniteNumber(row[2]))
    && (sol === undefined || (Array.isArray(sol) && sol.every(row => isRecord(row) && isFiniteNumber(row.dl)
      && [row.d, row.sr, row.ss, row.sn, row.ctb, row.cte, row.ntb, row.nte, row.atb, row.ate].every(isText))))
    && (desc === undefined || (Array.isArray(desc) && desc.every(row => isRecord(row) && isRecord(row.mp)
      && isText(row.d) && isOneOf(['Neap', 'Intermediate', 'Spring'], row.lt) && isFiniteNumber(row.tr)
      && isText(row.desc) && isFiniteNumber(row.mp.p) && isFiniteNumber(row.mp.i) && isText(row.mp.n) && isText(row.mp.e))));
}

function parseSemicolonList(value: string | undefined): string[] {
  return (value ?? '')
    .split(';')
    .map(item => item.trim())
    .filter(Boolean);
}

function parseMaxStations(value: string | undefined, defaultValue: number): number {
  if (value === undefined || value.trim() === '') return defaultValue;

  const parsed = Number(value.trim());

  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error('maxStations must be a positive integer.');
  }

  return parsed;
}

export class TideDataService {
  private readonly stationRequests = new Map<string, Promise<CoopsStation>>();
  private readonly resolvedStations = new Map<string, CoopsStation>();
  private noaaService: NoaaApiService;
  private solarService: SolarApiService;
  private tideDescriptionService: TideDescriptionService;
  private host: EnvironmentHost;

  constructor(noaaService: NoaaApiService, host: EnvironmentHost, solarService: SolarApiService) {
    this.noaaService = noaaService;
    this.solarService = solarService;
    this.tideDescriptionService = new TideDescriptionService();
    this.host = host;
  }

  parseCodeBlockSettings(source: string | CodeBlockReader, ctx: BlockRenderContext): TideCodeBlockSettings {
    const block = typeof source === 'string' ? new CodeBlockReader(source, ENVIRONMENT_BLOCK_SYNTAX) : source;
    const defaults = TideCodeBlockDefaultSettings;
    const days = parseIntWithBounds(block.raw('days'), defaults.days, 1, 16);

    const [startDate, endDate] = DateParser.parseDateRange({
      startDate: block.text('startDate') ?? 'today',
      endDate: block.text('endDate') ?? DateParser.relativeEndDateForCalendarDays(days)
    });

    const locationString = block.coordinateText('location') ?? this.host.locationFromNote(ctx.sourcePath);
    const stations = block.textList('station').flatMap(parseSemicolonList);
    const stationIds = block.textList('stationId').flatMap(parseSemicolonList);
    const station = stations[0];
    const stationId = stationIds[0];

    if (!locationString && !station && !stationId) {
      throw new Error('No tide source found. Specify location, station, stationId, or add Location property to frontmatter.');
    }

    const locations = locationString ? parseCoordinateList(locationString) : [];

    if (locationString && locations.length === 0) {
      throw new Error('Invalid location format. Expected "latitude, longitude" or multiple locations separated by semicolons.');
    }

    const cachePolicy = parseCacheSetting(block.text('cache'), defaults.cachePolicy);

    return {
      ...(ctx.sourcePath ? { sourcePath: ctx.sourcePath } : {}),
      location: locations[0],
      locations,
      station,
      stations,
      stationId,
      stationIds,
      maxStations: parseMaxStations(block.text('maxStations'), defaults.maxStations),
      days,
      startDate,
      endDate,
      datum: parseNoaaDatum(block.text('datum') ?? defaults.datum),
      units: parseEnumWithDefault(block.raw('units'), ['imperial', 'metric'] as const, this.host.getDefaultUnits()),
      height: block.text('height') ?? defaults.height,
      showStation: parseBoolean(block.raw('showStation'), defaults.showStation),
      showMap: parseBoolean(block.raw('showMap'), defaults.showMap),
      mapProvider: block.text('mapProvider')?.trim() || undefined,
      showSolar: parseBoolean(block.raw('showSolar'), defaults.showSolar),
      showMoonPhases: parseBoolean(block.raw('showMoonPhases'), defaults.showMoonPhases),
      exportHourlyEstimates: parseBoolean(block.raw('exportHourlyEstimates'), defaults.exportHourlyEstimates),
      cachePolicy,
    };
  }

  async getTideData(settings: TideCodeBlockSettings): Promise<TideData> {
    const station = await this.resolveStation(settings);

    return await this.getTideDataForStation(settings, station, settings.location);
  }

  async getTideDataBatch(settings: TideCodeBlockSettings): Promise<TideData[]> {
    const requests = await this.buildBatchRequests(settings);

    if (requests.length === 0) {
      return [await this.getTideData(settings)];
    }

    const seenStationIds = new Set<string>();
    const batchResult = await processBatches(
      requests,
      async request => {
        const station = request.station ?? await this.resolveStation(request.settings);

        if (seenStationIds.has(station.id)) return null;
        seenStationIds.add(station.id);

        return await this.getTideDataForStation(request.settings, station, request.sourceLocation);
      },
      { batchSize: TIDE_BATCH_SIZE, delayBetweenBatchesMs: TIDE_BATCH_DELAY_MS }
    );

    if (batchResult.errors.length > 0) {
      logger.scope('Tides').warn('[TideDataService] Some batched tide requests failed', {
        errors: batchResult.errors.map(error => ({ index: error.index, message: error.error.message })),
      });
    }

    return batchResult.results.filter((result): result is TideData => result !== null);
  }

  private async buildBatchRequests(settings: TideCodeBlockSettings): Promise<TideBatchRequest[]> {
    const requests: TideBatchRequest[] = [];

    for (const stationId of settings.stationIds ?? []) {
      requests.push({
        settings: { ...settings, stationId, stationIds: [stationId], station: undefined, stations: undefined, location: undefined, locations: [] },
      });
    }

    for (const station of settings.stations ?? []) {
      requests.push({
        settings: { ...settings, station, stations: [station], stationId: undefined, stationIds: undefined, location: undefined, locations: [] },
      });
    }

    const locations = settings.locations?.length ? settings.locations : settings.location ? [settings.location] : [];

    for (const location of locations) {
      const stations = settings.maxStations > 1
        ? await this.noaaService.findNearbyTideStations(location, settings.maxStations, { sourcePath: settings.sourcePath, blockType: 'tide' })
        : [await this.resolveStation({ ...settings, location, locations: [location], station: undefined, stations: undefined, stationId: undefined, stationIds: undefined })];

      if (stations.length === 0) {
        throw new Error('No tide station found near the specified location');
      }

      for (const station of stations) {
        requests.push({
          settings: { ...settings, location, locations: [location], station: undefined, stations: undefined, stationId: undefined, stationIds: undefined },
          sourceLocation: location,
          station,
        });
      }
    }

    return requests;
  }

  private async resolveStation(settings: TideCodeBlockSettings): Promise<CoopsStation> {
    const key = settings.stationId
      ? `id:${settings.stationId.trim().toLowerCase()}`
      : settings.station
        ? `name:${settings.station.trim().toLowerCase()}`
        : settings.location
          ? `location:${formatCoordinate(settings.location.latitude, settings.location.longitude, 5)}`
          : 'missing';
    const cached = this.resolvedStations.get(key);

    if (cached) return cached;
    const active = this.stationRequests.get(key);

    if (active !== undefined) return active;
    const request = this.resolveStationUncached(settings);

    this.stationRequests.set(key, request);

    try {
      const station = await request;

      this.resolvedStations.set(key, station);

      return station;
    } finally {
      if (this.stationRequests.get(key) === request) this.stationRequests.delete(key);
    }
  }

  private async resolveStationUncached(settings: TideCodeBlockSettings): Promise<CoopsStation> {
    const origin = { sourcePath: settings.sourcePath, blockType: 'tide' };

    if (settings.stationId) {
      const station = await this.noaaService.findTideStationById(settings.stationId, origin);

      if (!station) {
        throw new Error(`No NOAA tide station found for stationId: ${settings.stationId}`);
      }

      return station;
    }

    if (settings.station) {
      const station = await this.noaaService.findTideStationByName(settings.station, origin);

      if (!station) {
        throw new Error(`No NOAA tide station found for station: ${settings.station}`);
      }

      return station;
    }

    if (!settings.location) {
      throw new Error('No tide location found. Specify location, station, stationId, or add Location property to frontmatter.');
    }

    logger.scope('Tides').debug('[TideDataService] finding nearest NOAA tide station', {
      latitude: settings.location.latitude,
      longitude: settings.location.longitude,
    });
    const station = await this.noaaService.findNearestTideStation(settings.location, origin);

    if (!station) {
      throw new Error('No tide station found near the specified location');
    }

    return station;
  }

  private async getTideDataForStation(settings: TideCodeBlockSettings, station: CoopsStation, sourceLocation?: Coordinate): Promise<TideData> {
    const cacheKey = this.generateCacheKey(station.id, sourceLocation, settings.startDate!, settings.endDate!, settings.datum, settings.units);
    const startDate = DateParser.formatDateISO(settings.startDate!);
    const endDate = DateParser.formatDateISO(settings.endDate!);

    logger.scope('Tides').debug('[TideDataService] getTideData requested', {
      cacheKey,
      cacheEnabled: settings.cachePolicy.enabled,
      location: sourceLocation,
      stationId: station.id,
      stationName: station.name,
      startDate,
      endDate,
      datum: settings.datum,
      units: settings.units,
      cachePolicy: describeCachePolicy(settings.cachePolicy),
    });

    let staleCachedEntry = null;

    if (settings.cachePolicy.enabled) {
      const cachedEntry = validatedEntry(this.host.get(cacheKey, cachePolicyRetention(settings.cachePolicy)), isCompressedTideData);

      if (!settings.forceRefresh && cachedEntry !== null && !this.isCacheStale(cachedEntry.t, settings)) {
        logger.scope('Tides').debug('[TideDataService] cache hit', {
          cacheKey,
          cachedAt: new Date(cachedEntry.t).toISOString(),
        });

        return withFreshness(this.decodedCache.read(cacheKey, cachedEntry), cachedEntry.t, false);
      }

      staleCachedEntry = cachedEntry;
      logger.scope('Tides').debug('[TideDataService] cache miss', {
        cacheKey,
        cachedAt: cachedEntry ? new Date(cachedEntry.t).toISOString() : undefined,
        expired: cachedEntry !== null,
      });
    } else {
      logger.scope('Tides').debug('[TideDataService] cache disabled for request', { cacheKey });
    }

    return this.decodedCache.refresh(cacheKey, staleCachedEntry, {
      load: () => this.fetchFreshTideData(settings, station, cacheKey, startDate, endDate, sourceLocation),
      save: settings.cachePolicy.enabled ? async data => {
        await this.host.set(cacheKey, this.compressTideData(data), cachePolicyRetention(settings.cachePolicy));
        logger.scope('Tides').debug('[TideDataService] cached tide data', {
          cacheKey,
          hourlyRows: data.hourly.length,
          extremaRows: data.hilo.length,
        });
      } : undefined,
      onStale: (cachedAt, error) => {
        logger.scope('Tides').warn('[TideDataService] tide fetch failed; using stale cached data', {
          cacheKey,
          cachedAt: new Date(cachedAt).toISOString(),
          error: getErrorMessage(error),
        });
      },
    });
  }

  private async fetchFreshTideData(settings: TideCodeBlockSettings, station: CoopsStation, cacheKey: string, startDate: string, endDate: string, sourceLocation?: Coordinate): Promise<TideData> {
    logger.scope('Tides').debug('[TideDataService] NOAA tide station selected', {
      cacheKey,
      stationId: station.id,
      stationName: station.name,
      latitude: station.lat,
      longitude: station.lon,
    });

    logger.scope('Tides').debug('[TideDataService] fetching NOAA tide predictions', {
      cacheKey,
      stationId: station.id,
      startDate,
      endDate,
    });
    const isSubordinate = station.type === 'S';
    const origin = { ...(settings.sourcePath ? { sourcePath: settings.sourcePath } : {}), blockType: 'tide' };
    const predictionOptions = { datum: settings.datum, units: settings.units === 'imperial' ? 'english' : 'metric', origin } as const;
    const [hourlyPredictions, extrema, gmtExtrema] = await Promise.all([
      isSubordinate ? Promise.resolve([] as TidePrediction[]) : this.noaaService.getTidePredictions(station.id, startDate, endDate, { ...predictionOptions, interval: 'h' }),
      this.noaaService.getTidePredictions(station.id, startDate, endDate, { ...predictionOptions, interval: 'hilo' }),
      this.noaaService.getTidePredictions(station.id, startDate, endDate, { ...predictionOptions, interval: 'hilo', timeZone: 'gmt' })
    ]);
    const predictions = hourlyPredictions.length > 0 ? hourlyPredictions : synthesizeHourlyFromExtremes(extrema);
    const stationUtcOffsetMs = computeStationUtcOffsetMs(extrema, gmtExtrema);

    const supportedDatums = await this.noaaService.getSupportedDatums(station.id, origin).catch((error) => {
      logger.scope('Tides').debug('[TideDataService] datum metadata unavailable', { stationId: station.id, error: getErrorMessage(error) });

      return [] as string[];
    });

    const tideStation: TideStation = {
      id: station.id,
      name: station.name,
      lat: station.lat,
      lon: station.lon,
      provider: 'NOAA',
      type: station.type,
      state: station.state,
      datum_supported: supportedDatums,
      distance_km: sourceLocation
        ? DistanceCalculator.haversineDistance(sourceLocation.latitude, sourceLocation.longitude, station.lat, station.lon)
        : undefined
    };

    const tideData: TideData = {
      station: tideStation,
      datum: settings.datum,
      units: settings.units === 'imperial' ? 'ft' : 'm',
      provider: "NOAA",
      hourly: predictions.map(p => ({
        timestamp_local: p.t,
        type: 'hourly' as const,
        height: parseFloat(p.v),
        datum: settings.datum,
        units: settings.units === 'imperial' ? 'ft' : 'm'
      })),
      hilo: extrema.flatMap(e => e.type === undefined ? [] : [{
        timestamp_local: e.t,
        type: e.type,
        height: parseFloat(e.v),
        datum: settings.datum,
        units: settings.units === 'imperial' ? 'ft' : 'm'
      }]),
      metadata: {
        requestDate: new Date().toISOString(),
        startDate: DateParser.formatDateISO(settings.startDate!),
        endDate: DateParser.formatDateISO(settings.endDate!),
        retrievedAt: Date.now(),
        stationUtcOffsetMs,
        requestedLocation: sourceLocation
      }
    };

    if (!tideData.hilo || tideData.hilo.length === 0) {
      throw new Error('No tide data available for this location and date range');
    }

    try {
      const solarLocation = sourceLocation ?? { latitude: station.lat, longitude: station.lon };
      const rawSolarEvents = await this.solarService.getSolarEvents(solarLocation, settings.startDate!, settings.endDate!, { origin });
      const toStationClock = (iso: string): string => (stationUtcOffsetMs !== undefined && iso
        ? stationWallClockString(new Date(iso).getTime(), stationUtcOffsetMs)
        : iso);
      const solarEvents = rawSolarEvents.map(event => ({
        ...event,
        sunrise: toStationClock(event.sunrise),
        sunset: toStationClock(event.sunset),
        solar_noon: toStationClock(event.solar_noon),
        civil_twilight_begin: toStationClock(event.civil_twilight_begin),
        civil_twilight_end: toStationClock(event.civil_twilight_end),
        nautical_twilight_begin: toStationClock(event.nautical_twilight_begin),
        nautical_twilight_end: toStationClock(event.nautical_twilight_end),
        astronomical_twilight_begin: toStationClock(event.astronomical_twilight_begin),
        astronomical_twilight_end: toStationClock(event.astronomical_twilight_end),
      }));

      tideData.solar = solarEvents;
      tideData.solarByDate = new Map(
        solarEvents.map(event => [event.date, event])
      );
    } catch (error) {
      logger.scope('Tides').debug('[TideDataService] solar data unavailable, continuing without it', { error: getErrorMessage(error) });
    }

    try {
      const tideDescriptions = this.tideDescriptionService.calculateTideDescriptions(tideData);

      tideData.tideDescriptions = tideDescriptions;
      tideData.descriptionByDate = new Map(
        tideDescriptions.map(desc => [desc.date, desc])
      );
    } catch (error) {
      logger.scope('Tides').debug('[TideDataService] tide descriptions unavailable, continuing without them', { error: getErrorMessage(error) });
    }

    return tideData;
  }

  private generateCacheKey(stationId: string, location: Coordinate | undefined, startDate: Date, endDate: Date, datum: NoaaDatum, units: UnitsSystem): string {
    const locationKey = location ? formatCoordinate(location.latitude, location.longitude, 6) : 'station';
    const start = DateParser.formatDateISO(startDate);
    const end = DateParser.formatDateISO(endDate);
    
    return `${SYNCED_CACHE_KEYS.tides}:${stationId}:${locationKey}:${start}-${end}:${datum}-${units}`;
  }

  private decodedCache = new DecodedDataCache<TideData, CompressedTideData>(data => this.decompressTideData(data));

  private isCacheStale(cachedTimestamp: number, settings: TideCodeBlockSettings): boolean {
    return isCacheEntryStale(settings.cachePolicy, cachedTimestamp, TIDE_DEFAULT_MAX_AGE_MS);
  }

  getCacheExpiresAt(settings: TideCodeBlockSettings, asOf: number): number | undefined {
    return providerExpiresAt(settings.cachePolicy, asOf, TIDE_DEFAULT_MAX_AGE_MS);
  }

  private compressTideData(tideData: TideData): CompressedTideData {
    const compressed: CompressedTideData = {
      s: {
        i: tideData.station.id,
        n: tideData.station.name,
        lat: tideData.station.lat,
        lon: tideData.station.lon,
        d: tideData.station.distance_km,
        st: tideData.station.state,
        ty: tideData.station.type,
        ds: tideData.station.datum_supported
      },
      d: tideData.datum,
      u: tideData.units,
      m: {
        r: tideData.metadata.requestDate,
        s: tideData.metadata.startDate,
        e: tideData.metadata.endDate,
        o: tideData.metadata.stationUtcOffsetMs,
        rl: tideData.metadata.requestedLocation ? [tideData.metadata.requestedLocation.latitude, tideData.metadata.requestedLocation.longitude] : undefined
      },
      h: tideData.hilo.map(h => [
        parseNaiveTimestamp(h.timestamp_local).getTime(),
        h.type === 'H' ? 'H' : 'L',
        Math.round(h.height * 100) / 100
      ]),
      hr: tideData.hourly.map(h => [
        parseNaiveTimestamp(h.timestamp_local).getTime(),
        Math.round(h.height * 100) / 100
      ])
    };

    if (tideData.solar && tideData.solar.length > 0) {
      compressed.sol = tideData.solar.map(s => ({
        d: s.date,
        sr: s.sunrise,
        ss: s.sunset,
        sn: s.solar_noon,
        dl: s.day_length,
        ctb: s.civil_twilight_begin,
        cte: s.civil_twilight_end,
        ntb: s.nautical_twilight_begin,
        nte: s.nautical_twilight_end,
        atb: s.astronomical_twilight_begin,
        ate: s.astronomical_twilight_end
      }));
    }

    if (tideData.tideDescriptions && tideData.tideDescriptions.length > 0) {
      compressed.desc = tideData.tideDescriptions.map(d => ({
        d: d.date,
        lt: d.lunarTideTendency,
        tr: Math.round(d.tidalRange * 100) / 100,
        desc: d.description,
        mp: {
          p: d.moonPhase.phase,
          n: d.moonPhase.phaseName,
          e: d.moonPhase.emoji,
          i: d.moonPhase.illumination
        }
      }));
    }

    return compressed;
  }

  private decompressTideData(compressed: CompressedTideData): TideData {
    const formatLocalTimestamp = (unixTime: number): string => {
      return DateParser.formatTimestamp(new Date(unixTime));
    };

    const tideData: TideData = {
      station: {
        id: compressed.s.i,
        name: compressed.s.n,
        lat: compressed.s.lat,
        lon: compressed.s.lon,
        distance_km: compressed.s.d,
        provider: "NOAA",
        state: compressed.s.st,
        type: compressed.s.ty,
        datum_supported: compressed.s.ds
      },
      datum: compressed.d,
      units: compressed.u,
      provider: "NOAA",
      metadata: {
        requestDate: compressed.m.r,
        startDate: compressed.m.s,
        endDate: compressed.m.e,
        stationUtcOffsetMs: compressed.m.o,
        requestedLocation: Array.isArray(compressed.m.rl) ? { latitude: compressed.m.rl[0], longitude: compressed.m.rl[1] } : undefined
      },
      hilo: compressed.h.map(h => ({
        timestamp_local: formatLocalTimestamp(h[0]),
        type: h[1],
        height: h[2],
        datum: compressed.d,
        units: compressed.u
      })),
      hourly: compressed.hr.map(h => ({
        timestamp_local: formatLocalTimestamp(h[0]),
        type: 'hourly' as const,
        height: h[1],
        datum: compressed.d,
        units: compressed.u
      }))
    };

    if (compressed.sol) {
      tideData.solar = compressed.sol.map(s => ({
        date: s.d,
        sunrise: s.sr,
        sunset: s.ss,
        solar_noon: s.sn,
        day_length: s.dl,
        civil_twilight_begin: s.ctb,
        civil_twilight_end: s.cte,
        nautical_twilight_begin: s.ntb,
        nautical_twilight_end: s.nte,
        astronomical_twilight_begin: s.atb,
        astronomical_twilight_end: s.ate
      }));

      tideData.solarByDate = new Map(
        tideData.solar.map(event => [event.date, event])
      );
    }

    if (compressed.desc) {
      tideData.tideDescriptions = compressed.desc.map(d => ({
        date: d.d,
        lunarTideTendency: d.lt,
        tidalRange: d.tr,
        description: d.desc,
        moonPhase: {
          phase: d.mp.p,
          phaseName: d.mp.n,
          emoji: d.mp.e,
          illumination: d.mp.i,
          date: d.d
        }
      }));
      
      tideData.descriptionByDate = new Map(
        tideData.tideDescriptions.map(desc => [desc.date, desc])
      );
    }

    return tideData;
  }

  interpolateHeightAtTime(tideData: TideData, targetTime: Date): number | null {
    const timeline = getTideTimeline(tideData).hourly;

    if (timeline.length === 0) return null;
    const targetTimestamp = targetTime.getTime();
    let low = 0;
    let high = timeline.length;

    while (low < high) {
      const middle = (low + high) >>> 1;

      if (timeline[middle].timestamp <= targetTimestamp) low = middle + 1;
      else high = middle;
    }

    const beforePoint = low > 0 ? timeline[low - 1] : undefined;
    const afterPoint = low < timeline.length ? timeline[low] : undefined;

    if (beforePoint?.timestamp === targetTimestamp) return beforePoint.point.height;

    if (beforePoint && afterPoint) {
      const timeDiff = afterPoint.timestamp - beforePoint.timestamp;
      const targetDiff = targetTimestamp - beforePoint.timestamp;
      const ratio = targetDiff / timeDiff;
      const heightDiff = afterPoint.point.height - beforePoint.point.height;

      return Math.round((beforePoint.point.height + (heightDiff * ratio)) * 100) / 100;
    }

    if (beforePoint) return beforePoint.point.height;
    if (afterPoint) return afterPoint.point.height;

    return null;
  }
}
