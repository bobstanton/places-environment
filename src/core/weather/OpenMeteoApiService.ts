import { WEATHER_UNITS } from './WeatherUnits';
import { getErrorMessage } from "places-shared/utils";
import { fetchWeatherApi } from 'openmeteo';
import { UnitsSystem } from "places-shared/units";
import type { NamedCoordinate } from "places-shared/geo";
import { conditionalProps, DateParser } from "places-shared/settings";
import { trackApiUsage, type ApiUsageOrigin, type ApiUsageRecorder } from "places-shared/services";

const OPEN_METEO_USAGE = { provider: 'open-meteo', service: 'weather' } as const;

export type { NamedCoordinate };

export type CellSelection = 'land' | 'sea' | 'nearest';

export interface WeatherRequest {
  coordinates: NamedCoordinate[];
  current: string[];           
  minutely15: string[];        
  hourly: string[];            
  daily: string[];             
  startDate: string | null;    
  endDate: string | null;      
  forecastDays: number;        
  units: UnitsSystem;
  cellSelection: CellSelection;  
  origin?: ApiUsageOrigin;
}

export interface WeatherResponse {
  historicalSource?: string;
  coordinates: NamedCoordinate;
  timezone: string;
  timezoneAbbreviation: string;
  utcOffsetSeconds: number;
  current?: Record<string, number | string>;
  minutely15?: {
    time: Date[];
    [variable: string]: (number | Date | null)[] | Date[];
  };
  hourly?: {
    time: Date[];
    [variable: string]: (number | Date | null)[] | Date[];
  };
  daily?: {
    time: Date[];
    [variable: string]: (number | Date | null)[] | Date[];
  };
}

export class OpenMeteoApiService {
  private readonly API_URL = 'https://api.open-meteo.com/v1/forecast';

  constructor(private usage?: ApiUsageRecorder) {}

  async getWeather(request: WeatherRequest): Promise<WeatherResponse[]> {
    if (request.coordinates.length === 0) {
      return [];
    }

    const today = DateParser.formatDateISO(new Date());
    if (request.startDate && request.endDate && request.startDate < today && (request.daily.length || request.hourly.length)) {
      const end = request.endDate < today ? request.endDate : new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
      const recent = Date.parse(end) > Date.parse(today) - 7 * 86400000;
      const probability = [...request.daily, ...request.hourly].some(field => field.includes("probability"));
      const archivedForecast = request.startDate >= "2022-01-01" && (recent || probability);
      const url = archivedForecast ? "https://historical-forecast-api.open-meteo.com/v1/forecast" : "https://archive-api.open-meteo.com/v1/archive";
      const past = await this.requestForecast({ ...request, endDate: end, current: [], minutely15: [] }, url);
      for (const response of past) response.historicalSource = archivedForecast ? "Archived forecast" : "Historical reanalysis";
      if (request.endDate < today && !request.current.length && !request.minutely15.length) return past;
      const live = await this.requestForecast({
        ...request, startDate: today, endDate: request.endDate < today ? today : request.endDate,
        daily: request.endDate < today ? [] : request.daily, hourly: request.endDate < today ? [] : request.hourly,
      }, this.API_URL);
      return past.map((response, index) => {
        const next = live[index];
        if (!next) throw new Error("Incomplete weather response.");
        for (const resolution of ["daily", "hourly"] as const) {
          const before = response[resolution];
          const after = next[resolution];
          if (before && after) {
            for (const key of Object.keys(before)) {
              if (!after[key]) throw new Error(`Missing forecast field ${key}.`);
              before[key] = [...before[key], ...after[key]];
            }
          }
        }
        return { ...response, current: next.current, minutely15: next.minutely15 };
      });
    }
    return this.requestForecast(request, this.API_URL);
  }

  private async requestForecast(request: WeatherRequest, url: string): Promise<WeatherResponse[]> {
    const unitParams = WEATHER_UNITS[request.units].request;
    const hasDateRange = request.startDate || request.endDate;
    const hasMinutely15 = request.minutely15.length > 0;

    const params: Record<string, string | string[] | number | number[] | boolean> = {
      latitude: request.coordinates.map(c => c.latitude),
      longitude: request.coordinates.map(c => c.longitude),
      timezone: request.coordinates.map(() => 'auto'),
      ...unitParams,
      cell_selection: request.cellSelection,
      ...conditionalProps({
        start_date: hasDateRange ? request.startDate : null,
        end_date: hasDateRange ? request.endDate : null,
        forecast_days: [!hasDateRange, request.forecastDays],
        current: [request.current.length > 0, request.current],
        minutely_15: [hasMinutely15, request.minutely15],
        hourly: [request.hourly.length > 0, request.hourly],
        daily: [request.daily.length > 0, request.daily],
      })
    };

    try {
      const apiResponses = await trackApiUsage(this.usage, { ...OPEN_METEO_USAGE, ...(request.origin ? { origin: request.origin } : {}) }, () => fetchWeatherApi(url, params));

      if (apiResponses.length !== request.coordinates.length) {
        throw new Error('No response from Open-Meteo API');
      }

      const weatherResponses: WeatherResponse[] = [];

      for (let i = 0; i < apiResponses.length; i++) {
        const response = apiResponses[i];
        const coord = request.coordinates[i];

        const weatherResponse: WeatherResponse = {
          coordinates: coord, 
          timezone: response.timezone() || 'UTC',
          timezoneAbbreviation: response.timezoneAbbreviation() || 'UTC',
          utcOffsetSeconds: response.utcOffsetSeconds() || 0
        };

        const { utcOffsetSeconds, timezone } = weatherResponse;

        if (request.current.length > 0) {
          const current = response.current();

          if (current) {
            weatherResponse.current = {
              time: this.correctTimestamp(Number(current.time()), utcOffsetSeconds, timezone).toISOString()
            };
            request.current.forEach((variable, index) => {
              const value = current.variables(index)?.value();

              if (value !== undefined) {
                weatherResponse.current![variable] = value;
              }
            });
          }
        }

        if (request.minutely15.length > 0) {
          const minutely15 = response.minutely15();

          if (minutely15) {
            const times = this.buildTimeArray(minutely15.time(), minutely15.timeEnd(), minutely15.interval(), utcOffsetSeconds, timezone);

            weatherResponse.minutely15 = { time: times };
            request.minutely15.forEach((variable, index) => {
              const values = minutely15.variables(index)?.valuesArray();

              if (values) {
                weatherResponse.minutely15![variable] = Array.from(values).map(v => Number.isNaN(v) ? null : v);
              }
            });
          }
        }

        if (request.hourly.length > 0) {
          const hourly = response.hourly();

          if (hourly) {
            const times = this.buildTimeArray(hourly.time(), hourly.timeEnd(), hourly.interval(), utcOffsetSeconds, timezone);

            weatherResponse.hourly = { time: times };
            request.hourly.forEach((variable, index) => {
              const values = hourly.variables(index)?.valuesArray();

              if (values) {
                weatherResponse.hourly![variable] = Array.from(values).map(v => Number.isNaN(v) ? null : v);
              }
            });
          }
        }

        if (request.daily.length > 0) {
          const daily = response.daily();

          if (daily) {
            const times = this.buildTimeArray(daily.time(), daily.timeEnd(), daily.interval(), utcOffsetSeconds, timezone);

            weatherResponse.daily = { time: times };
            request.daily.forEach((variable, index) => {
              const dailyVar = daily.variables(index);

              if (!dailyVar) return;

              if (variable === 'sunrise' || variable === 'sunset') {
                const length = dailyVar.valuesInt64Length();
                const dates: (Date | null)[] = [];

                for (let j = 0; j < length; j++) {
                  const ts = dailyVar.valuesInt64(j);

                  dates.push(ts !== null ? this.correctTimestamp(Number(ts), utcOffsetSeconds, timezone) : null);
                }

                weatherResponse.daily![variable] = dates;
              } else {
                const values = dailyVar.valuesArray();

                if (values) {
                  weatherResponse.daily![variable] = Array.from(values).map(v => Number.isNaN(v) ? null : v);
                }
              }
            });
          }
        }

        weatherResponses.push(weatherResponse);
      }

      return weatherResponses;
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      const coordsStr = request.coordinates.map(c =>
        c.name || `${c.latitude}, ${c.longitude}`
      ).join('; ');

      throw new Error(`Failed to fetch weather data for ${coordsStr}: ${errorMessage}`, { cause: error });
    }
  }

  // Open-Meteo supplies one UTC offset for the whole response, including dates
  // across DST transitions.
  private buildTimeArray(startSeconds: bigint, endSeconds: bigint, intervalSeconds: number, utcOffsetSeconds: number, timezone: string): Date[] {
    const times: Date[] = [];
    const start = Number(startSeconds);
    const end = Number(endSeconds);

    const startOffset = this.getTimezoneOffsetSeconds(new Date(start * 1000), timezone);
    const lastTs = end - intervalSeconds;
    const endOffset = lastTs > start ? this.getTimezoneOffsetSeconds(new Date(lastTs * 1000), timezone) : startOffset;

    if (startOffset === utcOffsetSeconds && endOffset === utcOffsetSeconds) {
      for (let t = start; t < end; t += intervalSeconds) {
        times.push(new Date(t * 1000));
      }
    } else {
      for (let t = start; t < end; t += intervalSeconds) {
        times.push(this.correctTimestamp(t, utcOffsetSeconds, timezone));
      }
    }

    return times;
  }

  private correctTimestamp(utcSeconds: number, utcOffsetSeconds: number, timezone: string): Date {
    const localSeconds = utcSeconds + utcOffsetSeconds;
    const actualOffset = this.getTimezoneOffsetSeconds(new Date(utcSeconds * 1000), timezone);

    return new Date((localSeconds - actualOffset) * 1000);
  }

  private getTimezoneOffsetSeconds(date: Date, timezone: string): number {
    const utcStr = date.toLocaleString('en-US', { timeZone: 'UTC' });
    const localStr = date.toLocaleString('en-US', { timeZone: timezone });

    return (new Date(localStr).getTime() - new Date(utcStr).getTime()) / 1000;
  }
}
