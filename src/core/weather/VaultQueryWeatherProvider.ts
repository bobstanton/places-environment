import { formatPrecipitationAmount } from './WeatherUnits';
import { weatherVariableDetail, CELL_SELECTION_DETAILS } from './WeatherVariableDetails';
import { VALUE_DETAILS, CACHE_VALUE_SUGGESTIONS, type CodeBlockReader } from "places-shared/settings";
import { parseProviderBlock, locationString, textColumn, integerColumn, realColumn, parseRequestedTableList, refreshesFromSource, sharedValueCompletions } from './VaultQueryProviderShared';
import type {
  ProviderDefinitionBlockContext,
  ProviderDefinitionCompletionConfig,
  ProviderRefreshContext,
  ProviderRefreshDefinition,
  ProviderRefreshResult,
  ProviderRowValue,
  ProviderIndexDefinition,
  ProviderTableDefinition,
  VaultQueryTableProvider,
} from 'vaultquery/provider-types';
import type { WeatherCodeBlockSettings, WeatherData, WeatherDataService } from './WeatherDataService';
import { getWeatherDescription, getWeatherEmoji, weatherCodeOrNull } from './WeatherCodeUtilities';

const PLACES_WEATHER_PROVIDER_ID = 'places-environment.weather';

const DAILY_TABLE = 'weather_daily';
const HOURLY_TABLE = 'weather_hourly';
export const WEATHER_DEFINITION_LANGUAGE = 'places-weather-vaultquery';
const DAILY_STALE_AFTER_MS = 2 * 60 * 60 * 1000;
const HOURLY_STALE_AFTER_MS = 60 * 60 * 1000;

const DEFAULT_DAILY_VARIABLES = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'precipitation_sum',
  'precipitation_probability_max',
  'sunrise',
  'sunset',
];

const DEFAULT_HOURLY_VARIABLES = [
  'temperature_2m',
  'apparent_temperature',
  'weather_code',
  'precipitation',
  'precipitation_probability',
  'wind_speed_10m',
];

const DAILY_VARIABLES = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'apparent_temperature_max',
  'apparent_temperature_min',
  'precipitation_sum',
  'precipitation_probability_max',
  'rain_sum',
  'showers_sum',
  'snowfall_sum',
  'wind_speed_10m_max',
  'wind_gusts_10m_max',
  'wind_direction_10m_dominant',
  'sunrise',
  'sunset',
] as const;

const DAILY_FIELDS = DAILY_VARIABLES.filter(field => field !== 'weather_code');

const HOURLY_VARIABLES = [
  'temperature_2m',
  'apparent_temperature',
  'dew_point_2m',
  'relative_humidity_2m',
  'weather_code',
  'precipitation',
  'precipitation_probability',
  'rain',
  'showers',
  'snowfall',
  'snow_depth',
  'surface_pressure',
  'cloud_cover',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
] as const;

const HOURLY_FIELDS = HOURLY_VARIABLES.filter(field => field !== 'weather_code');

const WEATHER_COMPLETIONS: ProviderDefinitionCompletionConfig = {
  keys: [
    { label: 'id', detail: "Required identifier for the materialized definition" },
    { label: 'name' },
    { label: 'location', detail: 'Location name or coordinates' },
    { label: 'coordinates' },
    { label: 'startDate' },
    { label: 'endDate', detail: 'Inclusive end date' },
    { label: 'days', detail: 'Calendar days to populate when endDate is omitted' },
    { label: 'startTime', detail: 'Start hour filter for hourly data' },
    { label: 'endTime', detail: 'End hour filter for hourly data' },
    { label: 'tables' },
    { label: 'daily', detail: 'Daily weather variables' },
    { label: 'hourly' },
    { label: 'units' },
    { label: 'cache', detail: 'Cache duration' },
    { label: 'cellSelection', detail: 'Weather grid cell preference for coastal areas' },
  ],
  values: {
    tables: [
      { label: 'daily', detail: 'Default unless only hourly fields are requested · Populate weather_daily' },
      { label: 'hourly', detail: 'Populate weather_hourly' },
    ],
    daily: DAILY_VARIABLES.map(label => ({ label, detail: weatherVariableDetail(label) })),
    hourly: HOURLY_VARIABLES.map(label => ({ label, detail: weatherVariableDetail(label) })),
    units: sharedValueCompletions(VALUE_DETAILS.units),
    cache: CACHE_VALUE_SUGGESTIONS.map(suggestion => ({ label: suggestion.value, detail: suggestion.detail })),
    cellselection: sharedValueCompletions(CELL_SELECTION_DETAILS, 'land'),
  },
  multiValueKeys: ['daily', 'hourly', 'tables'],
};

type WeatherProviderRequest = {
  name: string;
  settings: WeatherCodeBlockSettings;
};

type WeatherSeries = {
  time: Date[];
  [variable: string]: Date[] | (Date | number | null)[] | undefined;
};

export function createPlacesWeatherProvider(weatherDataService: WeatherDataService): VaultQueryTableProvider<WeatherProviderRequest> {
  return {
    id: PLACES_WEATHER_PROVIDER_ID,
    displayName: 'Places weather',
    tables: weatherTableDefinitions(),
    definitionBlock: {
      noteParameters: true,
      language: WEATHER_DEFINITION_LANGUAGE,
      completions: WEATHER_COMPLETIONS,
      parse: (source, context) => parseProviderBlock(source, context, { noteText: ['coordinates', 'location', 'startDate', 'endDate', 'days', 'startTime', 'endTime', 'units', 'name', 'tables', 'cache', 'daily', 'hourly', 'cellSelection'], colonText: ['coordinates', 'location'] }, block => parseWeatherDefinition(block, context, weatherDataService)),
    },
    refresh: async context => refreshWeatherDefinition(context, weatherDataService),
  };
}

function parseWeatherDefinition(block: CodeBlockReader, context: ProviderDefinitionBlockContext, weatherDataService: WeatherDataService): ProviderRefreshDefinition<WeatherProviderRequest> {
  const sourcePath = context.path;
  const id = block.text('id')?.trim();

  if (!id) {
    throw new Error('places-weather-vaultquery requires an id. Example: id: scranton-pa');
  }

  const settings = weatherDataService.parseCodeBlockSettings(block, { sourcePath });
  const requestedTables = parseRequestedTables(block.textList('tables').join(','), settings);

  if (requestedTables.includes(DAILY_TABLE) && !settings.daily?.length) {
    settings.daily = [...DEFAULT_DAILY_VARIABLES];
  }

  if (requestedTables.includes(DAILY_TABLE)) {
    settings.daily = withWeatherSummaryDailyVariables(settings.daily);
  }

  if (requestedTables.includes(HOURLY_TABLE) && !settings.hourly?.length) {
    settings.hourly = [...DEFAULT_HOURLY_VARIABLES];
  }

  if (requestedTables.includes(HOURLY_TABLE)) {
    settings.hourly = withWeatherSummaryHourlyVariables(settings.hourly);
  }

  const name = block.text('name')?.trim() || settings.coordinates[0]?.name || id;

  return {
    id,
    displayName: name,
    requestedTables,
    request: {
      name,
      settings,
    },
  };
}

async function refreshWeatherDefinition(context: ProviderRefreshContext<WeatherProviderRequest>, weatherDataService: WeatherDataService): Promise<ProviderRefreshResult> {
  const { request, definitionId } = context;
  const requestedTables = context.requestedTables ?? [DAILY_TABLE];
  const settings = refreshesFromSource(context) ? { ...request.settings, forceRefresh: true } : request.settings;
  const weatherData = await weatherDataService.getWeatherData(settings);
  const tables: ProviderRefreshResult['tables'] = {};
  const asOf = Date.parse(weatherData.metadata.requestDate);
  const expiresAt = weatherDataService.getCacheExpiresAt(settings, asOf);

  for (const table of [DAILY_TABLE, HOURLY_TABLE]) {
    if (!requestedTables.includes(table)) continue;
    tables[table] = {
      replaceWhere: { id: definitionId },
      rows: buildWeatherRows(table === DAILY_TABLE ? 'daily' : 'hourly', definitionId, request.name, settings, weatherData),
      asOf,
      expiresAt,
    };
  }

  return { tables };
}

function parseRequestedTables(pairsValue: string | undefined, settings: WeatherCodeBlockSettings): string[] {
  const tables = parseRequestedTableList(pairsValue, {
    daily: DAILY_TABLE, [DAILY_TABLE]: DAILY_TABLE,
    hourly: HOURLY_TABLE, [HOURLY_TABLE]: HOURLY_TABLE,
  }, 'weather', 'daily or hourly');

  return tables ?? inferRequestedTables(settings);
}

function inferRequestedTables(settings: WeatherCodeBlockSettings): string[] {
  if (settings.hourly?.length && !settings.daily?.length) return [HOURLY_TABLE];
  if (settings.hourly?.length && settings.daily?.length) return [DAILY_TABLE, HOURLY_TABLE];

  return [DAILY_TABLE];
}

function withWeatherSummaryDailyVariables(variables: string[] | undefined): string[] {
  return withRequiredVariables(variables, [
    'weather_code',
    'temperature_2m_max',
    'temperature_2m_min',
    'precipitation_sum',
    'precipitation_probability_max',
  ]);
}

function withWeatherSummaryHourlyVariables(variables: string[] | undefined): string[] {
  return withRequiredVariables(variables, [
    'weather_code',
    'temperature_2m',
    'precipitation',
    'precipitation_probability',
  ]);
}

function withRequiredVariables(variables: string[] | undefined, required: string[]): string[] {
  const result = [...(variables ?? [])];

  for (const variable of required) {
    if (!result.includes(variable)) {
      result.push(variable);
    }
  }

  return result;
}

function buildWeatherRows(period: 'daily' | 'hourly', id: string, name: string, settings: WeatherCodeBlockSettings, weatherData: WeatherData): Record<string, ProviderRowValue>[] {
  const hourly = period === 'hourly';
  const fields = hourly ? HOURLY_FIELDS : DAILY_FIELDS;
  const { units } = settings;

  return weatherData.responses.flatMap(response => {
    const series = response[period];

    if (!series) return [];
    const { latitude, longitude } = response.coordinates;

    return series.time.map((time, index) => {
      const weatherCode = weatherCodeOrNull(valueAt(series, 'weather_code', index));
      const summary = hourly
        ? hourlyWeatherSummary({
          weatherCode, units,
          precipitation: numericValueAt(series, 'precipitation', index),
          precipitationProbability: numericValueAt(series, 'precipitation_probability', index),
          temperature: numericValueAt(series, 'temperature_2m', index),
        })
        : dailyWeatherSummary({
          weatherCode, units,
          precipitationSum: numericValueAt(series, 'precipitation_sum', index),
          precipitationProbability: numericValueAt(series, 'precipitation_probability_max', index),
          temperatureMax: numericValueAt(series, 'temperature_2m_max', index),
          temperatureMin: numericValueAt(series, 'temperature_2m_min', index),
        });

      const row: Record<string, ProviderRowValue> = {
        id,
        name: response.coordinates.name || name,
        location: locationString(latitude, longitude),
        latitude,
        longitude,
        icon: weatherIcon(weatherCode),
        description: summary,
        units,
        date: formatDateForZone(time, response.timezone),
        ...(hourly ? { time: formatDateTimeForZone(time, response.timezone), hour: hourForZone(time, response.timezone) } : {}),
        timezone: response.timezone,
        timezone_abbreviation: response.timezoneAbbreviation,
        utc_offset_seconds: response.utcOffsetSeconds,
        weather_summary: summary,
        weather_code: weatherCode,
      };

      for (const field of fields) row[field] = valueAt(series, field, index);
      row.data_json = dataJsonForIndex(series, index);

      return row;
    });
  });
}

function valueAt(series: WeatherSeries, variable: string, index: number): ProviderRowValue {
  const values = series[variable];

  if (!Array.isArray(values)) return null;

  return toProviderValue(values[index]);
}

function numericValueAt(series: WeatherSeries, variable: string, index: number): number | null {
  const value = valueAt(series, variable, index);

  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function weatherIcon(weatherCode: number | null): string | null {
  return weatherCode === null ? null : getWeatherEmoji(weatherCode);
}

function dailyWeatherSummary(options: {
  weatherCode: number | null;
  precipitationSum: number | null;
  precipitationProbability: number | null;
  temperatureMax: number | null;
  temperatureMin: number | null;
  units: WeatherCodeBlockSettings['units'];
}): string | null {
  const parts: string[] = [];

  if (options.temperatureMin !== null && options.temperatureMax !== null) {
    parts.push(`${formatTemperature(options.temperatureMin)}-${formatTemperature(options.temperatureMax)}`);
  }

  parts.push(...baseWeatherSummaryParts(options.weatherCode));
  appendPrecipitationSummary(parts, {
    amount: options.precipitationSum,
    probability: options.precipitationProbability,
    units: options.units,
  });

  return parts.length > 0 ? parts.join(', ') : null;
}

function hourlyWeatherSummary(options: {
  weatherCode: number | null;
  precipitation: number | null;
  precipitationProbability: number | null;
  temperature: number | null;
  units: WeatherCodeBlockSettings['units'];
}): string | null {
  const parts: string[] = [];

  if (options.temperature !== null) {
    parts.push(formatTemperature(options.temperature));
  }

  parts.push(...baseWeatherSummaryParts(options.weatherCode));
  appendPrecipitationSummary(parts, {
    amount: options.precipitation,
    probability: options.precipitationProbability,
    units: options.units,
  });

  return parts.length > 0 ? parts.join(', ') : null;
}

function baseWeatherSummaryParts(weatherCode: number | null): string[] {
  return weatherCode === null ? [] : [getWeatherDescription(weatherCode)];
}

function appendPrecipitationSummary(parts: string[], options: { amount: number | null; probability: number | null; units: WeatherCodeBlockSettings['units'] }): void {
  const amount = options.amount ?? 0;
  const probability = options.probability ?? 0;
  const hasAmount = amount > 0;
  const hasProbability = probability > 0;

  if (!hasAmount && !hasProbability) {
    return;
  }

  if (hasAmount && hasProbability) {
    parts.push(`${formatPrecipitationAmount(amount, options.units)} precip (${Math.round(probability)}%)`);
  } else if (hasAmount) {
    parts.push(`${formatPrecipitationAmount(amount, options.units)} precip`);
  } else {
    parts.push(`${Math.round(probability)}% precip`);
  }
}

function formatTemperature(value: number): string {
  return `${Math.round(value)}°`;
}

function dataJsonForIndex(series: WeatherSeries, index: number): string {
  const values = Object.fromEntries(
    Object.entries(series)
      .filter(([key]) => key !== 'time')
      .map(([key, seriesValues]) => [key, Array.isArray(seriesValues) ? toProviderValue(seriesValues[index]) : null])
  );

  return JSON.stringify(values);
}

function toProviderValue(value: unknown): ProviderRowValue {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;

  return JSON.stringify(value) ?? null;
}

function formatDateForZone(date: Date, timeZone: string): string {
  const parts = datePartsForZone(date, timeZone);

  return `${parts.year}-${parts.month}-${parts.day}`;
}

function formatDateTimeForZone(date: Date, timeZone: string): string {
  const parts = datePartsForZone(date, timeZone);

  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

function hourForZone(date: Date, timeZone: string): number {
  return Number(datePartsForZone(date, timeZone).hour);
}

function datePartsForZone(date: Date, timeZone: string): Record<string, string> {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  return Object.fromEntries(formatter.formatToParts(date).map(part => [part.type, part.value]));
}

export function weatherTableDefinitions(): ProviderTableDefinition[] {
  return [createDailyTableDefinition(), createHourlyTableDefinition()];
}

type WeatherTable = ProviderTableDefinition & { retiredIndexes: ProviderIndexDefinition[] };

function locationColumns() {
  return [
    textColumn('id', false),
    textColumn('name'),
    textColumn('location', false),
    realColumn('latitude', false),
    realColumn('longitude', false),
    textColumn('icon'),
    textColumn('description'),
    textColumn('units', false),
    textColumn('date', false),
  ];
}

function createDailyTableDefinition(): WeatherTable {
  return {
    name: DAILY_TABLE,
    description: 'Daily weather data populated by Places Environment weather definitions.',
    primaryKey: ['id', 'latitude', 'longitude', 'date'],
    defaultStaleAfterMs: DAILY_STALE_AFTER_MS,
    columns: [
      ...locationColumns(),
      textColumn('timezone'),
      textColumn('timezone_abbreviation'),
      integerColumn('utc_offset_seconds'),
      textColumn('weather_summary'),
      realColumn('weather_code'),
      ...DAILY_FIELDS.map(field => field === 'sunrise' || field === 'sunset' ? textColumn(field) : realColumn(field)),
      textColumn('data_json'),
    ],
    indexes: [
      { name: 'idx_weather_daily_date', columns: ['date'] },
      { name: 'idx_weather_daily_id_date', columns: ['id', 'date'] },
    ],
    retiredIndexes: [
      { name: 'idx_weather_daily_id_location_date', columns: ['id', 'latitude', 'longitude', 'date'] },
    ],
  };
}

function createHourlyTableDefinition(): WeatherTable {
  return {
    name: HOURLY_TABLE,
    description: 'Hourly weather data populated by Places Environment weather definitions.',
    primaryKey: ['id', 'latitude', 'longitude', 'time'],
    defaultStaleAfterMs: HOURLY_STALE_AFTER_MS,
    columns: [
      ...locationColumns(),
      textColumn('time', false),
      integerColumn('hour'),
      textColumn('timezone'),
      textColumn('timezone_abbreviation'),
      integerColumn('utc_offset_seconds'),
      textColumn('weather_summary'),
      realColumn('weather_code'),
      ...HOURLY_FIELDS.map(field => realColumn(field)),
      textColumn('data_json'),
    ],
    indexes: [
      { name: 'idx_weather_hourly_date', columns: ['date'] },
      { name: 'idx_weather_hourly_id_time', columns: ['id', 'time'] },
      { name: 'idx_weather_hourly_time', columns: ['time'] },
    ],
    retiredIndexes: [
      { name: 'idx_weather_hourly_id_location_time', columns: ['id', 'latitude', 'longitude', 'time'] },
    ],
  };
}
