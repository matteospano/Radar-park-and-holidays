# Radar: Park & Holidays

![Radar app icon](image-192.png)

**Radar: Park & Holidays** is a lightweight, installable web app for saving where you parked and checking weather conditions for places you might visit. It brings quick parking notes and a weather-based destination planner together in one mobile-friendly interface.

- **Live app:** [matteospano.github.io/Radar-park-and-holidays](https://matteospano.github.io/Radar-park-and-holidays/)
- **Current version:** `v0.3`
- **Status:** Early release

## Features

### Parked-car locator

- Save your current parking location using your device's GPS.
- Keep a note with useful details such as floor, section, or nearby landmarks.
- Attach a photo and record a voice note to help you recognize the spot.
- Open the saved coordinates in Google Maps for directions back to your car.
- The saved parking record expires after 24 hours.

### Holiday weather radar

- Save destinations by searching for a city or place, or by using your approximate current location.
- Organize destinations with tags, including custom tags.
- Compare saved places against weather conditions for the upcoming weekend or January.
- Set optional thresholds for temperature, wind, precipitation, and wave height, then use the results to assess destinations.
- Show or hide destinations that do not meet your selected thresholds.
- Reuse previously cached weather data when offline, where available.

### Progressive Web App

The app can be installed from a compatible browser and uses a service worker to cache its app shell. Its layout is designed for mobile use.

## Getting started

1. Open the [live app](https://matteospano.github.io/Radar-park-and-holidays/) in a supported browser.
2. Allow location access when you want to save your parking spot or add a destination using your current location.
3. Add a note, photo, or voice recording if useful, then save the parking location.
4. Open the holidays tab, choose a tag, and adjust the weather thresholds to explore destinations.

Location and microphone features require permission. They are available on the live HTTPS site and in a secure local development context such as `localhost`.

## Run locally

This is a static web app with no build step or package installation required. Serve the repository directory using a local HTTP server, then open its address in your browser. For example, with Python installed:

```bash
python -m http.server 8000
```

Visit [http://localhost:8000](http://localhost:8000). A local server is recommended because browser features such as service workers and geolocation may not work when opening `index.html` directly from the file system.

## Data and services

- Parking details, destinations, tags, and preferences are stored in the browser on the device, using IndexedDB and local storage. They are not synchronized between devices by this app.
- Weather forecasts, historical weather data, marine conditions, and place search use the [Open-Meteo APIs](https://open-meteo.com/).
- The app links to Google Maps for navigation.
- Weather results depend on the availability and coverage of the external services and should be treated as planning information, not a guarantee of conditions.
- Clearing browser site data may remove information saved by the app. Avoid saving sensitive information in notes or media.

## Technology

Built with vanilla JavaScript, HTML, and CSS. The app uses browser APIs including Geolocation, IndexedDB, local storage, MediaRecorder, and Service Workers.

## Versioning

This project uses a `vMAJOR.MINOR.PATCH` version format. While the app is in its initial development stage, minor versions may introduce features or meaningful updates; patch versions are intended for smaller fixes. The current release is **v0.3**.

## Roadmap ideas

- Add an English translation and support for switching between languages.
- Add conversion between metric and imperial units for weather values.

## License

No license has been specified for this repository. Unless a license is added, the project should not be assumed to be available for reuse or redistribution.
