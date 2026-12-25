---
id: solar-help
title: Solar Help
---

# Solar help

Display sunrise, sunset, solar noon, day length, and twilight events for a location and date range.

## Available code blocks

| Code Block                      | Description                                     |
| ------------------------------- | ----------------------------------------------- |
| `places-solar-table`            | Display solar events in a table                 |
| `places-solar-chart`            | Display solar events as a chart                 |
| `places-solar-vaultquery`       | Define materialized solar tables for VaultQuery |
| `places-solar-help`             | Show this general help                          |
| `places-solar-table-help`       | Show detailed table help                        |
| `places-solar-chart-help`       | Show detailed chart help                        |
| `places-vaultquery-tables-help` | Show VaultQuery table-provider help             |

## Basic usage

~~~places-solar-table
location: "Scranton: 41.408, -75.662"
startDate: today
endDate: +7d
showTwilight: true
~~~

## Settings

| Setting       | Description                                                                                                                  | Examples        |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------- |
| location      | Location in latitude, longitude order                                                                                        | `41.408, -75.662`<br>`Scranton: 41.408, -75.662`<br>Omitted - use the note’s `Location` property |
| startDate     | Start date                                                                                                                   | **today**       |
| endDate       | End date                                                                                                                     | `+1`            |
| showTwilight  | Show civil, nautical, and astronomical twilight                                                                              | **true**        |
| showDayLength | Show day length                                                                                                              | **true**        |
| showSolarNoon | Show solar noon                                                                                                              | **false**       |
| height        | Optional chart/table height                                                                                                  | `400px`         |
| width         | Total block width including the legend and information panel                                                                 | `100%` - full note width<br>`100vw` - full window width |

`location` may reference a query parameter, for example `location: {parameter.solarPoint}` with a `location`-typed parameter named `solarPoint`.

## VaultQuery

Use `places-solar-vaultquery` to make sunrise/sunset and twilight data queryable from VaultQuery. See `places-vaultquery-tables-help` for examples and table names.
