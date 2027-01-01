import type { ExtensionBlockInput } from 'places-shared/settings';
import { type BlockRenderContext as MarkdownPostProcessorContext } from "places-shared/ui";
import { TideCodeBlockDefaultSettings, type TideCodeBlockSettings, type TideData } from '../types';
import type { TideDataService } from '../services/TideDataService';
import { copyToClipboard } from "places-shared/utils";
import { createFloatingCopyButton } from "places-shared/ui";
import { buildTideMarkdown } from '../utilities/TideTableData';
import { BaseEnvironmentProcessor } from './BaseEnvironmentProcessor';
import { renderFreshnessIndicator } from './FreshnessIndicator';
import type { EnvironmentPluginHost } from './EnvironmentPluginHost';
import { renderSettingsTraceIfRequested } from './SettingsDebugTrace';

export abstract class TideBlockProcessor extends BaseEnvironmentProcessor {
  protected abstract readonly layout: 'cards' | 'table' | 'chart';

  constructor(plugin: EnvironmentPluginHost, protected readonly tideDataService: TideDataService) {
    super(plugin);
  }

  protected abstract draw(el: HTMLElement, data: TideData, settings: TideCodeBlockSettings, ctx: MarkdownPostProcessorContext): HTMLElement;

  async processCodeBlock(source: ExtensionBlockInput, el: HTMLElement, ctx: MarkdownPostProcessorContext): Promise<void> {
    const label = `Refresh tide ${this.layout}`;
    const render = async (forceRefresh: boolean) => {
      const settings = this.tideDataService.parseCodeBlockSettings(source.settings, ctx);

      settings.forceRefresh = forceRefresh;
      const data = await this.tideDataService.getTideData(settings);

      this.clearOutput(el);
      const container = this.draw(el, data, settings, ctx);
      const buttonContainer = this.createButtonContainer(container);

      if (this.layout !== 'chart') {
        let markdown: string | undefined;

        createFloatingCopyButton({
          buttonContainer,
          onCopy: () => copyToClipboard(markdown ??= buildTideMarkdown(data, settings, date => this.tideDataService.interpolateHeightAtTime(data, date))),
        });
      }
      renderFreshnessIndicator(el, data.metadata);
      renderSettingsTraceIfRequested(el, source, ctx, this.plugin, `places-tide-${this.layout}`, TideCodeBlockDefaultSettings, settings);

      return buttonContainer;
    };

    await this.renderCodeBlock(el, ctx, { errorMessage: `Failed to render tide ${this.layout}`, refreshLabel: label, render });
  }
}
