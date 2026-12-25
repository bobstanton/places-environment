import type { ExtensionBlockInput } from 'places-shared/settings';
import * as _placesDom from 'places-shared/utils';
import { RenderLifetime as Component, type BlockRenderContext as MarkdownPostProcessorContext } from "places-shared/ui";
import { renderKnapTemplate } from "places-shared/services";
import { renderFreshnessIndicator } from './FreshnessIndicator';
import { BaseEnvironmentProcessor } from './BaseEnvironmentProcessor';
import type { EnvironmentPluginHost } from './EnvironmentPluginHost';
import { WeatherDataService, WeatherCodeBlockSettings, WeatherData, WeatherCodeBlockDefaultSettings } from '../weather/WeatherDataService';
import { getWeatherEmoji, getWeatherDescription } from '../weather/WeatherCodeUtilities';
import { renderSettingsTraceIfRequested } from './SettingsDebugTrace';
import { appendOpenMeteoAttribution } from './WeatherAttribution';

interface TemplateHelpers {
  formatDate: (d: Date) => string;
  formatTime: (d: Date) => string;
  formatDateTime: (d: Date) => string;
  formatTemp: (v: number) => string;
  formatSpeed: (v: number) => string;
  formatPrecip: (v: number) => string;
  weatherEmoji: (code: number) => string;
  weatherDescription: (code: number) => string;
}

const DEFAULT_TEMPLATE = '{% if current %}{{ current.weather_code | weather_emoji }} {{ current.temperature_2m | format_temp }} {{ current.weather_code | weather_description }}{% endif %}';

export class WeatherTemplateProcessor extends BaseEnvironmentProcessor {
  private renderDisposers = new WeakMap<HTMLElement, () => void>();
  private weatherDataService: WeatherDataService;

  constructor(plugin: EnvironmentPluginHost, weatherDataService: WeatherDataService) {
    super(plugin);
    this.weatherDataService = weatherDataService;
  }

  async processCodeBlock(source: ExtensionBlockInput, el: HTMLElement, ctx: MarkdownPostProcessorContext): Promise<void> {
    this.renderDisposers.get(el)?.();
    let disposed = false;
    let generation = 0;
    let component: Component | undefined;
    const dispose = (): void => {
      disposed = true;
      component?.unload();
      component = undefined;
      if (this.renderDisposers.get(el) === dispose) this.renderDisposers.delete(el);
    };

    this.renderDisposers.set(el, dispose);
    this.plugin.registerCleanup(el, ctx, dispose);

    const render = async (forceRefresh: boolean): Promise<HTMLElement> => {
      if (disposed) return el;
      const version = ++generation;
      const isCurrent = (): boolean => !disposed && generation === version;

      try {
        const { settings, template } = await this.parseSourceWithTemplate(source, ctx);

        if (!isCurrent()) return el;
        settings.forceRefresh = forceRefresh;
        const weatherData = await this.weatherDataService.getWeatherData(settings);

        if (!isCurrent()) return el;
        component?.unload();
        component = undefined;
        this.clearOutput(el);
        const container = _placesDom.createDiv(el, 'weather-template-wrapper');
        const owner = new Component();

        owner.load();
        component = owner;
        await this.renderTemplate(container, weatherData, settings, template, ctx, owner, isCurrent);
        if (!isCurrent()) return el;
        renderFreshnessIndicator(container, weatherData.metadata);
        renderSettingsTraceIfRequested(container, source, ctx, this.plugin, 'places-weather-template', WeatherCodeBlockDefaultSettings, settings);
        this.addFloatingRefreshButton(container, {
          label: 'Refresh template', ctx, source,
          errorEl: el,
          onRefresh: async () => { await render(true); },
        });

        return container;
      } catch (error) {
        if (!isCurrent()) return el;
        component?.unload();
        component = undefined;

        throw error;
      }
    };

    await this.renderCodeBlock(source, el, ctx, {
      errorMessage: 'Failed to render weather template', refreshLabel: 'Refresh template', render,
    });
  }

  private async parseSourceWithTemplate(source: ExtensionBlockInput, ctx: MarkdownPostProcessorContext): Promise<{ settings: WeatherCodeBlockSettings; template: string }> {
    const templateFile = source.settings.text('templateFile')?.trim();
    const settings = this.weatherDataService.parseCodeBlockSettings(source.settings, ctx);

    if (!templateFile) return { settings, template: source.template?.trim() || DEFAULT_TEMPLATE };
    if (!this.plugin.readKnapTemplateFile) throw new Error('This host does not support Knap template files.');

    return { settings, template: await this.plugin.readKnapTemplateFile(templateFile, ctx.sourcePath) };
  }

  private async renderTemplate(el: HTMLElement, weatherData: WeatherData, settings: WeatherCodeBlockSettings, template: string, ctx: MarkdownPostProcessorContext, component: Component, isCurrent: () => boolean): Promise<void> {
    this.clearOutput(el);
    _placesDom.addClass(el, 'weather-template-container');

    const response = weatherData.responses[0];

    if (!response) throw new Error('No weather data available for this template.');
    const timezone = response.timezone;

    const h = this.createHelpers(settings, timezone);

    const current = response.current || null;
    const hourly = response.hourly || null;
    const daily = response.daily || null;
    const coordinates = response.coordinates;

    const contentDiv = _placesDom.createDiv(el, 'weather-template-content');

    if (!this.plugin.renderMarkdown) throw new Error('This host does not support Markdown weather templates.');
    const series = (value: typeof response.hourly | null): Record<string, unknown> | null => value
      ? Object.fromEntries(Object.entries(value).map(([key, values]) => [key, values.map((item: number | Date | null) => item instanceof Date ? item.toISOString() : item)])) : null;
    const numberFilter = (format: (value: number) => string) => (value: unknown): string =>
      value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? '' : format(Number(value));
    const dateFilter = (format: (value: Date) => string) => (value: unknown): string => {
      if (typeof value !== 'string' && typeof value !== 'number') return '';
      const date = new Date(value);

      return Number.isNaN(date.getTime()) ? '' : format(date);
    };
    const markdown = await renderKnapTemplate(template, {
      current, hourly: series(hourly), daily: series(daily), minutely15: series(response.minutely15),
      coordinates, units: settings.units, timezone,
    }, {
      format_temp: numberFilter(h.formatTemp), format_speed: numberFilter(h.formatSpeed),
      format_precip: numberFilter(h.formatPrecip), weather_emoji: numberFilter(h.weatherEmoji),
      weather_description: numberFilter(h.weatherDescription),
      format_date: dateFilter(h.formatDate), format_time: dateFilter(h.formatTime), format_datetime: dateFilter(h.formatDateTime),
    });

    if (!isCurrent()) return;
    await this.plugin.renderMarkdown(markdown, contentDiv, ctx.sourcePath, component);

    if (!isCurrent()) {
      component.unload();

      return;
    }

    const attribution = _placesDom.createDiv(el, 'weather-attribution');

    appendOpenMeteoAttribution(attribution);
  }

  private createHelpers(settings: WeatherCodeBlockSettings, timezone: string): TemplateHelpers {
    const units = settings.units;

    return {
      // Uses the forecast timezone for DST-correct display.
      formatDate: (d: Date) => {
        if (!(d instanceof Date)) d = new Date(d);

        return d.toLocaleDateString('en-US', {
          weekday: 'long',
          month: 'short',
          day: 'numeric',
          timeZone: timezone
        });
      },

      formatTime: (d: Date) => {
        if (!(d instanceof Date)) d = new Date(d);

        return d.toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
          timeZone: timezone
        });
      },

      formatDateTime: (d: Date) => {
        if (!(d instanceof Date)) d = new Date(d);

        return d.toLocaleString('en-US', {
          weekday: 'long',
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
          timeZone: timezone
        });
      },

      formatTemp: (v: number) => {
        const symbol = units === 'imperial' ? '°F' : '°C';

        return `${Math.round(v)}${symbol}`;
      },

      formatSpeed: (v: number) => {
        const symbol = units === 'imperial' ? 'mph' : 'km/h';

        return `${Math.round(v)} ${symbol}`;
      },

      formatPrecip: (v: number) => {
        const symbol = units === 'imperial' ? 'in' : 'mm';

        return `${v.toFixed(1)} ${symbol}`;
      },

      weatherEmoji: getWeatherEmoji,
      weatherDescription: getWeatherDescription,
    };
  }
}
