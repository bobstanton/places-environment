---
id: tide-help
title: Tide Help
---

# Tide help

Display NOAA tide predictions as tables or charts, with optional sunrise/sunset and moon phase context.

## Available code blocks

| Code Block                      | Description                                      |
| ------------------------------- | ------------------------------------------------ |
| `places-tide-table`             | Display tide events as a Markdown-style table    |
| `places-tide-cards`             | Display high/low tide predictions as daily cards |
| `places-tide-chart`             | Display tide predictions as an interactive chart |
| `places-tides-vaultquery`       | Define materialized tide tables for VaultQuery   |
| `places-tide-help`              | Show this general help                           |
| `places-tide-table-help`        | Show detailed table help                         |
| `places-tide-cards-help`        | Show detailed card help                          |
| `places-tide-chart-help`        | Show detailed chart help                         |
| `places-vaultquery-tables-help` | Show VaultQuery table-provider help              |

## Basic usage

Add a `Location` property to the note frontmatter, then use a tide code block:

~~~yaml
---
Location: "Atlantic City: 39.355, -74.418"
---
~~~

~~~places-tide-table
startDate: today
endDate: +1
~~~

## Settings

| Setting        | Description                                                                                                                 | Examples               |
| -------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| location       | Search center for the nearest tide station                                                                                  | `41.408, -75.662`<br>`Scranton: 41.408, -75.662` |
| station        | Station name                                                                                                                | Atlantic City          |
| stationId      | Station identifier for tide predictions                                                                                     | 8534720                |
| datum          | Reference level for tide heights                                                                                            | **MLLW** - mean lower low water<br>`NAVD88` - North American Vertical Datum of 1988<br>`STND` - local station datum |
| units          | Measurement system                                                                                                          | `metric`, `imperial`<br>Omitted - use global units |
| startDate      | Start date                                                                                                                  | **today**              |
| days           | Calendar days to display when `endDate` is omitted                                                                          | **2**, 7               |
| endDate        | Inclusive end date                                                                                                          | `+1`, `+1d`, or `2025-08-22` |
| showStation    | Show tide station metadata                                                                                                  | **true**               |
| showMap        | Show a map of the requested coordinates and the answering station                                                           | **false**              |
| mapProvider    | Map provider for `showMap`                                                                                                  | `openfreemap`<br>Omitted - use the global map provider |
| showSolar      | Solar event rows in tables and cards (charts always shade twilight stages)                                                  | **false**              |
| showMoonPhases | Show moon phase context                                                                                                     | **false**              |
| cache          | How long cached data stays fresh                                                                                            | **true** - use the default lifetime<br>`1h` - one hour<br>`2027-01-01` - expire at the end of that day<br>`forever` - never expire |

Location can come from a query parameter:

~~~places-tide-cards
location: {parameter.tidePoint}
queryParameters:
  - name: tidePoint
    type: location
    default: 39.355, -74.418
~~~

## Times and stations

- All times are station local time (LST/LDT), matching NOAA's published tide tables.
- Headers show the station as `Name (station ID)` with its type: a **reference station** carries NOAA harmonic predictions; a **subordinate station** derives its predictions from a reference station via offsets - estimates, labeled "derived predictions". Subordinate charts draw a curve interpolated between the predicted highs and lows.
- When the station is selected by `location:`, the header shows its distance from the requested coordinates.

## Date formats

- Relative keywords: `today`, `tomorrow`, `yesterday`, `this weekend`
- Relative offsets: `+3`, `+3d`, `-2d`, `+1w`
- Absolute dates: `2025-08-15`, `08/15/2025`, `20250815`

## VaultQuery

Use `places-tides-vaultquery` to make tide data queryable from VaultQuery instead of rendering it in the note. See `places-vaultquery-tables-help` for examples and table names.
