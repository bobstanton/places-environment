---
id: vaultquery-tables-help
title: VaultQuery Tables Help
---

# VaultQuery tables

Places Environment can feed weather, tide, and solar data into VaultQuery, Definition blocks materialize the data as VaultQuery tables instead of rendering it in the note.

> [!important] Requirements
> **Setting:** **Settings > VaultQuery > Integrations > Plugin integrations > Third-party provider tables**.
>
> **Also requires:** VaultQuery and Places - Environment installed and enabled, with the weather, tide, or solar definitions below.
>
> **Plugin default:** Off. **Scranton sample:** On.

## Refreshing

`cache` decides when a definition's data goes stale, and VaultQuery refreshes the
definition once it does. The refresh button on the definition block fetches again
whatever the setting says, and replaces what was cached when the fetch succeeds -
which is the only way a `cache: forever` definition is ever updated. A fetch that
fails leaves the cached data and its rows in place.

Use `{this.property}` in location and date fields, such as `startDate: "{this.trip_start}"`. Weather also accepts note properties for day count, time range, and units. Tide accepts them for station names, station IDs, day count, datum, and units. Solar accepts them for the timezone.

## Weather definition

~~~places-weather-vaultquery
id: scranton-pa
name: Scranton, PA
coordinates: 41.409, -75.662
tables: daily, hourly
daily: weather_code, temperature_2m_max, temperature_2m_min, precipitation_sum, sunrise, sunset
hourly: temperature_2m, apparent_temperature, precipitation_probability, wind_speed_10m
startDate: today
endDate: +7d
units: imperial
~~~

Weather tables:

| Table            | Description                        |
| ---------------- | ---------------------------------- |
| `weather_daily`  | One row per day and definition id  |
| `weather_hourly` | One row per hour and definition id |

### Settings

| Setting       | Description                                                                                                                      | Examples                                  |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| id            | Required. Stable identifier carried on every row the definition writes                                                           | scranton-pa                               |
| coordinates   | Required unless `location` is set. Optional name, then latitude and longitude; semicolons separate multiple locations            | Scranton: 41.408, -75.662                 |
| location      | Location in latitude, longitude order                                                                                            | `41.408, -75.662`<br>`Scranton: 41.408, -75.662`<br>Omitted - use the note’s `Location` property |
| name          | Display name                                                                                                                     | Scranton, PA<br>Omitted - the first coordinate's name, then the id |
| tables        | Tables to populate                                                                                                               | **daily**, hourly                         |
| daily         | Daily weather variables for `weather_daily`                                                                                      | weather_code, temperature_2m_max          |
| hourly        | Hourly weather variables for `weather_hourly`                                                                                    | temperature_2m, precipitation_probability |
| startDate     | Start date                                                                                                                       | **today**                                 |
| endDate       | Inclusive end date                                                                                                               | **+6**                                    |
| days          | Calendar days when `endDate` is omitted                                                                                          | **7**                                     |
| startTime     | Start hour filter for hourly data                                                                                                | `6am`                                     |
| endTime       | End hour filter for hourly data                                                                                                  | `10pm`                                    |
| units         | Measurement system                                                                                                               | `metric`, `imperial`<br>Omitted - use global units |
| cellSelection | Grid cell preference near the coast                                                                                              | **land** - prefer land<br>`sea` - prefer water<br>`nearest` - use the closest cell regardless of surface |
| cache         | How long cached data stays fresh                                                                                                 | **true** - use the default lifetime<br>`1h` - one hour<br>`2027-01-01` - expire at the end of that day<br>`forever` - never expire |
| debug         | Diagnostics to display                                                                                                           | `settings` - show how defaults, global settings, frontmatter and block settings combine |

## Tide definition

~~~places-tides-vaultquery
id: battery-park
name: Atlantic City
location: 39.355, -74.418
tables: stations, predictions, daily
startDate: today
endDate: +7d
units: imperial
~~~

Tide tables:

| Table              | Description                                                                     |
| ------------------ | ------------------------------------------------------------------------------- |
| `tide_stations`    | Station metadata                                                                |
| `tide_predictions` | High/low and hourly prediction rows                                             |
| `tide_daily`       | Daily tide summary with high/low tide times, solar context, and moon phase data |

### Settings

| Setting     | Description                                                                                                                                      | Examples                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| id          | Required. Stable identifier carried on every row the definition writes                                                                           | battery-park                     |
| location    | Coordinates resolved to the nearest station; one of `location`, `station`, or `stationId` is required. Separate multiple sources with semicolons | 39.355, -74.418                  |
| station     | Station name to search; semicolons separate multiple                                                                                             | Atlantic City                    |
| stationId   | Station identifier for tide predictions. Separate multiple identifiers with semicolons                                                           | 8534720                          |
| name        | Display name                                                                                                                                     | Atlantic City<br>Omitted - the id |
| maxStations | Nearby stations per location                                                                                                                     | **1**                            |
| datum       | Reference level for tide heights                                                                                                                 | **MLLW** - mean lower low water<br>`NAVD88` - North American Vertical Datum of 1988<br>`STND` - local station datum |
| units       | Measurement system                                                                                                                               | `metric`, `imperial`<br>Omitted - use global units |
| days        | Calendar days when `endDate` is omitted                                                                                                          | **2**, 7                         |
| startDate   | Start date                                                                                                                                       | **today**                        |
| endDate     | Inclusive end date                                                                                                                               | **+1**                           |
| tables      | Tables to populate                                                                                                                               | **stations, predictions, daily** |
| cache       | How long cached data stays fresh                                                                                                                 | **true** - use the default lifetime<br>`1h` - one hour<br>`2027-01-01` - expire at the end of that day<br>`forever` - never expire |
| debug       | Diagnostics to display                                                                                                                           | `settings` - show how defaults, global settings, frontmatter and block settings combine |

### Multiple tide locations

Separate multiple tide sources with semicolons in `location`, `stationId`, and `station`. Explicit `stationId` and `station` values fetch those stations. Each location resolves to its nearest NOAA tide station, and `maxStations` controls how many nearby stations to pull *per location* (default 1). Places fetches each distinct station once, in batches. More stations can increase loading time and NOAA usage.

`tide_daily` includes map-ready daily fields (`tide_summary`, `high_tides`, `low_tides`, `high_tide_count`, `low_tide_count`, `high_tides_json`, and `low_tides_json`). `tide_summary AS description` in a `places` query puts high and low tide times straight into the marker popup.

~~~places-tides-vaultquery
id: northeast-tides
name: Northeast tides
location: 39.355, -74.418; 40.7003, -74.0142; 41.2835, -70.0995
stationId: 8410140; 8418150
maxStations: 5
tables: stations, daily
startDate: today
endDate: +7d
units: imperial
~~~

## Solar definition

~~~places-solar-vaultquery
id: scranton-pa
name: Scranton, PA
coordinates: 41.409, -75.662
startDate: today
endDate: +30d
~~~

Solar tables:

| Table             | Description                                              |
| ----------------- | -------------------------------------------------------- |
| `solar_events`    | One row per day: sun times, twilight, and solar bearings |
| `solar_positions` | One row per hour: the sun's live position                |

In `solar_positions`, `azimuth` is the bearing to the sun and `light_direction` the bearing sunlight travels (180 degrees opposed - where shadows fall). `solar_positions` is computed from the time and coordinates rather than fetched. It costs no extra API request. Its `hour` is the location's own wall clock, matching `weather_hourly.hour`. `solar_events` costs one request per day **per location**.

Bearings in both tables run clockwise from true north, the same convention as `wind_direction_10m` and the map's `iconRotation`. Any of these columns can drive a marker directly.

### Settings

| Setting     | Description                                                                                                                      | Examples                  |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| id          | Required. Stable identifier carried on every row the definition writes                                                           | scranton-pa               |
| coordinates | Required unless `location` is set. Optional name, then latitude and longitude; semicolons separate multiple locations            | Scranton: 41.408, -75.662 |
| location    | Location in latitude, longitude order                                                                                            | `41.408, -75.662`<br>`Scranton: 41.408, -75.662`<br>Omitted - use the note’s `Location` property |
| name        | Display name                                                                                                                     | Scranton, PA<br>Omitted - the id |
| startDate   | Start date                                                                                                                       | **today**                 |
| endDate     | End date                                                                                                                         | **+1w**                   |
| tables      | Tables to populate                                                                                                               | **events, positions**     |
| timezone    | IANA timezone overriding the coordinate lookup                                                                                   | America/New_York          |
| cache       | How long cached data stays fresh                                                                                                 | **true** - use the default lifetime<br>`1h` - one hour<br>`2027-01-01` - expire at the end of that day<br>`forever` - never expire |
| debug       | Diagnostics to display                                                                                                           | `settings` - show how defaults, global settings, frontmatter and block settings combine |

### Multiple solar locations

Solar definitions take a semicolon-separated list of locations, like the weather ones, and name each row for its own location:

~~~places-solar-vaultquery
id: northeast-solar
coordinates: "Scranton: 41.408, -75.662; Carbondale: 41.573, -75.501; Stroudsburg: 40.986, -75.195"
startDate: today
endDate: +6d
tables: events, positions
~~~

Because `solar_events` costs one request per day per location, prefer a shorter date range when listing several locations. `solar_positions` scales for free.

## Table columns

Every column of every materialized table, rendered from the live table definitions:

{{dynamic:vaultqueryTables}}

## Table selection

Use `tables:` to limit which tables are filled.

Weather accepts `daily` and `hourly`, tide accepts `stations`, `predictions`, and `daily`, solar accepts `events` and `positions`. Solar fills both by default.
