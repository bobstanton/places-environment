import type { ManagedOverlayPreset } from 'places-shared/overlay';
import { createOverlayPresetHelp, renderPlacesExample, renderOverlayParameterTable } from 'places-shared/obsidian/ui';

export function createNoaaOverlayHelp(presets: ManagedOverlayPreset[]) {
  return createOverlayPresetHelp('places-noaa-help', presets, 'NOAA overlay presets', (container, registered) => {
    renderPlacesExample(container, 'overlays:\n  - preset: noaa-snowfall-observed-environment\n    parameters:\n      period: 24h\n      location: 41.408, -75.662');
    container.createEl('p', { text: 'Choose a preset to see its parameters. Some product choices appear after the overlay loads and depend on the selected day or product.' });

    container.createEl('p', { text: 'Click or tap a map point to inspect a layer. Use the popup arrows to see overlapping layers. Archived snow analysis images show only the analysis date and source.' });
    container.createEl('p', { text: 'Snow depth and snow-water equivalent maps show modeled estimates in millimeters or inches. They use your vault units unless you set units on the overlay. Station reports show measurements taken at individual sites.' });
    renderPlacesExample(container, 'overlays:\n  - preset: noaa-snow-depth-environment\n    parameters:\n      palette: blue\n      interpolation: linear');
    container.createEl('p', { text: 'Snow depth defaults to NOAA colors and sharp grid cells. The blue palette keeps every depth range. Linear interpolation softens the edges when zoomed in. Point readings still come from the original model grid.' });
    container.createEl('p', { text: 'By default, these overlays are cached locally for 30 minutes. Set cache alongside preset. Use true for the default, false to bypass caching, a duration such as 2h, an expiration date, or forever. With forever, refresh manually to get updated conditions.' });

    for (const preset of [...registered].sort((a, b) => a.id.localeCompare(b.id))) {
      const section = container.createEl('details');
      const summary = section.createEl('summary');

      summary.createEl('code', { text: preset.id });
      summary.appendText(', ' + preset.description);
      renderOverlayParameterTable(section, preset.parameters ?? []);
    }
  });
}
