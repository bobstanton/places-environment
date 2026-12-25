import type { ExtensionBlockInput } from 'places-shared/settings';
import { type BlockRenderContext as MarkdownPostProcessorContext } from "places-shared/ui";
import { buildSettingsTrace, describeCachePolicy, SettingsTraceLayer, type CachePolicy } from "places-shared/settings";
import { renderSettingsTraceView } from "places-shared/ui";
import type { EnvironmentPluginHost } from './EnvironmentPluginHost';

interface TraceSettings {
  cachePolicy?: CachePolicy;
}

// buildSettingsTrace lines layers up by key; blocks write cache:, resolved
// settings store cachePolicy.
function withReadableCachePolicy(values: TraceSettings): Record<string, unknown> {
  const { cachePolicy, ...rest } = values;

  return cachePolicy ? { ...rest, cache: describeCachePolicy(cachePolicy) } : { ...rest };
}

export function renderSettingsTraceIfRequested(el: HTMLElement, source: ExtensionBlockInput, ctx: MarkdownPostProcessorContext, plugin: EnvironmentPluginHost, blockName: string, defaults: TraceSettings, resolved: TraceSettings): void {
  const pairs = source.settings.values;

  if (String(pairs.debug).toLowerCase() !== 'settings') return;

  const frontmatterLocation = plugin.locationFromNote(ctx.sourcePath);
  const layers: SettingsTraceLayer[] = [
    { name: 'Default', values: withReadableCachePolicy(defaults) },
    { name: 'Global', values: { units: plugin.getDefaultUnits() } },
    { name: 'Frontmatter', values: frontmatterLocation ? { location: frontmatterLocation } : {} },
    { name: 'Block', values: pairs },
  ];

  renderSettingsTraceView(el, buildSettingsTrace(layers, withReadableCachePolicy(resolved)), `Settings resolution (${blockName})`);
}
