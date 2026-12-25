---
id: solar-table-help
title: Solar Table Help
---

# Solar table help

Display daily solar events for a location as a table.

## Basic usage

~~~places-solar-table
location: "Scranton: 41.408, -75.662"
startDate: today
endDate: +7d
~~~

## Detailed example

~~~places-solar-table
location: 41.408, -75.662
startDate: today
endDate: +14d
showTwilight: true
showDayLength: true
showSolarNoon: true
showAzimuth: true
showAltitude: true
~~~

## Settings

| Setting         | Description                                                                                                                                                                            | Examples                                                                        |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| location        | Latitude and longitude for solar calculations                                                                                                                                          | 41.408, -75.662<br>Omitted - use the note’s `Location` property                 |
| startDate       | Start date                                                                                                                                                                             | **today**                                                                       |
| endDate         | End date                                                                                                                                                                               | **+1w**                                                                         |
| showTwilight    | Show twilight times                                                                                                                                                                    | **true**                                                                        |
| showDayLength   | Show day length                                                                                                                                                                        | **true**                                                                        |
| showSolarNoon   | Show solar noon                                                                                                                                                                        | **false**                                                                       |
| showAzimuth     | Show where on the horizon the sun rises and sets, as a bearing clockwise from north with its compass point (`62° ENE`)                                                                 | **false**                                                                       |
| showAltitude    | Show the sun's peak altitude above the horizon at solar noon                                                                                                                           | **false**                                                                       |
| height          | Optional rendered block height                                                                                                                                                         | `400px`                                                                         |
| width           | Total block width including the legend and information panel                                                                                                                           | `100%` - full note width<br>`100vw` - full window width                         |
| cache           | How long cached data stays fresh                                                                                                                                                       | **true** - use the default lifetime<br>`1h` - one hour<br>`2027-01-01` - expire at the end of that day<br>`forever` - never expire |
| timezone        | IANA timezone for solar event times                                                                                                                                                    | `America/New_York`                                                              |
| debug           | Diagnostics to display                                                                                                                                                                 | `settings` - show how defaults, global settings, frontmatter and block settings combine |
| queryParameters | UI controls that adjust the block without editing it; `queryParametersPosition`, `queryParametersLayout`, and `queryParametersCollapsed` place them. See `places-queryparameters-help` | `queryParameters:`<br>`  - name: limit`<br>`    type: int`<br>`    default: 10` |
