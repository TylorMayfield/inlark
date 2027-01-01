//! The weather in the notch, from Open-Meteo. It needs no account, and only ever learns a place
//! rounded to about 10 km or the town someone searched for.
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::time::Duration;
use url::Url;

const FAILED: &str = "Couldn’t reach the weather service.";
const LIMIT: usize = 256 * 1024;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hour {
    /// Local to the place, such as `2026-12-31T21:00`.
    time: String,
    /// Celsius.
    temperature: f64,
    /// WMO weather code.
    code: u8,
    day: bool,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Weather {
    now: Hour,
    high: f64,
    low: f64,
    /// The hours after this one.
    hours: Vec<Hour>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Town {
    name: String,
    /// The region and country, to tell towns of the same name apart.
    area: String,
    latitude: f64,
    longitude: f64,
}

#[derive(Deserialize)]
struct Current {
    time: String,
    temperature_2m: f64,
    weather_code: u8,
    is_day: u8,
}
#[derive(Deserialize)]
struct Hourly {
    time: Vec<String>,
    temperature_2m: Vec<f64>,
    weather_code: Vec<u8>,
    is_day: Vec<u8>,
}
#[derive(Deserialize)]
struct Daily {
    temperature_2m_max: Vec<f64>,
    temperature_2m_min: Vec<f64>,
}
#[derive(Deserialize)]
struct Forecast {
    current: Current,
    hourly: Hourly,
    daily: Daily,
}

impl Forecast {
    fn weather(self) -> Option<Weather> {
        let hours = self.hourly;
        let hours = hours
            .time
            .into_iter()
            .zip(hours.temperature_2m)
            .zip(hours.weather_code)
            .zip(hours.is_day)
            .skip(1)
            .map(|(((time, temperature), code), day)| Hour {
                time,
                temperature,
                code,
                day: day == 1,
            })
            .collect();
        Some(Weather {
            now: Hour {
                time: self.current.time,
                temperature: self.current.temperature_2m,
                code: self.current.weather_code,
                day: self.current.is_day == 1,
            },
            high: *self.daily.temperature_2m_max.first()?,
            low: *self.daily.temperature_2m_min.first()?,
            hours,
        })
    }
}

#[derive(Deserialize)]
struct Found {
    #[serde(default)]
    results: Vec<FoundTown>,
}
#[derive(Deserialize)]
struct FoundTown {
    name: String,
    latitude: f64,
    longitude: f64,
    admin1: Option<String>,
    country: Option<String>,
}

/// One decimal is about 10 km, which is near enough for weather.
pub fn coarse(degrees: f64) -> f64 {
    (degrees * 10.0).round() / 10.0
}

fn forecast_url(latitude: f64, longitude: f64) -> Option<Url> {
    if !(-90.0..=90.0).contains(&latitude) || !(-180.0..=180.0).contains(&longitude) {
        return None;
    }
    Url::parse_with_params(
        "https://api.open-meteo.com/v1/forecast",
        [
            ("latitude", format!("{:.1}", coarse(latitude)).as_str()),
            ("longitude", format!("{:.1}", coarse(longitude)).as_str()),
            ("current", "temperature_2m,weather_code,is_day"),
            ("hourly", "temperature_2m,weather_code,is_day"),
            ("daily", "temperature_2m_max,temperature_2m_min"),
            ("forecast_days", "1"),
            ("forecast_hours", "6"),
            ("timezone", "auto"),
        ],
    )
    .ok()
}

async fn get<T: DeserializeOwned>(url: Url) -> Result<T, &'static str> {
    let mut response = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|_| FAILED)?
        .get(url)
        .send()
        .await
        .map_err(|_| FAILED)?;
    if !response.status().is_success() {
        return Err(FAILED);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| FAILED)? {
        if chunk.len() > LIMIT - bytes.len() {
            return Err(FAILED);
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| FAILED)
}

#[tauri::command]
pub async fn weather_forecast(latitude: f64, longitude: f64) -> Result<Weather, &'static str> {
    let url = forecast_url(latitude, longitude).ok_or(FAILED)?;
    get::<Forecast>(url).await?.weather().ok_or(FAILED)
}

#[tauri::command]
pub async fn weather_towns(name: String) -> Result<Vec<Town>, &'static str> {
    let name = name.trim();
    if name.chars().count() < 2 || name.chars().count() > 80 {
        return Ok(vec![]);
    }
    let url = Url::parse_with_params(
        "https://geocoding-api.open-meteo.com/v1/search",
        [("name", name), ("count", "5"), ("format", "json")],
    )
    .map_err(|_| FAILED)?;
    Ok(get::<Found>(url)
        .await?
        .results
        .into_iter()
        .map(town)
        .collect())
}

fn town(found: FoundTown) -> Town {
    Town {
        area: [found.admin1, found.country]
            .into_iter()
            .flatten()
            .filter(|part| *part != found.name)
            .collect::<Vec<_>>()
            .join(", "),
        name: found.name,
        latitude: coarse(found.latitude),
        longitude: coarse(found.longitude),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sends_only_a_rounded_place() {
        let url = forecast_url(12.345678, -98.765432).unwrap();
        assert!(url.as_str().contains("latitude=12.3&longitude=-98.8&"));
        assert!(forecast_url(91.0, 0.0).is_none());
        assert!(forecast_url(f64::NAN, 0.0).is_none());
    }

    #[test]
    fn reads_the_forecast_after_this_hour() {
        let forecast: Forecast = serde_json::from_str(
            r#"{"current":{"time":"2026-12-31T21:15","interval":900,"temperature_2m":1.4,
            "weather_code":0,"is_day":0},"hourly":{"time":["2026-12-31T21:00","2026-12-31T22:00"],
            "temperature_2m":[1.5,0.8],"weather_code":[0,61],"is_day":[0,0]},
            "daily":{"time":["2026-12-31"],"temperature_2m_max":[8.6],"temperature_2m_min":[-1]}}"#,
        )
        .unwrap();
        let weather = forecast.weather().unwrap();
        assert_eq!(
            (weather.now.temperature, weather.high, weather.low),
            (1.4, 8.6, -1.0)
        );
        assert_eq!(weather.hours.len(), 1);
        assert_eq!((weather.hours[0].code, weather.hours[0].day), (61, false));
    }

    #[test]
    fn names_towns_and_finds_none() {
        let found: Found = serde_json::from_str(
            r#"{"results":[{"name":"Sampleton","latitude":10.04,"longitude":20.06,
            "admin1":"Sample County","country":"Sampleland"}]}"#,
        )
        .unwrap();
        let town = found.results.into_iter().map(town).next().unwrap();
        assert_eq!(town.area, "Sample County, Sampleland");
        assert_eq!((town.latitude, town.longitude), (10.0, 20.1));
        assert!(serde_json::from_str::<Found>("{}")
            .unwrap()
            .results
            .is_empty());
    }
}
