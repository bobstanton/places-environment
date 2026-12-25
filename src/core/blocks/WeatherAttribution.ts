import * as _placesDom from 'places-shared/utils';

export function appendOpenMeteoAttribution(parent: HTMLElement): HTMLAnchorElement {
  const link = _placesDom.createElement(parent, 'a', { href: 'https://open-meteo.com/', text: 'Weather data by Open-Meteo.com' });

  _placesDom.setAttribute(link, 'target', '_blank');
  _placesDom.setAttribute(link, 'rel', 'noopener noreferrer');

  return link;
}
