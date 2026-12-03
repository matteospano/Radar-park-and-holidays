const DAY_MS = 24 * 60 * 60 * 1000;
const DB_NAME = 'ParkHolidaysDB';
const DB_STORE = 'spots';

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

/* --- INDEXEDDB CON FALLBACK LOCALSTORAGE --- */
function openSpotDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      return reject(new Error('IndexedDB non disponibile'));
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Errore apertura IndexedDB'));
  });
}

async function saveSpotRecord(spot) {
  const payload = { id: 'current_car', ...spot };
  try {
    const db = await openSpotDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put(payload);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return;
  } catch {
    localStorage.setItem('park_spot_fallback', JSON.stringify(payload));
  }
}

async function loadSpotRecord() {
  try {
    const db = await openSpotDb();
    const record = await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const req = tx.objectStore(DB_STORE).get('current_car');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (record) return record;
  } catch {
    // Fallback su localStorage
  }

  const raw = localStorage.getItem('park_spot_fallback');
  return raw ? JSON.parse(raw) : null;
}

async function deleteSpotRecord() {
  localStorage.removeItem('park_spot_fallback');
  try {
    const db = await openSpotDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).delete('current_car');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignora se non presente
  }
}

function setStatus(elId, message, isError = false) {
  const el = document.getElementById(elId);
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('err', isError);
}

/* --- EVENT BINDING --- */
function bindEvents() {
  document.getElementById('main-nav').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tab]');
    if (!btn) return;
    switchTab(btn.dataset.tab);
  });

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
async function initCarView() {
  const spot = await loadSpotRecord();
  if (!spot) return showEmptyCar();

  if (Date.now() - spot.timestamp > DAY_MS) {
    await deleteSpotRecord();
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
    img.removeAttribute('src');
  }

  const aud = document.getElementById('car-audio-display');
  if (spot.audio) {
    aud.src = spot.audio;
    aud.classList.remove('hidden');
  } else {
    aud.classList.add('hidden');
    aud.removeAttribute('src');
  }

  document.getElementById('car-maps-link').href = `https://www.google.com/maps/search/?api=1&query=${spot.lat},${spot.lng}`;
}

function showEmptyCar() {
  document.getElementById('car-saved-view').classList.add('hidden');
  document.getElementById('car-empty-view').classList.remove('hidden');
}

async function clearCarSpot() {
  await deleteSpotRecord();
  draftPhotoBase64 = null;
  draftAudioBase64 = null;
  document.getElementById('car-note-input').value = '';
  document.getElementById('car-photo-input').value = '';
  document.getElementById('draft-photo').classList.add('hidden');
  document.getElementById('draft-photo').removeAttribute('src');
  document.getElementById('draft-audio').classList.add('hidden');
  document.getElementById('draft-audio').removeAttribute('src');
  setStatus('media-status', '');
  setStatus('gps-status', '');
  showEmptyCar();
}

function handlePhoto(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;

  setStatus('media-status', 'Compressione foto in corso...');
  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const maxW = 800;
      const scale = Math.min(1, maxW / img.width);
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);

      draftPhotoBase64 = canvas.toDataURL('image/jpeg', 0.7);
      const preview = document.getElementById('draft-photo');
      preview.src = draftPhotoBase64;
      preview.classList.remove('hidden');
      setStatus('media-status', 'Foto pronta per il salvataggio.');
    };
    img.onerror = () => setStatus('media-status', 'Impossibile leggere la foto.', true);
    img.src = ev.target.result;
  };
  reader.onerror = () => setStatus('media-status', 'Errore caricamento file immagine.', true);
  reader.readAsDataURL(file);
}

function pickSupportedAudioMimeType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus'
  ];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

async function toggleRecording() {
  const btn = document.getElementById('btn-record');

  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    btn.textContent = 'Nota Vocale';
    btn.classList.remove('btn-recording');
    return;
  }

  if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    setStatus('media-status', 'Il microfono richiede HTTPS o localhost.', true);
    return;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
    setStatus('media-status', 'Registrazione vocale non supportata su questo browser.', true);
    return;
  }

  try {
    setStatus('media-status', 'Richiesta accesso microfono...');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = pickSupportedAudioMimeType();

    mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    audioChunks = [];

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) audioChunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
      const finalMime = mediaRecorder.mimeType || mimeType || 'audio/mp4';
      const blob = new Blob(audioChunks, { type: finalMime });
      const reader = new FileReader();
      reader.onloadend = () => {
        draftAudioBase64 = reader.result;
        const aud = document.getElementById('draft-audio');
        aud.src = draftAudioBase64;
        aud.classList.remove('hidden');
        setStatus('media-status', 'Nota vocale registrata e pronta.');
      };
      reader.readAsDataURL(blob);
      stream.getTracks().forEach((t) => t.stop());
    };

    mediaRecorder.start();
    btn.textContent = 'Ferma Audio';
    btn.classList.add('btn-recording');
    setStatus('media-status', 'Registrazione in corso...');
  } catch (err) {
    setStatus('media-status', `Microfono non disponibile: ${err.message || 'permesso negato'}`, true);
  }
}

function saveCarSpot() {
  if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    setStatus('gps-status', 'La geolocalizzazione richiede HTTPS o localhost.', true);
    return;
  }

  if (!navigator.geolocation) {
    setStatus('gps-status', 'Geolocalizzazione non supportata dal dispositivo.', true);
    return;
  }

  setStatus('gps-status', 'Acquisizione coordinate GPS...');

  const handleSuccess = async (pos) => {
    try {
      const spot = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        timestamp: Date.now(),
        note: document.getElementById('car-note-input').value.trim(),
        photo: draftPhotoBase64,
        audio: draftAudioBase64
      };
      await saveSpotRecord(spot);
      setStatus('gps-status', '');
      await initCarView();
    } catch (err) {
      setStatus('gps-status', `Errore salvataggio dati: ${err.message || err}`, true);
    }
  };

  const handleError = (err) => {
    const codeMsg = {
      1: 'Permesso GPS negato. Controlla le impostazioni del browser.',
      2: 'Posizione non disponibile al momento.',
      3: 'Timeout GPS: riprova all’aperto o con rete attiva.'
    };
    setStatus('gps-status', codeMsg[err.code] || `Errore GPS: ${err.message}`, true);
  };

  navigator.geolocation.getCurrentPosition(
    handleSuccess,
    () => {
      // Fallback rapido con precisione standard se l'alta precisione va in timeout
      navigator.geolocation.getCurrentPosition(handleSuccess, handleError, {
        enableHighAccuracy: false,
        timeout: 12000,
        maximumAge: 30000
      });
    },
    { enableHighAccuracy: true, timeout: 7000, maximumAge: 0 }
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
  const day = now.getDay();
  const saturday = new Date(now);

  if (day === 0) {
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
  const year = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
  return {
    year,
    startDate: `${year}-01-01`,
    endDate: `${year}-01-31`
  };
}

/* --- SCHEDA VACANZE (ON-DEMAND) --- */
function switchTab(tab) {
  document.querySelectorAll('#main-nav button').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  document.querySelectorAll('main .tab').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `tab-${tab}`);
  });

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
    btn.type = 'button';
    btn.className = `tag-pill ${t === activeTag ? 'active' : ''}`;
    btn.textContent = `#${t}`;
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
  const container = document.getElementById('radar-results');
  container.innerHTML = '';

  if (!places.length) {
    setStatus('radar-status', `Nessuna meta salvata per #${activeTag}.`);
    return;
  }

  let usedOfflineFallback = false;

  try {
    if (activeTag === 'gennaio') {
      const jan = getReferenceJanuaryRange();
      setStatus('radar-status', `Analisi clima storico di Gennaio (${jan.year}) per ${places.length} mete...`);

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

      setStatus(
        'radar-status',
        usedOfflineFallback
          ? 'Offline: dati storici di Gennaio parziali o assenti in cache.'
          : `Clima storico Gennaio (${jan.year}) per #gennaio:`
      );
    } else {
      const wk = getNextWeekendDates();
      setStatus('radar-status', `Controllo weekend (${wk.label}) per ${places.length} mete...`);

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

      setStatus(
        'radar-status',
        usedOfflineFallback
          ? `Offline: alcune previsioni per #${activeTag} non sono in cache.`
          : `Previsioni weekend (${wk.label}) per #${activeTag}:`
      );
    }

    renderRadarList();
  } catch {
    setStatus('radar-status', 'Connessione assente: impossibile aggiornare il radar.', true);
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
  if (!query) return;

  setStatus('add-place-status', 'Ricerca coordinate...');
  try {
    const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=it`);
    const data = await res.json();
    if (!data.results || !data.results.length) {
      setStatus('add-place-status', 'Luogo non trovato.', true);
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
    setStatus('add-place-status', `Aggiunto ${loc.name} a #${tag}!`);
    activeTag = tag;
    renderTags();
    fetchWeatherForActiveTag();
  } catch {
    setStatus('add-place-status', 'Errore ricerca luogo.', true);
  }
}

function addCurrentApproxPlace() {
  const tag = document.getElementById('new-place-tag').value;
  setStatus('add-place-status', 'Lettura posizione approssimativa...');

  if (!navigator.geolocation) {
    setStatus('add-place-status', 'Geolocalizzazione non supportata.', true);
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const name = prompt('Nome per questa meta vacanza (es. Spiaggia di Bergeggi):', 'Meta Locale');
      if (!name) {
        setStatus('add-place-status', '');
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
      setStatus('add-place-status', `Salvata "${name}" in #${tag}!`);
      activeTag = tag;
      renderTags();
      fetchWeatherForActiveTag();
    },
    () => {
      setStatus('add-place-status', 'Impossibile leggere la posizione.', true);
    },
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
  );
}

bindEvents();
initCarView();
