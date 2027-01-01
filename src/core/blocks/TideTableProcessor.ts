import * as _placesDom from 'places-shared/utils';
import { type BlockRenderContext as MarkdownPostProcessorContext } from "places-shared/ui";
import { TideCodeBlockSettings, TideData } from '../types';
import { buildTideEvents, tideEventsToRows, buildTideMoonPhaseRows, renderTideStationInfo } from '../utilities/TideTableData';
import { renderTideStationMapIfRequested } from '../utilities/TideStationMap';
import { TideBlockProcessor } from './TideBlockProcessor';

export class TideTableProcessor extends TideBlockProcessor {
  protected readonly layout = 'table';

  protected draw(el: HTMLElement, tideData: TideData, settings: TideCodeBlockSettings, ctx: MarkdownPostProcessorContext): HTMLElement {

    const container = _placesDom.createDiv(el, 'tide-table-container');

    if (settings.showStation) {
      renderTideStationInfo(container, tideData);
    }

    renderTideStationMapIfRequested(this.plugin, container, tideData, settings, ctx);

    const events = buildTideEvents(tideData, settings, (date) => this.tideDataService.interpolateHeightAtTime(tideData, date));

    if (events.length === 0) {
      _placesDom.setText(_placesDom.createDiv(container, 'solar-band-unavailable'), 'No tide or solar data available.');
    } else {
      this.renderHtmlTable(container, tideEventsToRows(events));
    }

    if (settings.showMoonPhases && (tideData.descriptionByDate?.size ?? 0) > 0) {
      _placesDom.createElement(container, 'h5', { cls: 'tide-table-subheading', text: 'Observed ranges & moon phases' });
      this.renderHtmlTable(container, buildTideMoonPhaseRows(tideData));
    }

    return container;
  }

  private renderHtmlTable(container: HTMLElement, rows: string[][]): void {
    const table = _placesDom.createElement(container, 'table', { cls: 'tide-data-table' });

    for (let i = 0; i < rows.length; i++) {
      const tr = _placesDom.createElement(table, 'tr');
      const cellTag = i === 0 ? 'th' : 'td';

      for (const cell of rows[i]) {
        _placesDom.createElement(tr, cellTag, { text: cell });
      }
    }
  }
}
