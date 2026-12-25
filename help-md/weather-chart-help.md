---
id: weather-chart-help
title: Weather Chart Help
---

# 📈 Weather chart help

Display hourly weather data as an interactive chart: multiple variables, dual Y-axes, and multiple locations on one canvas.

## Basic usage

~~~places-weather-chart
coordinates: 41.408, -75.662
hourly: temperature_2m
~~~


## Hourly

~~~places-weather-chart
coordinates: 41.408, -75.662
hourly: temperature_2m, precipitation
startDate: today
endDate: +5d
height: 500px
units: imperial
~~~

## Multiple locations

~~~places-weather-chart
coordinates: 41.408, -75.662; 40.986, -75.195
hourly: temperature_2m
~~~

## Daytime hours only

~~~places-weather-chart
coordinates: 41.408, -75.662
hourly: temperature_2m
startTime: 6am
endTime: 9pm
~~~

## High-resolution (15-minute) data

`minutely15:` plots 15-minute resolution data.

~~~places-weather-chart
coordinates: 41.408, -75.662
minutely15: temperature_2m, precipitation
startDate: today
endDate: +1d
~~~

Hourly and minutely15 series can share one chart; the minutely15 labels pick up a "(15min)" suffix.


## Settings

| Setting         | Description                                                                                                                                                                            | Examples                                                                        |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| coordinates     | Location in latitude, longitude order                                                                                                                                                  | `41.408, -75.662`<br>`Scranton: 41.408, -75.662`<br>Omitted - use the note’s `Location` property |
| location        | Alternative to coordinates using the same named-coordinate format                                                                                                                      | 41.408, -75.662                                                                 |
| hourly          | Hourly variables to chart                                                                                                                                                              | **temperature_2m**                                                              |
| minutely15      | 15-minute resolution variables for higher precision                                                                                                                                    |                                                                                 |
| startDate       | Start date                                                                                                                                                                             | **today**                                                                       |
| endDate         | End date                                                                                                                                                                               | **+3d**                                                                         |
| startTime       | Filter hours from this time                                                                                                                                                            | `6`, `6am`, `06:00`                                                             |
| endTime         | Filter hours until this time                                                                                                                                                           | `21`, `9pm`, `21:00`                                                            |
| height          | Chart height                                                                                                                                                                           | **400px**                                                                       |
| width           | Total block width including the legend and information panel                                                                                                                           | **100%** - full note width<br>`100vw` - full window width                       |
| units           | Measurement system                                                                                                                                                                     | `metric`, `imperial`<br>Omitted - use global units                              |
| cache           | How long cached data stays fresh                                                                                                                                                       | **true** - use the default lifetime<br>`1h` - one hour<br>`2027-01-01` - expire at the end of that day<br>`forever` - never expire |
| cellSelection   | Grid cell preference near the coast                                                                                                                                                    | **land** - prefer land<br>`sea` - prefer water<br>`nearest` - use the closest cell regardless of surface |
| daily           | Daily weather variables to chart                                                                                                                                                       | temperature_2m_max, precipitation_sum                                           |
| days            | Calendar days to display when `endDate` is omitted                                                                                                                                     | **7**                                                                           |
| queryParameters | UI controls that adjust the block without editing it; `queryParametersPosition`, `queryParametersLayout`, and `queryParametersCollapsed` place them. See `places-queryparameters-help` | `queryParameters:`<br>`  - name: limit`<br>`    type: int`<br>`    default: 10` |

## Hourly variables

Common hourly variables for charting:

- `temperature_2m` - Air temperature at 2m
- `apparent_temperature` - Feels like temperature
- `precipitation` - Total precipitation
- `rain` - Rain amount
- `showers` - Shower precipitation
- `snowfall` - Snowfall amount
- `wind_speed_10m` - Wind speed at 10m
- `wind_gusts_10m` - Wind gust speed
- `relative_humidity_2m` - Relative humidity
- `dew_point_2m` - Dew point temperature
- `cloud_cover` - Total cloud cover
- `surface_pressure` - Surface air pressure
- `weather_code` - WMO weather condition code

For the complete list, see [Open-Meteo Hourly Variables](https://open-meteo.com/en/docs).


