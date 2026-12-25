---
id: solar-chart-help
title: Solar Chart Help
---

# Solar chart help

Show the Sun's path for a day - or one section per day across a range - as an **altitude arc** (how high the Sun climbs through the day, with sunrise and sunset markers, a thin solar-noon line, and a live "now" marker), with the plot background shaded by **twilight stage** (night, astronomical, nautical, civil twilight, daylight, and back).

Altitude is computed locally for the location. Sunrise, sunset, solar noon, and the twilight boundaries come from [sunrise-sunset.org](https://sunrise-sunset.org).

## Basic usage

~~~places-solar-chart
location: "Scranton: 41.408, -75.662"
startDate: today
height: 320px
~~~

## Settings

| Setting         | Description                                                                                                                                                                            | Examples                                                                        |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| location        | Latitude and longitude for solar calculations                                                                                                                                          | 41.408, -75.662<br>Omitted - use the note’s `Location` property                 |
| startDate       | Start date                                                                                                                                                                             | **today**                                                                       |
| endDate         | End day - renders one section per day across the range                                                                                                                                 | `+1`                                                                            |
| layout          | Chart arrangement across days                                                                                                                                                          | **rows** - one chart per day<br>`continuous` - one chart across all days        |
| showHeader      | Show the title/location header                                                                                                                                                         | **true**                                                                        |
| showSummary     | Show the sunrise/noon/sunset summary row                                                                                                                                               | **true**                                                                        |
| showLegend      | Show the twilight shading legend                                                                                                                                                       | **true**                                                                        |
| height          | Height of the altitude arc                                                                                                                                                             | `400px`                                                                         |
| width           | Total block width including the legend and information panel                                                                                                                           | `100%` - full note width<br>`100vw` - full window width                         |
| cache           | How long cached data stays fresh                                                                                                                                                       | **true** - use the default lifetime<br>`1h` - one hour<br>`2027-01-01` - expire at the end of that day<br>`forever` - never expire |
| timezone        | IANA timezone for solar event times                                                                                                                                                    | `America/New_York`                                                              |
| debug           | Diagnostics to display                                                                                                                                                                 | `settings` - show how defaults, global settings, frontmatter and block settings combine |
| queryParameters | UI controls that adjust the block without editing it; `queryParametersPosition`, `queryParametersLayout`, and `queryParametersCollapsed` place them. See `places-queryparameters-help` | `queryParameters:`<br>`  - name: limit`<br>`    type: int`<br>`    default: 10` |

Use `startDate:` for a single day, or add `endDate:` to render one section per day across a range; the summary row shows sunrise/sunset times with their compass bearing, solar noon with the Sun's peak altitude, and the total day length. "Now" markers only appear on today.
