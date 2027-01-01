import type { WeatherCodeBlockSettings } from './WeatherDataService';

export function weatherTimeWindow(settings: WeatherCodeBlockSettings, now = new Date()) {
  const { startTime, endTime, startTimeOffset, endTimeOffset } = settings;
  const reference = new Date(now).setMinutes(0, 0, 0);
  const overnight = startTimeOffset === undefined && endTimeOffset === undefined
    && startTime !== undefined && endTime !== undefined && startTime > endTime;

  return (time: Date, hour: number): boolean => {
    const offset = (time.getTime() - reference) / 3600000;
    const afterStart = startTimeOffset !== undefined ? offset >= startTimeOffset : startTime === undefined || hour >= startTime;
    const beforeEnd = endTimeOffset !== undefined ? offset <= endTimeOffset : endTime === undefined || hour <= endTime;

    return overnight ? afterStart || beforeEnd : afterStart && beforeEnd;
  };
}
