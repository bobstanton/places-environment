import type { ExtensionBlockInput } from 'places-shared/settings';
import * as _placesDom from 'places-shared/utils';
import { type BlockRenderContext as MarkdownPostProcessorContext } from "places-shared/ui";
import type { EnvironmentPluginHost } from './EnvironmentPluginHost';
import { NamedCoordinate, parseNamedCoordinate } from "places-shared/geo";
import { getErrorMessage, renderError as sharedRenderError } from "places-shared/utils";
import { createFloatingRefreshButton, beginLoading } from "places-shared/ui";
import { CodeBlockReader } from "places-shared/settings";

interface Disposable {
  destroy(): void;
}

export interface RenderErrorOptions {
  message: string;
  ctx?: MarkdownPostProcessorContext;
  source?: ExtensionBlockInput;
  onRefresh?: () => Promise<void>;
  refreshLabel?: string;
}

export interface CodeBlockRenderOptions {
  errorMessage: string;
  refreshLabel: string;
  render: (forceRefresh: boolean) => Promise<HTMLElement>;
  onError?: (error: unknown) => void;
}

export interface RefreshButtonOptions {
  label: string;
  buttonContainer?: HTMLElement;
  errorEl?: HTMLElement;
  ctx?: MarkdownPostProcessorContext;
  source?: ExtensionBlockInput;
  onRefresh: () => Promise<void>;
  onError?: (error: unknown) => void;
}

export abstract class BaseEnvironmentProcessor {
  private readonly chartsByElement = new Map<HTMLElement, Disposable[]>();
  private chartDisposerRegistered = new WeakSet<HTMLElement>();

  // Call before re-rendering the element.
  protected disposeTrackedCharts(el: HTMLElement): void {
    const charts = this.chartsByElement.get(el);

    if (!charts) return;
    for (const chart of charts) chart.destroy();
    this.chartsByElement.delete(el);
  }

  protected trackChart(el: HTMLElement, ctx: MarkdownPostProcessorContext, chart: Disposable): void {
    if (!this.chartDisposerRegistered.has(el)) {
      this.chartDisposerRegistered.add(el);
      this.plugin.registerCleanup(el, ctx, () => {
        this.disposeTrackedCharts(el);
        this.chartDisposerRegistered.delete(el);
      });
    }

    const charts = this.chartsByElement.get(el) ?? [];

    charts.push(chart);
    this.chartsByElement.set(el, charts);
  }

  protected clearOutput(el: HTMLElement): void {
    this.plugin.getHostServices?.()?.maps.disposeMapSurfaces(el);

    for (const owner of [...this.chartsByElement.keys()]) {
      if (owner === el || el.contains(owner)) this.disposeTrackedCharts(owner);
    }

    _placesDom.emptyElement(el);
  }

  protected plugin: EnvironmentPluginHost;

  constructor(plugin: EnvironmentPluginHost) {
    this.plugin = plugin;
  }

  protected renderError(el: HTMLElement, options: RenderErrorOptions): void {
    const { message, ctx, source, onRefresh, refreshLabel = 'Refresh' } = options;

    this.clearOutput(el);
    _placesDom.removeClass(el, 'places-loading');

    const errorContainer = sharedRenderError(el, { icon: '⚠️', title: 'Error', message });

    if (onRefresh) {
      const buttonContainer = _placesDom.createDiv(errorContainer, 'places-floating-buttons');

      createFloatingRefreshButton({
        buttonContainer,
        registerActions: ctx ? container => this.plugin.registerActions?.(container, ctx) : undefined,
        ariaLabel: refreshLabel,
        onRefresh,
        onError: (error) => {
          this.renderError(el, {
            message: getErrorMessage(error),
            ctx,
            source,
            onRefresh,
            refreshLabel
          });
        }
      });
    }
  }

  protected async renderCodeBlock(source: ExtensionBlockInput, el: HTMLElement, ctx: MarkdownPostProcessorContext, options: CodeBlockRenderOptions): Promise<void> {
    const renderFresh = async (forceRefresh: boolean): Promise<void> => {
      const loading = beginLoading(el, { reserveSpace: true });

      this.plugin.registerCleanup(el, ctx, loading.remove);

      try {
        await options.render(forceRefresh);
      } finally {
        loading.remove();
      }
    };

    try {
      await renderFresh(false);
    } catch (error) {
      options.onError?.(error);
      this.renderError(el, {
        message: error instanceof Error ? error.message : options.errorMessage,
        ctx,
        source,
        onRefresh: () => renderFresh(true),
        refreshLabel: options.refreshLabel
      });
    }
  }

  protected addFloatingRefreshButton(el: HTMLElement, options: RefreshButtonOptions): HTMLElement {
    const buttonContainer = options.buttonContainer ?? _placesDom.createDiv(el, 'places-floating-buttons');

    return createFloatingRefreshButton({
      buttonContainer,
      registerActions: options.ctx ? container => this.plugin.registerActions?.(container, options.ctx!) : undefined,
      ariaLabel: options.label,
      onRefresh: options.onRefresh,
      onError: (error) => {
        options.onError?.(error);
        this.renderError(options.errorEl ?? el, {
          message: getErrorMessage(error),
          ctx: options.ctx,
          source: options.source,
          onRefresh: options.onRefresh,
          refreshLabel: options.label
        });
      }
    });
  }

  protected getLocation(block: CodeBlockReader, ctx: MarkdownPostProcessorContext): NamedCoordinate {
    const locationString = block.coordinateText('location') ?? this.plugin.locationFromNote(ctx.sourcePath);

    if (!locationString) {
      throw new Error('No location found. Requires "location: lat, lon" in the code block or a Location frontmatter property.');
    }

    const parsed = parseNamedCoordinate(locationString);

    if (!parsed) {
      throw new Error('Invalid location format. Expected "latitude, longitude"');
    }

    return parsed;
  }
}
