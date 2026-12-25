# Places - Environment

Environmental data for [Places](https://community.obsidian.md/plugins/places): tides, solar events, weather, and NOAA map overlays, as charts, tables, cards, user templates, and map layers.

This is not a stand-alone plugin, to use, install along side [Places](https://community.obsidian.md/plugins/places). Refer to the [sandbox](https://sandbox.obsidian.stanton.dev/places/) for examples.

## Terrain

Set `terrain.provider` for hillshade and elevation colors. Add `pitch: true` for 3D terrain. Use `terrain.reliefProvider` to choose a separate source for shading and colors. Choose `aws` for [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) or `mapterhorn` for [Mapterhorn](https://mapterhorn.com/attribution). Both work without an API key. The map requests elevation tiles from `elevation-tiles-prod.s3.amazonaws.com` or `tiles.mapterhorn.com` for the visible area.

Use the [Mapterhorn imagery](https://mapterhorn.com/examples/imagery/) preset to show true-color tiles beneath map labels. Leave pitch off to keep the map flat. Set `style.opacity` on the overlay to blend the imagery with the basemap.

~~~places
mapProvider: openfreemap
pitch: true
terrain:
  provider: mapterhorn
overlays:
  - preset: mapterhorn-imagery
~~~

## Network requests

| Area              | Request                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------ |
| Tides             | Finds the nearest station and reads its tide predictions                                         |
| Solar events      | Reads sunrise, sunset, and twilight times for a coordinate                                       |
| Weather           | Reads current, hourly, and daily forecast values                                                 |
| Seasonal forecast | Reads forecast values beyond the 16 day forecast window                                          |
| Map overlays      | Reads Mapterhorn imagery and NOAA layers, legends, and point data                                |

Requests go to `api.tidesandcurrents.noaa.gov`, `api.sunrise-sunset.org`, `api.open-meteo.com`,
`seasonal-api.open-meteo.com`, and `mapservices.weather.noaa.gov`. Weather, tide, and solar data are cached in note frontmatter or plugin data. NOAA map overlays are cached on each device.

## Map overlays

Requires Places and map providers built for Places extension API 1. Use the same `preset` setting for imagery and geographic features:

~~~places
mapProvider: openfreemap
initialCenter: 41.408, -75.662
initialZoom: 10
overlays:
  - preset: noaa-snow-depth
    cache: 30m
    style:
      opacity: 0.65
  - preset: noaa-fire-weather
    parameters:
      location: 41.408, -75.662
      radius: 25km
      day: day-2
      product: wind-low-humidity
~~~

| Preset                                                                     | Selections                                                                        |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `noaa-snow-depth`                                                          | Latest snow depth                                                                 |
| `noaa-snow-water-equivalent`                                               | Latest water contained in the snowpack                                            |
| `noaa-snow-ice-coverage`                                                   | Latest snow/ice coverage; explicit point inspection from the map context menu     |
| `noaa-national-snow-analysis`                                              | Daily analysis field and archived UTC date                                        |
| `noaa-snowfall-observed`                                                   | Analyzed new snowfall by accumulation and UTC end                                 |
| `noaa-snow-station-reports`                                                | Individual snowfall, snow-depth or SWE measurements by region and report period   |
| `noaa-snowfall-forecast`                                                   | Expected snowfall, five percentiles, or threshold probability                     |
| `noaa-ice-accumulation-forecast`                                           | Expected freezing-rain ice accretion, percentiles, or threshold probability       |
| `noaa-liquid-precipitation-forecast`                                       | Expected liquid-equivalent precipitation, percentiles, or threshold probability   |
| `noaa-precipitation-observed`                                              | `period`: 1h, 3h, 6h, 12h, 24h, 48h, 72h                                          |
| `noaa-precipitation-forecast`                                              | `product`: advertised QPF period, such as qpf-24-hour-day-1                       |
| `noaa-fire-weather`                                                        | `day` and `product`: wind-low-humidity or dry-thunderstorm                        |
| `noaa-wssi`                                                                | `product` and `day`                                                               |
| `noaa-wssi-probability`                                                    | `product`, `threshold`, and `forecastHour`                                        |
| `noaa-winter-precipitation-probability`                                    | `day` and `threshold`                                                             |
| `noaa-winter-weather-outlook`                                              | `day`: day-4 through day-7                                                        |
| `noaa-air-quality`                                                         | `product`, `averaging`, `biasCorrection`, and a retained `time` or `forecastHour` |
| `noaa-climate-6-10-day`, `noaa-climate-8-14-day`                           | `product`: temperature or precipitation layer                                     |
| `noaa-climate-monthly-precipitation`, `noaa-climate-monthly-temperature`   | `product`: advertised outlook layer                                               |
| `noaa-climate-seasonal-precipitation`, `noaa-climate-seasonal-temperature` | `product`: advertised outlook layer                                               |
| `noaa-drought-outlook`                                                     | `product`: advertised monthly/seasonal region                                     |
| `noaa-flood-outlook`, `noaa-significant-river-flood-outlook`               | `product`: advertised probability/period layer                                    |

Editor completion lists the exact parameter values for each preset. Existing query-parameter controls can supply them with `{parameter.name}`. Selections live inside the entry's `parameters` mapping; opacity, visibility, zoom, and `cache` remain entry settings.

`parameters.location: 41.408, -75.662` requests data at a fixed point without moving the map. Feature requests return intersecting features; imagery presets show a point value while tiles cover the map viewport. Snow/ice coverage returns a category, and observed precipitation follows the units setting. Other raster point values retain source pixel values. Click or tap the map to inspect a point. When multiple layers overlap, use the popup arrows. Places requests a reading when you open its page. You can also choose Inspect from the map context menu. A fixed location keeps its own reading as you explore. National Snow Analyses images show the analysis date and source only.

| Setting           | Description                                                                  | Examples                                                               |
| ----------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `location`        | Search center as latitude, longitude                                         | `41.408, -75.662`                                                      |
| `radius`          | Distance around `location`. A bare number uses the configured distance units | `10mi`                                                                 |
| `bounds`          | Map area in west, south, east, north order                                   | `bounds: [-75.68, 41.39, -75.64, 41.42]`                               |
| `geometry`        | GeoJSON search geometry. Imagery accepts Point, Polygon, or MultiPolygon     | `geometry: '{"type":"Point","coordinates":[-75.662,41.408]}'`          |
| `spatialRelation` | Spatial filter for features.                                                 | **intersects**, `contains`, `within`, `touches`, `overlaps`, `crosses` |

Specify `location`, `bounds`, or `geometry`. Areas select complete matching features and clip imagery. Circles enclosing a pole require an explicit polygon.

Presets with retained validity dates also accept an ISO `time` or `timeRange: [start, end]`. Timestamps without an offset use the system timezone. `timeRelation` accepts `include-both` (default), `include-start`, `include-end`, or `exclude-both`. Time selections filter retained records; air-quality ranges select the latest matching forecast validity. `forecastHour` cannot be combined with a time selection.

Feature results include all attributes and complete geometries. Imagery detail changes with map zoom. Point lookups use the original grid resolution.

After a service failure, NOAA requests pause for at least 60 seconds. Refresh the overlay after the pause to retry.

The latest snow-depth, SWE, IMS, MRMS, and current outlook services do not supply arbitrary historical imagery. Air-quality validity is checked against retained forecast records. A failed or unavailable request does not substitute another forecast period. Coverage never changes the map's fit bounds.

Set `cache` alongside `preset` on each overlay. NOAA overlay responses stay in IndexedDB on this device. The default freshness window is 30 minutes. **Maximum cached entries** applies separately to overlays and to synced data. **Clear cache** clears both. Use `cache: false` to bypass caching. Imagery accepts `true`, `false`, or a duration. Latest-only imagery does not accept `forever` or absolute expiry dates. Feature responses retain the standard cache grammar. Refresh occurs on rendering and explicit refresh; there is no polling or automatic playback. Tile requests use the shared map cache with separate overlay bypass/stale behavior. Legends use `legend: top` or `legend: bottom` and are hidden by default.

### Snow and precipitation sources

| Scranton example                                                              | NOAA dataset and available inputs                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **07 - Snow and Ice**, Observed snowfall                                      | Contiguous-US analysis of new snow. Set `period` to `6h`, `24h`, `48h`, `72h`, or `season`. Set `time` to a published UTC period end, or `latest`. The ending date identifies the season. [National Gridded Snowfall Analysis](https://www.nohrsc.noaa.gov/snowfall/)                                                                                                                                                                     |
| **07 - Snow and Ice**, Daily snow analysis                                    | Set `date` to `YYYY-MM-DD` or `latest`. Select snow or non-snow precipitation, depth, SWE, SWE change, snowpack temperature, melt, blowing or surface sublimation, density, or cover. The map center and zoom select the area. The georeferenced archive uses US-unit color keys and provides one daily snapshot. [National Snow Analyses](https://www.nohrsc.noaa.gov/nsa/), [Georeferenced archive](https://www.nohrsc.noaa.gov/earth/) |
| **07 - Snow and Ice**, Snow station reports                                   | Select `product`, NOAA reporting `region`, `time`, and `nonzeroOnly`. Each point carries NOAA's provisional value, units and report time. Snowfall reports also carry their measurement duration. `latest` selects the daily period linked by NOAA. A timestamp selects an archived report file ending at 00, 06, 12 or 18 UTC. [Station reports](https://www.nohrsc.noaa.gov/nsa/reports.html?region=Northeast&var=snowfall)             |
| **10 - Winter Weather**, Expected snowfall and Freezing-rain ice accumulation | Snowfall includes snow and sleet. Ice accumulation measures accretion from freezing rain. Each map offers the contiguous US and Alaska. The separate **Snowfall probability** map exposes WPC's days 1 to 3 contours at 4, 8, and 12 inches of snow and 0.25 inch of ice. [WPC winter forecasts](https://www.nohrsc.noaa.gov/forecasts/), [Scranton-area NWS office](https://www.weather.gov/bgm/winter)                                  |
| **08 - Precipitation**, Liquid-equivalent precipitation                       | WPC amount and probability grids for the contiguous US, Alaska, Hawaii, and Puerto Rico. MRMS supplies recent observed accumulations. The WPC QPF contour example offers 23 forecast windows. [WPC Precipitation Portal](https://www.wpc.ncep.noaa.gov/Prob_Precip/)                                                                                                                                                                      |

The three WPC grid presets accept `region`, `period`, `statistic`, `cycle` (issue time), and `time` (period end). Choose `expected`, `low-end` (10th percentile), `25th-percentile`, `median`, `75th-percentile`, `high-end` (90th percentile), or a product-specific exceedance threshold. For an explicit UTC hour use a value such as `2026-11-18T12:00Z`. The default selects the earliest upcoming published period end in the latest issued cycle. For an older cycle, `latest` selects the first published window for that cycle and accumulation. NOAA varies the available windows and retains a limited set of cycles. [WPC file guide](https://www.wpc.ncep.noaa.gov/Prob_Precip/docs/PPP_GRIB2_and_Geotiff_Information.pdf)

The four GeoTIFF presets accept a sample `location` and support point inspection on the map. The map renders a reduced-resolution overview and reads point values at the original grid resolution. Set `parameters.units` to `imperial` or `metric` to display inches or millimeters. Omitting it uses the vault preference. Station reports also accept this override and retain NOAA's native measurement unit. Exceedance probabilities use percent. A published zero at the selected location is a valid measurement.

## Background tasks

None.

## Dependencies

| Library                                                                         | Purpose                                        |
| ------------------------------------------------------------------------------- | ---------------------------------------------- |
| [Chart.js](https://github.com/chartjs/Chart.js)                                 | Tide, solar, and weather charts                |
| [chartjs-adapter-date-fns](https://github.com/chartjs/chartjs-adapter-date-fns) | Time axis support for Chart.js                 |
| [date-fns](https://github.com/date-fns/date-fns)                                | Date arithmetic and formatting                 |
| [lunarphase-js](https://github.com/nikolaijjensen/lunarphase-js)                | Moon phase for solar output                    |
| [markdown-table](https://github.com/wooorm/markdown-table)                      | Renders generated tables                       |
| [openmeteo](https://github.com/open-meteo/typescript)                           | Weather and seasonal forecasts                 |
| [places-shared](https://github.com/bobstanton/places-shared)                    | Shared map, overlay, routing, and utility code |
