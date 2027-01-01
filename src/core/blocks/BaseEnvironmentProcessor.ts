import * as _placesDom from 'places-shared/utils';
import { type BlockRenderContext as MarkdownPostProcessorContext } from "places-shared/ui";
import type { EnvironmentPluginHost } from './EnvironmentPluginHost';
import { NamedCoordinate, parseNamedCoordinate } from "places-shared/geo";
import { renderError as sharedRenderError } from "places-shared/utils";
import { createFloatingRefreshButton, beginLoading } from "places-shared/ui";
import { CodeBlockReader } from "places-shared/settings";

interface Disposable {
  destroy(): void;
}

export interface CodeBlockRenderOptions {
  errorMessage: string;
  refreshLabel: string;
  render: (forceRefresh: boolean) => Promise<HTMLElement | undefined>;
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

  protected async renderCodeBlock(el: HTMLElement, ctx: MarkdownPostProcessorContext, options: CodeBlockRenderOptions): Promise<void> {
    const render = async (forceRefresh: boolean): Promise<void> => {
      let buttons: HTMLElement | undefined;

      try {
        buttons = await options.render(forceRefresh);
      } catch (error) {
        options.onError?.(error);
        this.clearOutput(el);
        const message = error instanceof Error ? error.message : options.errorMessage;
        const container = sharedRenderError(el, { icon: '⚠️', title: 'Error', message });

        buttons = this.createButtonContainer(container);
      }

      if (buttons) {
        this.addFloatingRefreshButton(buttons, { ctx, label: options.refreshLabel, onRefresh: () => render(true) });
      }
    };

    const loading = beginLoading(el, { reserveSpace: true });

    this.plugin.registerCleanup(el, ctx, loading.remove);
    try {
      await render(false);
    } finally {
      loading.remove();
    }
  }

  protected createButtonContainer(container: HTMLElement): HTMLElement {
    return _placesDom.createDiv(container, 'places-floating-buttons');
  }

  protected addFloatingRefreshButton(buttonContainer: HTMLElement, options: {
    ctx: MarkdownPostProcessorContext;
    label: string;
    onRefresh: () => Promise<void>;
  }): HTMLElement {
    return createFloatingRefreshButton({
      buttonContainer,
      registerActions: container => this.plugin.registerActions?.(container, options.ctx),
      ariaLabel: options.label,
      onRefresh: options.onRefresh,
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
