---
id: tide-table-help
title: Tide Table Help
---

# Tide table help

Display tide events as a Markdown-style table - date, time, type (high/low), height, and datum - with optional interpolated solar events and an observed-range / moon-phase table. For the day-by-day card layout instead, use `places-tide-cards`.

## Basic usage

~~~places-tide-table
location: "Atlantic City: 39.355, -74.418"
startDate: today
endDate: +1
~~~

## Extended example

~~~places-tide-table
location: 39.355, -74.418
startDate: 2025-08-15
endDate: 2025-08-18
datum: MLLW
units: metric
showSolar: true
showMoonPhases: true
exportHourlyEstimates: true
~~~

## Settings

| Setting               | Description                                                                                                                                                                            | Examples                                                                        |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| location              | Coordinates used to find the nearest tide station                                                                                                                                      | 39.355, -74.418                                                                 |
| station               | Station name                                                                                                                                                                           | Atlantic City                                                                   |
| stationId             | Station identifier for tide predictions                                                                                                                                                | 8534720                                                                         |
| datum                 | Reference level for tide heights                                                                                                                                                       | **MLLW** - mean lower low water<br>`NAVD88` - North American Vertical Datum of 1988<br>`STND` - local station datum |
| units                 | Measurement system                                                                                                                                                                     | `metric`, `imperial`<br>Omitted - use global units                              |
| startDate             | Start date                                                                                                                                                                             | **today**                                                                       |
| endDate               | Inclusive end date                                                                                                                                                                     | `+1`, `+1d`, or `2025-08-18`                                                    |
| showStation           | Show station information header                                                                                                                                                        | **true**                                                                        |
| showMap               | Show a map of the requested coordinates and the answering station                                                                                                                      | **false**                                                                       |
| mapProvider           | Map provider for `showMap`                                                                                                                                                             | `openfreemap`<br>Omitted - use the global map provider                          |
| showSolar             | Add interpolated sunrise/sunset/dawn/dusk rows                                                                                                                                         | **false**                                                                       |
| showMoonPhases        | Add an observed-range and moon-phase table                                                                                                                                             | **false**                                                                       |
| exportHourlyEstimates | Include hourly tide estimate rows                                                                                                                                                      | **false**                                                                       |
| height                | Optional rendered block height                                                                                                                                                         | **400px**                                                                       |
| width                 | Total block width including the legend and information panel                                                                                                                           | `100%` - full note width<br>`100vw` - full window width                         |
| cache                 | How long cached data stays fresh                                                                                                                                                       | **true** - use the default lifetime<br>`1h` - one hour<br>`2027-01-01` - expire at the end of that day<br>`forever` - never expire |
| days                  | Calendar days to display when `endDate` is omitted                                                                                                                                     | **2**                                                                           |
| debug                 | Diagnostics to display                                                                                                                                                                 | `settings` - show how defaults, global settings, frontmatter and block settings combine |
| queryParameters       | UI controls that adjust the block without editing it; `queryParametersPosition`, `queryParametersLayout`, and `queryParametersCollapsed` place them. See `places-queryparameters-help` | `queryParameters:`<br>`  - name: limit`<br>`    type: int`<br>`    default: 10` |

