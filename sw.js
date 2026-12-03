const DAY_MS = 24 * 60 * 60 * 1000;
let draftPhotoBase64 = null;
let draftAudioBase64 = null;
let mediaRecorder = null;
let audioChunks = [];

let activeTag = 'weekend';
let lastWeatherCache = [];

const DEFAULT_PLACES = [
  { id: '1', name: 'Bardonecchia', lat: 45.078, lng: 6.703, tag: 'weekend' },
  { id: '2', name: 'Bergeggi', lat: 44.246, lng: 8.443, tag: 'weekend' },
  { id: '3', name: 'Barcellona', lat: 41.385, lng: 2.173, tag: 'gennaio' },
  { id: '4', name: 'Sharm el-Sheikh', lat: 27.915, lng: 34.330, tag: 'gennaio' },
  { id: '5', name: 'Mosca', lat: 55.755, lng: 37.617, tag: 'gennaio' }
];

/* --- SERVICE WORKER --- */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

/* --- EVENT BINDING --- */
function bindEvents() {
  document.getElementById('nav-car').addEventListener('click', () => switchTab('car'));
  document.getElementById('nav-radar').addEventListener('click', () => switchTab('radar'));

  document.getElementById('btn-clear-car').addEventListener('click', clearCarSpot);
  document.getElementById('car-photo-input').addEventListener('change', handlePhoto);
  document.getElementById('btn-record').addEventListener('click', toggleRecording);
  document.getElementById('btn-save-car').addEventListener('click', saveCarSpot);

  document.getElementById('btn-toggle-prefs').addEventListener('click', togglePrefs);
  document.getElementById('pref-wind').addEventListener('change', renderRadarList);
  document.getElementById('pref-rain').addEventListener('change', renderRadarList);
  document.getElementById('pref-temp').addEventListener('change', renderRadarList);
  document.getElementById('pref-show-hidden').addEventListener('change', renderRadarList);

  document.getElementById('btn-add-by-name').addEventListener('click', addPlaceByName);
  document.getElementById('btn-add-current').addEventListener('click', addCurrentApproxPlace);
}

/* --- BOOT ISTANTANEO AUTO --- */
function initCarView() {
  const raw = localStorage.getItem('park_spot');
  if (!raw) return showEmptyCar();

  const spot = JSON.parse(raw);
  if (Date.now() - spot.timestamp > DAY_MS) {
    localStorage.removeItem('park_spot');
    return showEmptyCar();
  }

  document.getElementById('car-empty-view').classList.add('hidden');
  document.getElementById('car-saved-view').classList.remove('hidden');

  const timeStr = new Date(spot.timestamp).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  document.getElementById('car-meta').textContent = `Salvata alle ${timeStr} • Precisione ±${Math.round(spot.accuracy || 10)}m`;
  document.getElementById('car-note-display').textContent = spot.note || '';

  const img = document.getElementById('car-photo-display');
  if (spot.photo) {
    img.src = spot.photo;
    img.classList.remove('hidden');
  } else {
    img.classList.add('hidden');
  }

  const aud = document.getElementById('car-audio-display');
  if (spot.audio) {
    aud.src = spot.audio;
    aud.classList.remove('hidden');
  } else {
    aud.classList.add('hidden');
  }

  document.getElementById('car-maps-link').href = `https://www.google.com/maps/search/?api=1&query=${spot.lat},${spot.lng}`;
}

function showEmptyCar() {
  document.getElementById('car-saved-view').classList.add('hidden');
  document.getElementById('car-empty-view').classList.remove('hidden');
}

function clearCarSpot() {
  localStorage.removeItem('park_spot');
  draftPhotoBase64 = null;
  draftAudioBase64 = null;
  document.getElementById('car-note-input').value = '';
  document.getElementById('car-photo-input').value = '';
  document.getElementById('draft-photo').classList.add('hidden');
  document.getElementById('draft-audio').classList.add('hidden');
  showEmptyCar();
}

function handlePhoto(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const maxW = 800;
      const scale = Math.min(1, maxW / img.width);
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);

      draftPhotoBase64 = canvas.toDataURL('image/jpeg', 0.7);
      const preview = document.getElementById('draft-photo');
      preview.src = draftPhotoBase64;
      preview.classList.remove('hidden');
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
}

async function toggleRecording() {
  const btn = document.getElementById('btn-record');
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    btn.textContent = 'Nota Vocale';
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mediaRecorder = new MediaRecorder(stream);
    audioChunks = [];
    mediaRecorder.ondataavailable = (e) => audioChunks.push(e.data);
    mediaRecorder.onstop = () => {
      const blob = new Blob(audioChunks, { type: 'audio/webm' });
      const reader = new FileReader();
      reader.onloadend = () => {
        draftAudioBase64 = reader.result;
        const aud = document.getElementById('draft-audio');
        aud.src = draftAudioBase64;
        aud.classList.remove('hidden');
      };
      reader.readAsDataURL(blob);
      stream.getTracks().forEach((t) => t.stop());
    };
    mediaRecorder.start();
    btn.textContent = 'Stop Registrazione...';
  } catch {
    alert('Microfono non disponibile o permesso negato.');
  }
}

function saveCarSpot() {
  const status = document.getElementById('gps-status');
  if (!navigator.geolocation) {
    status.textContent = 'GPS non supportato.';
    return;
  }

  status.textContent = 'Acquisizione coordinate precise...';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const spot = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        timestamp: Date.now(),
        note: document.getElementById('car-note-input').value.trim(),
        photo: draftPhotoBase64,
        audio: draftAudioBase64
      };
      localStorage.setItem('park_spot', JSON.stringify(spot));
      status.textContent = '';
      initCarView();
    },
    (err) => {
      status.textContent = 'Errore GPS: ' + err.message;
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
  );
}

/* --- CALENDARIO: PROSSIMO WEEKEND & GENNAIO --- */
function formatIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getNextWeekendDates() {
  const now = new Date();
  const day = now.getDay(); // 0 = dom, 6 = sab
  const saturday = new Date(now);

  if (day === 0) {
    // Se oggi è domenica, il prossimo weekend inizia tra 6 giorni
    saturday.setDate(now.getDate() + 6);
  } else {
    const diffToSaturday = (6 - day + 7) % 7;
    saturday.setDate(now.getDate() + diffToSaturday);
  }

  const sunday = new Date(saturday);
  sunday.setDate(saturday.getDate() + 1);

  return {
    satStr: formatIsoDate(saturday),
    sunStr: formatIsoDate(sunday),
    label: `${saturday.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' })} - ${sunday.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' })}`
  };
}

function getReferenceJanuaryRange() {
  const now = new Date();
  // Se siamo già a gennaio, usa gennaio dell'anno in corso; altrimenti gennaio dell'anno corrente/precedente completato
  const year = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
  return {
    year,
    startDate: `${year}-01-01`,
    endDate: `${year}-01-31`
  };
}

/* --- RADAR METE (ON-DEMAND) --- */
function switchTab(tab) {
  document.querySelectorAll('nav button').forEach((b) => b.classList.remove('active'));
  document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
  document.getElementById('nav-' + tab).classList.add('active');
  document.getElementById('tab-' + tab).classList.add('active');

  if (tab === 'radar') {
    renderTags();
    fetchWeatherForActiveTag();
  }
}

function getPlaces() {
  const saved = localStorage.getItem('radar_places');
  if (saved) return JSON.parse(saved);
  localStorage.setItem('radar_places', JSON.stringify(DEFAULT_PLACES));
  return DEFAULT_PLACES;
}

function renderTags() {
  const places = getPlaces();
  const tags = [...new Set(['weekend', 'gennaio', ...places.map((p) => p.tag)])];
  if (!tags.includes(activeTag) && tags.length) activeTag = tags[0];

  const bar = document.getElementById('tag-bar');
  bar.innerHTML = '';
  tags.forEach((t) => {
    const btn = document.createElement('button');
    btn.className = `tag-pill ${t === activeTag ? 'active' : ''}`;
    btn.textContent = t === 'weekend' ? '#weekend' : t === 'gennaio' ? '#gennaio' : `#${t}`;
    btn.addEventListener('click', () => selectTag(t));
    bar.appendChild(btn);
  });
}

function selectTag(tag) {
  activeTag = tag;
  renderTags();
  fetchWeatherForActiveTag();
}

function togglePrefs() {
  document.getElementById('prefs-panel').classList.toggle('hidden');
}

async function fetchWeatherForActiveTag() {
  const places = getPlaces().filter((p) => p.tag === activeTag);
  const status = document.getElementById('radar-status');
  const container = document.getElementById('radar-results');
  container.innerHTML = '';

  if (!places.length) {
    status.textContent = `Nessuna meta salvata per #${activeTag}.`;
    return;
  }

  let usedOfflineFallback = false;

  try {
    if (activeTag === 'gennaio') {
      const jan = getReferenceJanuaryRange();
      status.textContent = `Analisi clima storico di Gennaio (${jan.year}) per ${places.length} mete...`;

      lastWeatherCache = await Promise.all(
        places.map(async (p) => {
          const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${p.lat}&longitude=${p.lng}&start_date=${jan.startDate}&end_date=${jan.endDate}&daily=temperature_2m_max,precipitation_sum,wind_speed_10m_max&timezone=auto`;
          const res = await fetch(url);
          if (!res.ok) throw new Error('Network error');
          const data = await res.json();
          if (data.offline || !data.daily) {
            usedOfflineFallback = true;
            return { ...p, unavailable: true };
          }

          const temps = data.daily.temperature_2m_max;
          const rains = data.daily.precipitation_sum;
          const winds = data.daily.wind_speed_10m_max;

          const avgMaxTemp = temps.reduce((a, b) => a + b, 0) / temps.length;
          const totalRain = rains.reduce((a, b) => a + b, 0);
          const avgMaxWind = winds.reduce((a, b) => a + b, 0) / winds.length;

          return {
            ...p,
            tempMetric: avgMaxTemp,
            rainMetric: totalRain,
            windMetric: avgMaxWind,
            summary: `Media max ${avgMaxTemp.toFixed(1)}°C • Pioggia mese ${Math.round(totalRain)}mm • Vento ${Math.round(avgMaxWind)} km/h`
          };
        })
      );

      status.textContent = usedOfflineFallback
        ? `Offline: dati storici di Gennaio parziali o assenti in cache.`
        : `Clima storico Gennaio (${jan.year}) per #gennaio:`;
    } else {
      const wk = getNextWeekendDates();
      status.textContent = `Controllo weekend (${wk.label}) per ${places.length} mete...`;

      lastWeatherCache = await Promise.all(
        places.map(async (p) => {
          const url = `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lng}&daily=temperature_2m_max,precipitation_sum,wind_speed_10m_max&forecast_days=14&timezone=auto`;
          const res = await fetch(url);
          if (!res.ok) throw new Error('Network error');
          const data = await res.json();
          if (data.offline || !data.daily) {
            usedOfflineFallback = true;
            return { ...p, unavailable: true };
          }

          const indices = data.daily.time
            .map((d, idx) => (d === wk.satStr || d === wk.sunStr ? idx : -1))
            .filter((idx) => idx !== -1);

          if (!indices.length) {
            return {
              ...p,
              unavailable: true,
              reason: 'Weekend fuori orizzonte previsionale'
            };
          }

          const wkTemps = indices.map((i) => data.daily.temperature_2m_max[i]);
          const wkRains = indices.map((i) => data.daily.precipitation_sum[i]);
          const wkWinds = indices.map((i) => data.daily.wind_speed_10m_max[i]);

          const maxTemp = Math.max(...wkTemps);
          const totalRain = wkRains.reduce((a, b) => a + b, 0);
          const maxWind = Math.max(...wkWinds);

          return {
            ...p,
            tempMetric: maxTemp,
            rainMetric: totalRain,
            windMetric: maxWind,
            summary: `Max ${maxTemp.toFixed(1)}°C • Pioggia ${totalRain.toFixed(1)}mm • Vento ${Math.round(maxWind)} km/h`
          };
        })
      );

      status.textContent = usedOfflineFallback
        ? `Offline: alcune previsioni per #${activeTag} non sono in cache.`
        : `Previsioni weekend (${wk.label}) per #${activeTag}:`;
    }

    renderRadarList();
  } catch {
    status.textContent = 'Connessione assente: impossibile aggiornare il radar.';
  }
}

function renderRadarList() {
  const maxWind = parseFloat(document.getElementById('pref-wind').value) || 25;
  const maxRain = activeTag === 'gennaio'
    ? (parseFloat(document.getElementById('pref-rain').value) || 80)
    : (parseFloat(document.getElementById('pref-rain').value) || 5);
  const minTemp = parseFloat(document.getElementById('pref-temp').value) || -20;
  const showHidden = document.getElementById('pref-show-hidden').value === 'yes';

  const container = document.getElementById('radar-results');
  container.innerHTML = '';

  lastWeatherCache.forEach((item) => {
    if (item.unavailable) {
      const div = document.createElement('div');
      div.className = 'place-item';
      div.innerHTML = `
        <div>
          <strong>${item.name}</strong>
          <div class="muted" style="font-size:0.82rem; margin-top:2px;">${item.reason || 'Dato non disponibile offline'}</div>
        </div>
        <span class="badge badge-no">N/D</span>
      `;
      container.appendChild(div);
      return;
    }

    const isOk =
      item.rainMetric <= maxRain &&
      item.windMetric <= maxWind &&
      item.tempMetric >= minTemp;

    if (!isOk && !showHidden) return;

    const div = document.createElement('div');
    div.className = 'place-item';
    div.innerHTML = `
      <div>
        <strong>${item.name}</strong>
        <div class="muted" style="font-size:0.82rem; margin-top:2px;">${item.summary}</div>
      </div>
      <span class="badge ${isOk ? 'badge-ok' : 'badge-no'}">
        ${isOk ? 'OTTIMA' : 'SCARTATA'}
      </span>
    `;
    container.appendChild(div);
  });
}

async function addPlaceByName() {
  const query = document.getElementById('new-place-query').value.trim();
  const tag = document.getElementById('new-place-tag').value;
  const status = document.getElementById('add-place-status');
  if (!query) return;

  status.textContent = 'Ricerca coordinate...';
  try {
    const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=it`);
    const data = await res.json();
    if (!data.results || !data.results.length) {
      status.textContent = 'Luogo non trovato.';
      return;
    }
    const loc = data.results[0];
    const places = getPlaces();
    places.push({
      id: String(Date.now()),
      name: `${loc.name} (${loc.country_code})`,
      lat: loc.latitude,
      lng: loc.longitude,
      tag
    });
    localStorage.setItem('radar_places', JSON.stringify(places));
    document.getElementById('new-place-query').value = '';
    status.textContent = `Aggiunto ${loc.name} a #${tag}!`;
    activeTag = tag;
    renderTags();
    fetchWeatherForActiveTag();
  } catch {
    status.textContent = 'Errore ricerca luogo.';
  }
}

function addCurrentApproxPlace() {
  const tag = document.getElementById('new-place-tag').value;
  const status = document.getElementById('add-place-status');
  status.textContent = 'Lettura posizione approssimativa...';

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const name = prompt('Nome per questa meta (es. Spiaggia di Bergeggi):', 'Meta Locale');
      if (!name) {
        status.textContent = '';
        return;
      }
      const places = getPlaces();
      places.push({
        id: String(Date.now()),
        name,
        lat: Number(pos.coords.latitude.toFixed(3)),
        lng: Number(pos.coords.longitude.toFixed(3)),
        tag
      });
      localStorage.setItem('radar_places', JSON.stringify(places));
      status.textContent = `Salvata "${name}" in #${tag}!`;
      activeTag = tag;
      renderTags();
      fetchWeatherForActiveTag();
    },
    () => {
      status.textContent = 'Impossibile leggere la posizione.';
    },
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
  );
}

bindEvents();
initCarView();