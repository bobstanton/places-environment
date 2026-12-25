---
id: weather-template-help
title: Weather Template Help
---

# 🎨 Weather template help

Create custom weather displays with [Knap](https://knap.md/) Markdown templates. A template receives the requested weather data, and Places adds filters for formatting it.

## Templates

Write the template in the block after a `---` line, or set `templateFile` to render a template kept in the vault.

~~~places-weather-template
coordinates: 41.408, -75.662
current: temperature_2m, weather_code
---
{{ current.weather_code | weather_emoji }} {{ current.temperature_2m | format_temp }}
~~~

~~~places-weather-template
coordinates: 41.408, -75.662
current: temperature_2m, weather_code
hourly: temperature_2m
units: metric
templateFile: Places Templates/Weather.knap.md
~~~

Save the template in `Places Templates/Weather.knap.md`:

~~~markdown
## Current weather
{{ current.weather_code | weather_emoji }} {{ current.temperature_2m | format_temp }}

{% if hourly %}
| Time | Temperature |
| ---- | ----------- |
{% for time in hourly.time %}
{% if loop.index0 < 6 %}
| {{ time | format_time }} | {{ hourly.temperature_2m[loop.index0] | format_temp }} |
{% endif %}
{% endfor %}
{% endif %}
~~~

### Template data

Weather templates receive data for the first requested location.

| Variable      | Value supplied                                                                                                                |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `current`     | Requested current measurements as an object, such as `current.temperature_2m`; null when unavailable.                         |
| `hourly`      | Hourly arrays: `hourly.time` and one array per returned measurement; null when unavailable.                                   |
| `daily`       | Daily arrays: `daily.time` and one array per returned measurement, such as `daily.temperature_2m_max`; null when unavailable. |
| `minutely15`  | 15-minute arrays: `minutely15.time` and one array per returned measurement; null when unavailable.                            |
| `coordinates` | Location object with numeric `latitude` and `longitude`, plus `name` when supplied.                                           |
| `units`       | Resolved unit system: `metric` or `imperial`.                                                                                 |
| `timezone`    | Forecast timezone, such as `America/New_York`.                                                                                |

Each series aligns its measurement arrays with its `time` array. Series dates, including sunrise and sunset, are ISO strings; measurements are numbers or null. Returned fields depend on the requested variables and available data. The Places date filters format dates in `timezone`; measurement filters use `units`.

Alongside standard Knap filters, Places provides:

| Filter                | Output                                                |
| --------------------- | ----------------------------------------------------- |
| `format_temp`         | Temperature with the selected Celsius/Fahrenheit unit |
| `format_speed`        | Wind speed with km/h or mph                           |
| `format_precip`       | Precipitation with mm or inches                       |
| `weather_emoji`       | Emoji for a WMO weather code                          |
| `weather_description` | Description for a WMO weather code                    |
| `format_date`         | Date in the forecast timezone                         |
| `format_time`         | Time in the forecast timezone                         |
| `format_datetime`     | Date and time in the forecast timezone                |

These filters display the values already returned in the requested units. Missing measurements render as empty text. Markdown links and embeds resolve relative to the containing note. Refresh reads the template file again and renders it with refreshed data. Template errors are displayed in the block. Regex searches in Knap filters are disabled. `templateFile` references a vault file (`.knap.md`, `.md`, or `.knap`); Markdown template notes also support quoted wikilinks.

## Settings

| Setting         | Description                                                                                                                                                                            | Examples                                                                        |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| templateFile    | Vault file containing the forecast template                                                                                                                                            | Places Templates/Weather.knap.md<br>Omitted - use the block text after `---`    |
| coordinates     | Location in latitude, longitude order                                                                                                                                                  | `41.408, -75.662`<br>`Scranton: 41.408, -75.662`<br>Omitted - use the note’s `Location` property |
| location        | Alternative to coordinates using the same named-coordinate format                                                                                                                      | 41.408, -75.662                                                                 |
| current         | Current weather variables to include                                                                                                                                                   |                                                                                 |
| minutely15      | 15-minute resolution variables                                                                                                                                                         |                                                                                 |
| hourly          | Hourly weather variables to include                                                                                                                                                    |                                                                                 |
| daily           | Daily weather variables to include                                                                                                                                                     |                                                                                 |
| startDate       | Start date for hourly/daily data                                                                                                                                                       | `today`                                                                         |
| endDate         | End date for hourly/daily data                                                                                                                                                         | `+1`                                                                            |
| startTime       | Filter hours from this time                                                                                                                                                            | `6`, `6am`, `06:00`                                                             |
| endTime         | Filter hours until this time                                                                                                                                                           | `21`, `9pm`, `21:00`                                                            |
| units           | Measurement system                                                                                                                                                                     | `metric`, `imperial`<br>Omitted - use global units                              |
| cache           | How long cached data stays fresh                                                                                                                                                       | **true** - use the default lifetime<br>`1h` - one hour<br>`2027-01-01` - expire at the end of that day<br>`forever` - never expire |
| cellSelection   | Grid cell preference near the coast                                                                                                                                                    | **land** - prefer land<br>`sea` - prefer water<br>`nearest` - use the closest cell regardless of surface |
| days            | Calendar days to display when `endDate` is omitted                                                                                                                                     | **7**                                                                           |
| queryParameters | UI controls that adjust the block without editing it; `queryParametersPosition`, `queryParametersLayout`, and `queryParametersCollapsed` place them. See `places-queryparameters-help` | `queryParameters:`<br>`  - name: limit`<br>`    type: int`<br>`    default: 10` |

## WMO weather codes

The `weather_code` variable returns WMO standard codes, which the `weather_emoji` and `weather_description` filters convert to an emoji and a text description:

| Code  | Emoji  | Description              |
| ----- | ------ | ------------------------ |
| 0     | ☀️     | Clear sky                |
| 1-3   | 🌤️⛅☁️ | Mainly clear to overcast |
| 45-48 | 🌫️     | Fog                      |
| 51-55 | 🌧️     | Drizzle                  |
| 61-65 | 🌧️     | Rain                     |
| 71-77 | 🌨️❄️   | Snow                     |
| 80-82 | 🌦️     | Rain showers             |
| 85-86 | 🌨️     | Snow showers             |
| 95-99 | ⛈️     | Thunderstorm             |

