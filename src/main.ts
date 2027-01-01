import type { ExtensionBlockInput } from 'places-shared/settings';
import { DemElevationService } from 'places-shared/services';
import { demTileLoader } from 'places-shared/obsidian/map';
import { NoaaOverlayCache } from './services/NoaaOverlayCache';
import { createNoaaOverlayHelp } from './code-block-processor/NoaaOverlayHelp';
import { MAPTERHORN_IMAGERY, TERRAIN_TILES, ENVIRONMENT_BLOCK_SYNTAX, SYNCED_CACHE_KEYS, createNoaaOverlayPresets } from 'places-environment/core';
import { registerCodeBlockActions } from 'places-shared/obsidian/ui';
import { Plugin, App, Setting, MarkdownPostProcessorContext, MarkdownRenderer, Component, type SettingGroupItem } from 'obsidian';
import { NoaaApiService } from 'places-environment/core';
import { getLocationStringFromFrontmatter } from 'places-shared/obsidian/utils';
import { SolarApiService } from 'places-environment/core';
import { TideDataService } from 'places-environment/core';
import { TideTableProcessor } from 'places-environment/core/blocks/TideTableProcessor';
import { TideCardsProcessor } from 'places-environment/core/blocks/TideCardsProcessor';
import { TideChartProcessor } from 'places-environment/core/blocks/TideChartProcessor';
import { UnitsSystem } from "places-shared/units";

import { SolarTableProcessor } from 'places-environment/core/blocks/SolarTableProcessor';
import { SolarChartProcessor } from 'places-environment/core/blocks/SolarChartProcessor';

import { WeatherDataService } from './services/WeatherDataService';
import { WeatherProcessor } from 'places-environment/core/blocks/WeatherProcessor';
import { WeatherChartProcessor } from 'places-environment/core/blocks/WeatherChartProcessor';
import { WeatherTableProcessor } from 'places-environment/core/blocks/WeatherTableProcessor';
import { WeatherTemplateProcessor } from 'places-environment/core/blocks/WeatherTemplateProcessor';
import { WeatherHelpProcessor } from './code-block-processor/WeatherHelpProcessor';
import { DisposerRenderChild } from './code-block-processor/DisposerRenderChild';
import {
  createPlacesWeatherProvider, createPlacesTideProvider, createPlacesSolarProvider,
  WEATHER_DEFINITION_LANGUAGE, TIDE_DEFINITION_LANGUAGE, SOLAR_DEFINITION_LANGUAGE,
} from 'places-environment/core';
import { declareVaultQueryProviderBlockLanguages, registerVaultQueryTableProviders, type ManagedVaultQueryTableProviderRegistration } from 'vaultquery/api';

import { IPlaceExtensionSettings, IPlacesExtensionHostSettings } from "places-shared/settings";
import { readKnapTemplateFile, IPlacePluginExtension, IPlacePluginExtensionExports, IPlacesHostServices, registerPlaceExtensionLifecycle, PLACES_EXTENSION_API_VERSION, type ExtensionSettingsGroup } from "places-shared/obsidian/services";
import { decodeCachePayload, encodeCachePayload, isZstdCachePayload, type ZstdCachePayload, getErrorMessage, isRecord, scalarToString, ICacheEntry, renderError, logger, configureRequestLogging } from "places-shared/utils";
import { createFloatingRefreshButton } from "places-shared/obsidian/ui";

import { ALL_CODE_BLOCK_DEFINITIONS, ALL_HIGHLIGHT_CONFIGS } from './CodeBlockDefinitions';
import { DEFAULT_MAX_CACHE_ENTRIES, evictOrdinaryCacheEntries, parseMaxCacheEntries } from './services/PersistentCachePolicy';
import { createWeatherPopupRenderer } from './popup/WeatherPopupRenderer';

import './styles.css';

const DEFAULT_SETTINGS: Record<string, string> = {
  enableCache: 'true',
  maxCacheEntries: String(DEFAULT_MAX_CACHE_ENTRIES),
};

type SyncedEntry = ICacheEntry & { d: ZstdCachePayload };

function isSyncedEntry(key: string, entry: unknown): entry is SyncedEntry {
  const { weather, tides, stations, solar } = SYNCED_CACHE_KEYS;

  return (key === stations || key === solar || key.startsWith(`${weather}:`) || key.startsWith(`${tides}:`))
    && isRecord(entry) && entry.k === key && typeof entry.t === 'number' && isZstdCachePayload(entry.d);
}

export default class PlacesEnvironmentPlugin extends Plugin implements IPlacePluginExtension {
  readonly settingsDefaults = DEFAULT_SETTINGS;
  private extensionSettings!: IPlaceExtensionSettings;
  private mainSettings!: IPlacesExtensionHostSettings;
  private hostServices!: IPlacesHostServices;
  private readonly overlayCache = new NoaaOverlayCache(() => this.app.vault.getName(), () => parseMaxCacheEntries(this.extensionSettings?.maxCacheEntries));
  private cacheData: Record<string, SyncedEntry> = {};
  private decodedCacheData = new Map<string, { t: number; d: unknown }>();
  private cacheSaveTimer: number | null = null;
  private cacheDirty = false;
  private cacheIo = Promise.resolve();
  private cacheClearedAt = 0;
  private vaultQueryTables: ManagedVaultQueryTableProviderRegistration | null = null;
  private vaultQueryRegistration: Promise<ManagedVaultQueryTableProviderRegistration> | null = null;

  getPlaceExports(_app: App, extensionSettings: IPlaceExtensionSettings, mainSettings: IPlacesExtensionHostSettings, host: IPlacesHostServices): IPlacePluginExtensionExports {
    configureRequestLogging(mainSettings.developerMode);

    this.extensionSettings = extensionSettings;
    this.mainSettings = mainSettings;
    this.hostServices = host;

    const cacheStore = {
      get: (key: string) => this.get(key),
      set: (key: string, data: unknown) => this.set(key, data),
    };

    const solarService = new SolarApiService(cacheStore, host.apiUsage);
    const tideDataService = new TideDataService(new NoaaApiService(cacheStore, host.apiUsage), this, solarService);
    const weatherDataService = new WeatherDataService(this);

    const overlays = createNoaaOverlayHelp(createNoaaOverlayPresets({
      get: (key, retention) => this.overlayCache.get(key, retention),
      set: (key, data, retention) => this.overlayCache.set(key, data, retention),
      apiUsage: host.apiUsage,
    }, () => extensionSettings.enableCache !== 'false'));

    void this.registerVaultQueryProviders(weatherDataService, tideDataService, solarService);

    return {
      apiVersion: PLACES_EXTENSION_API_VERSION,
      providers: Object.entries(TERRAIN_TILES).map(([name, dem]) => ({
        name, terrain: { getDemSource: () => dem }, elevation: new DemElevationService(name, dem, demTileLoader(name)),
      })),
      overlayPresets: [MAPTERHORN_IMAGERY, ...overlays.overlayPresets],
      codeBlockProcessors: [...this.getCodeBlockProcessors(tideDataService, solarService, weatherDataService), ...overlays.codeBlockProcessors],
      codeBlockDefinitions: ALL_CODE_BLOCK_DEFINITIONS,
      highlightConfigs: ALL_HIGHLIGHT_CONFIGS,
      popupRenderers: [createWeatherPopupRenderer()],
      settingsGroup: this.settingsGroup(extensionSettings),
      dispose: () => this.disposeVaultQueryProviders(),
    };
  }

  override async onload() {
    declareVaultQueryProviderBlockLanguages(this.app, [WEATHER_DEFINITION_LANGUAGE, TIDE_DEFINITION_LANGUAGE, SOLAR_DEFINITION_LANGUAGE]);
    await this.onExternalSettingsChange();

    registerPlaceExtensionLifecycle(this);
  }
  
  private createEnvironmentBlock(type: string, label: string, handler: (source: ExtensionBlockInput, el: HTMLElement, ctx: MarkdownPostProcessorContext) => void | Promise<void>, refreshLabel?: string): NonNullable<IPlacePluginExtensionExports['codeBlockProcessors']>[number] {
    return { blockType: type, sourceFormat: type.endsWith('-template') ? 'yaml-template' : 'yaml', indexDependencies: 'notes', ...ENVIRONMENT_BLOCK_SYNTAX, processor: async (source, el, ctx) => {
      try {
        await handler(source, el, ctx);
      } catch (error) {
        logger.scope('Places').error(`Error processing ${label}:`, error);

        if (refreshLabel) {
          this.renderRefreshableProcessorError(el, ctx, label, getErrorMessage(error), refreshLabel, async () => {
            await handler(source, el, ctx);
          });
        } else {
          this.renderProcessorError(el, label, getErrorMessage(error));
        }
      }
    }};
  }

  private getCodeBlockProcessors(tideDataService: TideDataService, solarService: SolarApiService, weatherDataService: WeatherDataService): NonNullable<IPlacePluginExtensionExports['codeBlockProcessors']> {
    const dataBlock = (processor: { processCodeBlock(source: ExtensionBlockInput, el: HTMLElement, ctx: MarkdownPostProcessorContext): Promise<void> }) => processor.processCodeBlock.bind(processor);
    const help = new WeatherHelpProcessor(this);

    return [
      this.createEnvironmentBlock("places-tide-table", "tide table", dataBlock(new TideTableProcessor(this, tideDataService)), "Refresh tide table"),
      this.createEnvironmentBlock("places-tide-cards", "tide cards", dataBlock(new TideCardsProcessor(this, tideDataService)), "Refresh tide cards"),
      this.createEnvironmentBlock("places-tide-chart", "tide chart", dataBlock(new TideChartProcessor(this, tideDataService)), "Refresh tide chart"),
      this.createEnvironmentBlock("places-solar-table", "solar table", dataBlock(new SolarTableProcessor(this, solarService)), "Refresh solar table"),
      this.createEnvironmentBlock("places-solar-chart", "solar chart", dataBlock(new SolarChartProcessor(this, solarService)), "Refresh solar chart"),
      this.createEnvironmentBlock("places-weather", "weather", dataBlock(new WeatherProcessor(this, weatherDataService)), "Refresh weather"),
      this.createEnvironmentBlock("places-weather-chart", "weather chart", dataBlock(new WeatherChartProcessor(this, weatherDataService)), "Refresh weather chart"),
      this.createEnvironmentBlock("places-weather-table", "weather table", dataBlock(new WeatherTableProcessor(this, weatherDataService)), "Refresh weather table"),
      this.createEnvironmentBlock("places-weather-template", "weather template", dataBlock(new WeatherTemplateProcessor(this, weatherDataService)), "Refresh weather template"),
      this.createEnvironmentBlock("places-tide-help", "tide help", (source, el, ctx) => help.processTideHelp(source, el, ctx)),
      this.createEnvironmentBlock("places-tide-table-help", "tide table help", (source, el, ctx) => help.processTideTableHelp(source, el, ctx)),
      this.createEnvironmentBlock("places-tide-cards-help", "tide cards help", (source, el, ctx) => help.processTideCardsHelp(source, el, ctx)),
      this.createEnvironmentBlock("places-tide-chart-help", "tide chart help", (source, el, ctx) => help.processTideChartHelp(source, el, ctx)),
      this.createEnvironmentBlock("places-solar-help", "solar help", (source, el, ctx) => help.processSolarHelp(source, el, ctx)),
      this.createEnvironmentBlock("places-solar-table-help", "solar table help", (source, el, ctx) => help.processSolarTableHelp(source, el, ctx)),
      this.createEnvironmentBlock("places-solar-chart-help", "solar chart help", (source, el, ctx) => help.processSolarChartHelp(source, el, ctx)),
      this.createEnvironmentBlock("places-weather-help", "weather help", (source, el, ctx) => help.processGeneralHelp(source, el, ctx)),
      this.createEnvironmentBlock("places-weather-chart-help", "weather chart help", (source, el, ctx) => help.processChartHelp(source, el, ctx)),
      this.createEnvironmentBlock("places-weather-table-help", "weather table help", (source, el, ctx) => help.processTableHelp(source, el, ctx)),
      this.createEnvironmentBlock("places-weather-template-help", "weather template help", (source, el, ctx) => help.processTemplateHelp(source, el, ctx)),
      this.createEnvironmentBlock("places-vaultquery-tables-help", "vaultquery tables help", (source, el, ctx) => help.processVaultQueryHelp(source, el, ctx)),
    ];
  }

  private async registerVaultQueryProviders(weatherDataService: WeatherDataService, tideDataService: TideDataService, solarService: SolarApiService): Promise<void> {
    if (this.vaultQueryRegistration !== null) {
      logger.scope('Places').info('[Environment VaultQuery] Provider registration skipped: managed registration already exists');

      return;
    }

    const registration = registerVaultQueryTableProviders(this.app, {
      pluginId: 'places-environment',
      providers: [
        createPlacesWeatherProvider(weatherDataService),
        createPlacesTideProvider(tideDataService),
        createPlacesSolarProvider(this, solarService),
      ],
      logger: {
        debug: message => logger.scope('Places').debug(message),
        info: message => logger.scope('Places').info(message),
        warn: message => logger.scope('Places').warn(message),
        error: (message, error) => logger.scope('Places').error(message, error),
      },
    });

    this.vaultQueryRegistration = registration;
    const tables = await registration;

    if (this.vaultQueryRegistration === registration) {
      this.vaultQueryTables = tables;
    }
  }

  override onunload() {
    this.overlayCache.close();
    if (this.cacheSaveTimer !== null) {
      window.clearTimeout(this.cacheSaveTimer);
      this.cacheSaveTimer = null;
    }

    void this.flushCacheSave();
    void this.disposeVaultQueryProviders();
  }

  private async disposeVaultQueryProviders(): Promise<void> {
    const registration = this.vaultQueryRegistration;
    const existingTables = this.vaultQueryTables;

    this.vaultQueryRegistration = null;
    this.vaultQueryTables = null;
    const tables = registration !== null ? await registration.catch(() => null) : existingTables;

    await tables?.dispose();
  }

  get(cacheKey: string, retention?: 'forever'): ICacheEntry | null {
    const entry = this.cacheData[cacheKey];

    if (entry && retention === 'forever' && entry.retention !== 'forever') {
      entry.retention = 'forever';
      this.scheduleCacheSave();
    }

    if (!entry) return null;

    const memo = this.decodedCacheData.get(cacheKey);

    if (memo?.t === entry.t) {
      return { ...entry, d: memo.d };
    }

    try {
      const decoded = decodeCachePayload(entry.d);

      this.decodedCacheData.set(cacheKey, { t: entry.t, d: decoded });

      return { ...entry, d: decoded };
    } catch (error) {
      logger.scope('Cache').warn('Failed to decode environmental cache entry', { cacheKey, error });

      return null;
    }
  }

  locationFromNote(sourcePath: string | undefined): string | null {
    return sourcePath ? getLocationStringFromFrontmatter(this.app, sourcePath) : null;
  }

  registerCleanup(el: HTMLElement, ctx: MarkdownPostProcessorContext, cleanup: () => void): void {
    ctx.addChild(new DisposerRenderChild(el, cleanup));
  }

  readKnapTemplateFile(reference: string, sourcePath: string): Promise<string> {
    return readKnapTemplateFile(this.app, reference, sourcePath);
  }

  renderMarkdown(markdown: string, container: HTMLElement, sourcePath: string, owner: import('places-shared/ui').RenderOwner): Promise<void> {
    const component = new Component();

    component.load();
    owner.register(() => component.unload());

    return MarkdownRenderer.render(this.app, markdown, container, sourcePath, component);
  }

  registerActions(container: HTMLElement, ctx: MarkdownPostProcessorContext): void {
    registerCodeBlockActions(container, ctx);
  }

  get apiUsage(): IPlacesHostServices['apiUsage'] {
    return this.hostServices?.apiUsage;
  }

  getDefaultUnits(): UnitsSystem {
    return this.mainSettings.units;
  }

  getHostServices(): IPlacesHostServices {
    return this.hostServices;
  }

  async set(cacheKey: string, data: unknown, retention?: 'forever'): Promise<void> {
    const timestamp = Math.max(Date.now(), this.cacheClearedAt + 1);
    const payload = encodeCachePayload(data);

    this.cacheData[cacheKey] = {
      k: cacheKey,
      t: timestamp,
      d: payload,
      ...(retention === 'forever' ? { retention } : {})
    };
    this.decodedCacheData.set(cacheKey, { t: timestamp, d: data });

    this.trimCache();
    this.scheduleCacheSave();
  }

  private trimCache(): void {
    const removed = evictOrdinaryCacheEntries(this.cacheData, parseMaxCacheEntries(this.extensionSettings?.maxCacheEntries));

    for (const key of removed) this.decodedCacheData.delete(key);
  }

  private async reloadCache(): Promise<void> {
    const saved: unknown = await this.loadData();

    if (saved === null && !(await this.app.vault.adapter.exists(`${this.manifest.dir}/data.json`))) return;
    if (!isRecord(saved) || !isRecord(saved.cacheData)) throw new Error('Invalid environment cache data.');

    if (typeof saved.cacheClearedAt === 'number' && saved.cacheClearedAt > this.cacheClearedAt) {
      this.cacheClearedAt = saved.cacheClearedAt;
      for (const [key, entry] of Object.entries(this.cacheData)) {
        if (entry.t <= this.cacheClearedAt) {
          delete this.cacheData[key];
          this.decodedCacheData.delete(key);
        }
      }
    }

    for (const [key, entry] of Object.entries(saved.cacheData)) {
      if (!isSyncedEntry(key, entry)) continue;
      const local = this.cacheData[key];

      if (entry.t <= this.cacheClearedAt || local?.t > entry.t) continue;
      if (local?.t === entry.t) {
        if (entry.retention === 'forever') local.retention = 'forever';
        continue;
      }
      this.cacheData[key] = entry;
      this.decodedCacheData.delete(key);
    }
    if (this.extensionSettings) this.trimCache();
  }

  override onExternalSettingsChange(): Promise<void> {
    return this.queueCacheIo('reload');
  }

  private queueCacheIo(action: 'reload' | 'save' | 'clear'): Promise<void> {
    const pending = this.cacheIo.then(async () => {
      if (action !== 'clear') await this.reloadCache();
      if (action !== 'reload') await this.saveData({ cacheData: { ...this.cacheData }, cacheClearedAt: this.cacheClearedAt });
    });

    this.cacheIo = pending.catch((error: unknown) => {
      if (action !== 'reload') this.cacheDirty = true;
      logger.scope('Cache').warn('Could not synchronize environment cache', error);
    });

    return action === 'clear' ? pending : this.cacheIo;
  }

  // saveData rewrites the whole multi-megabyte cache file. Writes are coalesced
  // into one debounced flush; at most the last two seconds of cache entries are
  // lost on a hard crash.
  private scheduleCacheSave(): void {
    this.cacheDirty = true;
    if (this.cacheSaveTimer !== null) return;
    this.cacheSaveTimer = window.setTimeout(() => {
      this.cacheSaveTimer = null;
      void this.flushCacheSave();
    }, 2000);
  }

  private async flushCacheSave(): Promise<void> {
    if (!this.cacheDirty) return;
    this.cacheDirty = false;

    await this.queueCacheIo('save');
  }

  getSize(): { count: number; sizeKB: number } {
    const count = Object.keys(this.cacheData).length;
    const sizeBytes = JSON.stringify(this.cacheData).length;
    const sizeKB = Math.round(sizeBytes / 1024 * 100) / 100;

    return { count, sizeKB };
  }

  async clear(): Promise<void> {
    this.cacheClearedAt = Date.now();
    this.cacheData = {};
    this.decodedCacheData.clear();
    this.cacheDirty = false;

    if (this.cacheSaveTimer !== null) {
      window.clearTimeout(this.cacheSaveTimer);
      this.cacheSaveTimer = null;
    }

    await Promise.all([this.queueCacheIo('clear'), this.overlayCache.clear()]);
  }

  private renderProcessorError(el: HTMLElement, processorType: string, message: string): void {
    el.empty();
    renderError(el, { icon: '⚠️', title: `${processorType} Error`, message });
  }

  private renderRefreshableProcessorError(el: HTMLElement, ctx: MarkdownPostProcessorContext, processorType: string, message: string, refreshLabel: string, onRefresh: () => Promise<void>): void {
    el.empty();
    const errorContainer = renderError(el, { icon: '⚠️', title: `${processorType} Error`, message });
    const buttonContainer = errorContainer.createDiv('places-floating-buttons');

    createFloatingRefreshButton({
      buttonContainer,
      ctx,
      ariaLabel: refreshLabel,
      onRefresh,
      onError: (error) => {
        this.renderRefreshableProcessorError(
          el,
          ctx,
          processorType,
          getErrorMessage(error),
          refreshLabel,
          onRefresh
        );
      }
    });
  }

  private settingsGroup(settings: IPlaceExtensionSettings): ExtensionSettingsGroup {
    const cacheItems: SettingGroupItem[] = [
      {
        name: 'Enable caching',
        control: { type: 'toggle', key: 'enableCache' },
      },
      {
        name: 'Maximum cached entries',
        desc: 'Applies separately to weather overlays on this device and to weather, tides, and solar data. Excludes permanent entries.',
        control: { type: 'number', key: 'maxCacheEntries', min: 1, max: 10000 },
      },
      {
        name: 'Cache information',
        render: (setting) => this.renderCacheInformation(setting),
      },
    ];
    const attributionItem: SettingGroupItem = {
      name: 'Data attribution',
      searchable: false,
      render: (setting) => {
        setting.settingEl.empty();
        this.renderAttribution(setting.settingEl);
      },
    };

    return {
      heading: 'Environment',
      category: 'feature',
      displayValue: () => settings.enableCache === 'false' ? 'Cache off' : 'Cache on',
      items: [
        { type: 'group', heading: 'Cache', items: cacheItems },
        { type: 'group', heading: 'Data sources', items: [attributionItem] },
      ],
      getValue: (key) => {
        if (key === 'enableCache') return settings.enableCache !== 'false';  
        if (key === 'maxCacheEntries') return parseMaxCacheEntries(settings.maxCacheEntries);

        return settings[key];
      },
      setValue: (key, value) => {
        if (key === 'enableCache') {
          settings.enableCache = String(value === true);

          return;
        }

        if (key === 'maxCacheEntries') {
          const maxEntries = parseMaxCacheEntries(scalarToString(value));

          settings.maxCacheEntries = String(maxEntries);
          this.trimCache();
          void this.overlayCache.trim();
          this.scheduleCacheSave();

          return;
        }

        settings[key] = scalarToString(value);
      },
    };
  }

  private renderAttribution(el: HTMLElement): void {
    const attributionEl = el.createDiv({ cls: 'places-environment-attribution' });

    const tideDataP = attributionEl.createEl('p');
    const tideDataStrong = tideDataP.createEl('strong');

    tideDataStrong.setText('🌊 Tide data:');
    tideDataP.appendText(' ');
    const tideDataLink = tideDataP.createEl('a');

    tideDataLink.href = 'https://tidesandcurrents.noaa.gov/';
    tideDataLink.target = '_blank';
    tideDataLink.rel = 'noopener';
    tideDataLink.setText('NOAA tides & currents');

    const solarDataP = attributionEl.createEl('p');
    const solarDataStrong = solarDataP.createEl('strong');

    solarDataStrong.setText('🌅 Sunrise/sunset data:');
    solarDataP.appendText(' ');
    const solarDataLink = solarDataP.createEl('a');

    solarDataLink.href = 'https://sunrise-sunset.org/';
    solarDataLink.target = '_blank';
    solarDataLink.rel = 'noopener';
    solarDataLink.setText('sunrise-sunset.org');

    const weatherDataP = attributionEl.createEl('p');
    const weatherDataStrong = weatherDataP.createEl('strong');

    weatherDataStrong.setText('🌤️ Weather data:');
    weatherDataP.appendText(' ');
    const weatherDataLink = weatherDataP.createEl('a');

    weatherDataLink.href = 'https://open-meteo.com/';
    weatherDataLink.target = '_blank';
    weatherDataLink.rel = 'noopener';
    weatherDataLink.setText('Weather data by Open-Meteo.com');

    const disclaimerP = attributionEl.createEl('p', { cls: 'places-environment-disclaimer' });

    disclaimerP.setText('These public data services are free to use. Their terms apply.');
  }

  private renderCacheInformation(setting: Setting): void {
    const { count, sizeKB } = this.getSize();
    const summary = `Weather, tides, and solar data use ${sizeKB} KB across ${count} entries.`;

    setting.setDesc(summary);
    void this.overlayCache.count().then(total => {
      if (total !== undefined) setting.setDesc(`${summary} weather overlays on this device have ${total} entries.`);
    });
    setting.addButton(button => {
      button.setButtonText('Clear cache');
      button.setDestructive();
      button.onClick(async () => {
        await this.clear();
        setting.setDesc('Cache empty.');
        button.setButtonText('Cache cleared');
        window.setTimeout(() => {
          button.setButtonText('Clear cache');
        }, 2000);
      });
    });
  }
}
