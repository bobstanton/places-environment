---
id: tide-chart-help
title: Tide Chart Help
---

# Tide chart help

Display tide data as an interactive chart: a filled tide curve with high/low markers, a summary row of the next high, next low, and tidal range, and a live "now" marker when the current time is in range. The plot background is shaded by twilight stage, using the same palette as the solar chart.

## Basic usage

~~~places-tide-chart
location: "Atlantic City: 39.355, -74.418"
startDate: today
endDate: +1
~~~

## Extended example

~~~places-tide-chart
location: 39.355, -74.418
startDate: today
endDate: +7d
height: 600px
units: metric
~~~

## Settings

| Setting         | Description                                                                                                                                                                            | Examples                                                                        |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| location        | Coordinates used to find the nearest tide station                                                                                                                                      | 39.355, -74.418                                                                 |
| station         | Station name                                                                                                                                                                           | Atlantic City                                                                   |
| stationId       | Station identifier for tide predictions                                                                                                                                                | 8534720                                                                         |
| datum           | Reference level for tide heights                                                                                                                                                       | **MLLW** - mean lower low water<br>`NAVD88` - North American Vertical Datum of 1988<br>`STND` - local station datum |
| units           | Measurement system                                                                                                                                                                     | `metric`, `imperial`<br>Omitted - use global units                              |
| days            | Calendar days to display when `endDate` is omitted                                                                                                                                     | **2**, 7                                                                        |
| startDate       | Start date                                                                                                                                                                             | **today**                                                                       |
| endDate         | Inclusive end date                                                                                                                                                                     | `+1`, `+1d`, or `2025-08-22`                                                    |
| showStation     | Show station information                                                                                                                                                               | **true**                                                                        |
| showMap         | Show a map of the requested coordinates and the answering station                                                                                                                      | **false**                                                                       |
| mapProvider     | Map provider for `showMap`                                                                                                                                                             | `openfreemap`<br>Omitted - use the global map provider                          |
| showMoonPhases  | Show moon phase context                                                                                                                                                                | **false**                                                                       |
| height          | Chart height                                                                                                                                                                           | **400px**                                                                       |
| width           | Total block width including the legend and information panel                                                                                                                           | `100%` - full note width<br>`100vw` - full window width                         |
| cache           | How long cached data stays fresh                                                                                                                                                       | **true** - use the default lifetime<br>`1h` - one hour<br>`2027-01-01` - expire at the end of that day<br>`forever` - never expire |
| debug           | Diagnostics to display                                                                                                                                                                 | `settings` - show how defaults, global settings, frontmatter and block settings combine |
| queryParameters | UI controls that adjust the block without editing it; `queryParametersPosition`, `queryParametersLayout`, and `queryParametersCollapsed` place them. See `places-queryparameters-help` | `queryParameters:`<br>`  - name: limit`<br>`    type: int`<br>`    default: 10` |

