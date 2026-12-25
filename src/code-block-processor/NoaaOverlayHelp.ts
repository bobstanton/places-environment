import type { ManagedOverlayPreset } from 'places-shared/overlay';
import { createOverlayPresetHelp, renderPlacesExample, renderOverlayParameterTable } from 'places-shared/obsidian/ui';

export function createNoaaOverlayHelp(presets: ManagedOverlayPreset[]) {
  return createOverlayPresetHelp('places-noaa-help', presets, 'NOAA overlay presets', (container, registered) => {
    renderPlacesExample(container, 'overlays:\n  - preset: noaa-snowfall-observed\n    parameters:\n      period: 24h\n      location: 41.408, -75.662');
    container.createEl('p', { text: 'Choose a preset to see its parameters. Some product choices appear after the overlay loads and depend on the selected day or product.' });

    container.createEl('p', { text: 'Click or tap a map point to inspect a layer. Use the popup arrows to see overlapping layers. Snow analysis images show the analysis date and source only.' });
    container.createEl('p', { text: 'NOAA overlays cache locally for 30 minutes. Set cache alongside preset to change the duration or use false to bypass caching.' });

    for (const preset of [...registered].sort((a, b) => a.id.localeCompare(b.id))) {
      const section = container.createEl('details');
      const summary = section.createEl('summary');

      summary.createEl('code', { text: preset.id });
      summary.appendText(', ' + preset.description);
      renderOverlayParameterTable(section, preset.parameters ?? []);
      if (preset.cacheRetention === 'mutable') section.createEl('p', { text: 'On this overlay entry, cache accepts true, false, or a duration such as 30m.' });
    }
  });
}
