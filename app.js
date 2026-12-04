const DAY_MS = 24 * 60 * 60 * 1000;
const DB_NAME = 'ParkHolidaysDB';
const DB_STORE = 'spots';

let currentSpotCache = null;
let draftPhotoBase64 = null;
let draftAudioBase64 = null;

let draftRecorder = null;
let draftAudioChunks = [];

let editRecorder = null;
let editAudioChunks = [];

let activeTag = 'weekend';
let lastWeatherCache = [];
let selectedSuggestion = null;
let searchDebounceTimer = null;

const DEFAULT_TAGS = ['weekend', 'gennaio'];

const DEFAULT_PLACES = [
  { id: '1', name: 'Bardonecchia', lat: 45.078, lng: 6.703, tag: 'weekend' },
  { id: '2', name: 'Bergeggi', lat: 44.246, lng: 8.443, tag: 'weekend' },
  { id: '3', name: 'Barcellona', lat: 41.385, lng: 2.173, tag: 'gennaio' },
  { id: '4', name: 'Sharm el-Sheikh', lat: 27.915, lng: 34.330, tag: 'gennaio' },
  { id: '5', name: 'Mosca', lat: 55.755, lng: 37.617, tag: 'gennaio' }
];

const DEFAULT_PREFS = {
  enTempMin: true,
  tempMin: 5,
  enTempMax: false,
  tempMax: 30,
  enWind: true,
  wind: 25,
  enRain: true,
  rain: 5,
  enWaves: false,
  waves: 1.2,
  showHidden: false
};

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
  currentSpotCache = payload;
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
    if (record) {
      currentSpotCache = record;
      return record;
    }
  } catch {
    // Fallback
  }

  const raw = localStorage.getItem('park_spot_fallback');
  if (raw) {
    currentSpotCache = JSON.parse(raw);
    return currentSpotCache;
  }
  currentSpotCache = null;
  return null;
}

async function deleteSpotRecord() {
  currentSpotCache = null;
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
    // Ignora
  }
}

function setStatus(elId, message, isError = false) {
  const el = document.getElementById(elId);
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('err', isError);
}

/* --- PREFERENZE SOGLIE PERSISTENTI --- */
function loadPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem('radar_prefs'));
    return { ...DEFAULT_PREFS, ...(saved || {}) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function applyPrefsToInputs() {
  const prefs = loadPrefs();
  document.getElementById('en-temp-min').checked = Boolean(prefs.enTempMin);
  document.getElementById('pref-temp-min').value = prefs.tempMin;

  document.getElementById('en-temp-max').checked = Boolean(prefs.enTempMax);
  document.getElementById('pref-temp-max').value = prefs.tempMax;

  document.getElementById('en-wind').checked = Boolean(prefs.enWind);
  document.getElementById('pref-wind').value = prefs.wind;

  document.getElementById('en-rain').checked = Boolean(prefs.enRain);
  document.getElementById('pref-rain').value = prefs.rain;

  document.getElementById('en-waves').checked = Boolean(prefs.enWaves);
  document.getElementById('pref-waves').value = prefs.waves;

  syncHiddenFilterButton(Boolean(prefs.showHidden));
}

function syncHiddenFilterButton(showHidden) {
  const btn = document.getElementById('btn-toggle-hidden');
  const icon = document.getElementById('icon-filter');
  const label = document.getElementById('label-filter');
  if (!btn || !icon || !label) return;
  btn.classList.toggle('active-filter', showHidden);
  icon.textContent = showHidden ? '◉' : '▾';
  label.textContent = showHidden ? 'Tutte' : 'Nascoste';
}

function readPrefsFromDom() {
  const current = loadPrefs();
  return {
    enTempMin: document.getElementById('en-temp-min').checked,
    tempMin: parseFloat(document.getElementById('pref-temp-min').value) ?? 5,
    enTempMax: document.getElementById('en-temp-max').checked,
    tempMax: parseFloat(document.getElementById('pref-temp-max').value) ?? 30,
    enWind: document.getElementById('en-wind').checked,
    wind: parseFloat(document.getElementById('pref-wind').value) ?? 25,
    enRain: document.getElementById('en-rain').checked,
    rain: parseFloat(document.getElementById('pref-rain').value) ?? 5,
    enWaves: document.getElementById('en-waves').checked,
    waves: parseFloat(document.getElementById('pref-waves').value) ?? 1.2,
    showHidden: current.showHidden
  };
}

async function handlePrefsChange(shouldRefetch = false) {
  const prefs = readPrefsFromDom();
  localStorage.setItem('radar_prefs', JSON.stringify(prefs));
  if (shouldRefetch && document.getElementById('tab-radar').classList.contains('active')) {
    await fetchWeatherForActiveTag();
  } else {
    renderRadarList();
  }
}

async function toggleHiddenFilter() {
  const prefs = loadPrefs();
  prefs.showHidden = !prefs.showHidden;
  localStorage.setItem('radar_prefs', JSON.stringify(prefs));
  syncHiddenFilterButton(prefs.showHidden);
  renderRadarList();
}

/* --- TAG PERSONALIZZATI IN MEMORIA --- */
function getSavedTags() {
  const places = getPlaces();
  let stored = [];
  try {
    stored = JSON.parse(localStorage.getItem('radar_tags')) || [];
  } catch {
    stored = [];
  }
  const merged = [...new Set([...DEFAULT_TAGS, ...stored, ...places.map((p) => p.tag)])];
  localStorage.setItem('radar_tags', JSON.stringify(merged));
  return merged;
}

function createNewTag() {
  const raw = prompt('Nome del nuovo tag (es. mare, neve, ponte, agosto):');
  if (!raw) return;
  const clean = raw.trim().toLowerCase().replace(/^#+/, '').replace(/\s+/g, '-');
  if (!clean) return;

  const tags = getSavedTags();
  if (!tags.includes(clean)) {
    tags.push(clean);
    localStorage.setItem('radar_tags', JSON.stringify(mergedSafe(tags)));
  }

  activeTag = clean;
  renderTags();
  document.getElementById('new-place-tag').value = clean;
  fetchWeatherForActiveTag();
}

function mergedSafe(arr) {
  return [...new Set(arr)];
}

function formatTagLabel(tag) {
  if (tag === 'weekend') return 'Prossimo Weekend';
  if (tag === 'gennaio') return 'Mese di Gennaio';
  return `#${tag}`;
}

/* --- EVENT BINDING --- */
function bindEvents() {
  document.getElementById('main-nav').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tab]');
    if (!btn) return;
    switchTab(btn.dataset.tab);
  });

  document.getElementById('btn-clear-car').addEventListener('click', clearCarSpot);
  document.getElementById('car-saved-note').addEventListener('input', handleSavedNoteEdit);
  document.getElementById('car-edit-photo-input').addEventListener('change', handleSavedPhotoEdit);
  document.getElementById('btn-remove-saved-photo').addEventListener('click', removeSavedPhoto);
  document.getElementById('btn-edit-record').addEventListener('click', toggleSavedRecording);
  document.getElementById('btn-remove-saved-audio').addEventListener('click', removeSavedAudio);

  document.getElementById('car-photo-input').addEventListener('change', handleDraftPhoto);
  document.getElementById('btn-record').addEventListener('click', toggleDraftRecording);
  document.getElementById('btn-save-car').addEventListener('click', saveCarSpot);

  document.getElementById('btn-add-tag').addEventListener('click', createNewTag);
  document.getElementById('btn-toggle-hidden').addEventListener('click', toggleHiddenFilter);
  document.getElementById('btn-toggle-prefs').addEventListener('click', togglePrefs);

  // Checkboxes richiedono eventuale refresh API se cambia l'insieme dei parametri richiesti
  ['en-temp-min', 'en-temp-max', 'en-wind', 'en-rain', 'en-waves'].forEach((id) => {
    document.getElementById(id).addEventListener('change', () => handlePrefsChange(true));
  });

  // Valori numerici aggiornano subito la valutazione
  ['pref-temp-min', 'pref-temp-max', 'pref-wind', 'pref-rain', 'pref-waves'].forEach((id) => {
    document.getElementById(id).addEventListener('input', () => handlePrefsChange(false));
  });

  const queryInput = document.getElementById('new-place-query');
  queryInput.addEventListener('input', handlePlaceAutocomplete);
  queryInput.addEventListener('focus', handlePlaceAutocomplete);

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.autocomplete-box')) {
      hideSuggestions();
    }
  });

  document.getElementById('btn-add-by-name').addEventListener('click', addPlaceByName);
  document.getElementById('btn-add-current').addEventListener('click', addCurrentApproxPlace);
}

/* --- SCHEDA AUTO (ZERO RETE ALL'AVVIO) --- */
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

  const savedNoteInput = document.getElementById('car-saved-note');
  if (document.activeElement !== savedNoteInput) {
    savedNoteInput.value = spot.note || '';
  }

  const img = document.getElementById('car-photo-display');
  const btnRemovePhoto = document.getElementById('btn-remove-saved-photo');
  if (spot.photo) {
    img.src = spot.photo;
    img.classList.remove('hidden');
    btnRemovePhoto.classList.remove('hidden');
  } else {
    img.classList.add('hidden');
    img.removeAttribute('src');
    btnRemovePhoto.classList.add('hidden');
  }

  const aud = document.getElementById('car-audio-display');
  const btnRemoveAudio = document.getElementById('btn-remove-saved-audio');
  if (spot.audio) {
    aud.src = spot.audio;
    aud.classList.remove('hidden');
    btnRemoveAudio.classList.remove('hidden');
  } else {
    aud.classList.add('hidden');
    aud.removeAttribute('src');
    btnRemoveAudio.classList.add('hidden');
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
  setStatus('saved-note-status', '');
  setStatus('saved-media-status', '');
  showEmptyCar();
}

async function handleSavedNoteEdit(e) {
  if (!currentSpotCache) return;
  const updated = { ...currentSpotCache, note: e.target.value };
  await saveSpotRecord(updated);
  setStatus('saved-note-status', 'Nota aggiornata');
}

function compressImageFile(file, onDone, onError) {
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
      onDone(canvas.toDataURL('image/jpeg', 0.7));
    };
    img.onerror = () => onError('Impossibile leggere la foto.');
    img.src = ev.target.result;
  };
  reader.onerror = () => onError('Errore caricamento file immagine.');
  reader.readAsDataURL(file);
}

function handleDraftPhoto(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  setStatus('media-status', 'Compressione foto...');
  compressImageFile(
    file,
    (dataUrl) => {
      draftPhotoBase64 = dataUrl;
      const preview = document.getElementById('draft-photo');
      preview.src = draftPhotoBase64;
      preview.classList.remove('hidden');
      setStatus('media-status', 'Foto pronta.');
    },
    (errMsg) => setStatus('media-status', errMsg, true)
  );
}

function handleSavedPhotoEdit(e) {
  const file = e.target.files && e.target.files[0];
  if (!file || !currentSpotCache) return;
  setStatus('saved-media-status', 'Aggiornamento foto...');
  compressImageFile(
    file,
    async (dataUrl) => {
      await saveSpotRecord({ ...currentSpotCache, photo: dataUrl });
      e.target.value = '';
      await initCarView();
      setStatus('saved-media-status', 'Foto salvata.');
    },
    (errMsg) => setStatus('saved-media-status', errMsg, true)
  );
}

async function removeSavedPhoto() {
  if (!currentSpotCache) return;
  await saveSpotRecord({ ...currentSpotCache, photo: null });
  await initCarView();
  setStatus('saved-media-status', 'Foto rimossa.');
}

async function removeSavedAudio() {
  if (!currentSpotCache) return;
  await saveSpotRecord({ ...currentSpotCache, audio: null });
  await initCarView();
  setStatus('saved-media-status', 'Nota vocale rimossa.');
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

async function startAudioRecorder(onFinished, statusTargetId, btnEl, idleText, stopText) {
  if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    setStatus(statusTargetId, 'Il microfono richiede HTTPS o localhost.', true);
    return null;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
    setStatus(statusTargetId, 'Registrazione vocale non supportata su questo browser.', true);
    return null;
  }

  try {
    setStatus(statusTargetId, 'Richiesta accesso microfono...');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = pickSupportedAudioMimeType();
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const chunks = [];

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    recorder.onstop = () => {
      const finalMime = recorder.mimeType || mimeType || 'audio/mp4';
      const blob = new Blob(chunks, { type: finalMime });
      const reader = new FileReader();
      reader.onloadend = () => {
        onFinished(reader.result);
      };
      reader.readAsDataURL(blob);
      stream.getTracks().forEach((t) => t.stop());
      btnEl.textContent = idleText;
      btnEl.classList.remove('btn-recording');
    };

    recorder.start();
    btnEl.textContent = stopText;
    btnEl.classList.add('btn-recording');
    setStatus(statusTargetId, 'Registrazione in corso...');
    return { recorder, chunks };
  } catch (err) {
    setStatus(statusTargetId, `Microfono non disponibile: ${err.message || 'permesso negato'}`, true);
    return null;
  }
}

async function toggleDraftRecording() {
  const btn = document.getElementById('btn-record');
  if (draftRecorder && draftRecorder.state === 'recording') {
    draftRecorder.stop();
    return;
  }
  const res = await startAudioRecorder(
    (dataUrl) => {
      draftAudioBase64 = dataUrl;
      const aud = document.getElementById('draft-audio');
      aud.src = draftAudioBase64;
      aud.classList.remove('hidden');
      setStatus('media-status', 'Nota vocale pronta.');
    },
    'media-status',
    btn,
    'Nota Vocale',
    'Ferma Audio'
  );
  if (res) {
    draftRecorder = res.recorder;
    draftAudioChunks = res.chunks;
  }
}

async function toggleSavedRecording() {
  const btn = document.getElementById('btn-edit-record');
  if (editRecorder && editRecorder.state === 'recording') {
    editRecorder.stop();
    return;
  }
  const res = await startAudioRecorder(
    async (dataUrl) => {
      if (!currentSpotCache) return;
      await saveSpotRecord({ ...currentSpotCache, audio: dataUrl });
      await initCarView();
      setStatus('saved-media-status', 'Nota vocale aggiornata.');
    },
    'saved-media-status',
    btn,
    'Nota Vocale',
    'Ferma Audio'
  );
  if (res) {
    editRecorder = res.recorder;
    editAudioChunks = res.chunks;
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

function describeRainCondition(mm) {
  if (mm <= 0.2) return 'Soleggiato';
  if (mm <= 3.5) return 'Nuvoloso';
  if (mm <= 15) return 'Pioggia';
  return 'Temporale';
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
    applyPrefsToInputs();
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
  const tags = getSavedTags();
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

  const select = document.getElementById('new-place-tag');
  const prevValue = select.value;
  select.innerHTML = '';
  tags.forEach((t) => {
    const opt = document.createElement('option');
    opt.value = t;
    opt.textContent = formatTagLabel(t);
    select.appendChild(opt);
  });
  select.value = tags.includes(prevValue) ? prevValue : activeTag;
}

function selectTag(tag) {
  activeTag = tag;
  renderTags();
  document.getElementById('new-place-tag').value = tag;
  fetchWeatherForActiveTag();
}

function togglePrefs() {
  document.getElementById('prefs-panel').classList.toggle('hidden');
}

function deletePlace(placeId) {
  const places = getPlaces().filter((p) => p.id !== placeId);
  localStorage.setItem('radar_places', JSON.stringify(places));
  lastWeatherCache = lastWeatherCache.filter((item) => item.id !== placeId);
  renderRadarList();
}

function buildForecastParams(prefs) {
  const dailyVars = [];
  if (prefs.enTempMin || prefs.enTempMax) dailyVars.push('temperature_2m_max');
  if (prefs.enWind) dailyVars.push('wind_speed_10m_max');
  if (prefs.enRain) dailyVars.push('precipitation_sum');
  if (!dailyVars.length) dailyVars.push('temperature_2m_max');
  return dailyVars.join(',');
}

async function fetchWeatherForActiveTag() {
  const places = getPlaces().filter((p) => p.tag === activeTag);
  const prefs = readPrefsFromDom();
  const container = document.getElementById('radar-results');
  container.innerHTML = '';

  if (!places.length) {
    setStatus('radar-status', `Nessuna meta salvata per #${activeTag}.`);
    return;
  }

  let usedOfflineFallback = false;
  const dailyParam = buildForecastParams(prefs);
  const isJanuary = activeTag === 'gennaio';
  const jan = isJanuary ? getReferenceJanuaryRange() : null;
  const wk = !isJanuary ? getNextWeekendDates() : null;

  setStatus(
    'radar-status',
    isJanuary
      ? `Analisi clima Gennaio (${jan.year}) per ${places.length} mete...`
      : `Controllo weekend (${wk.label}) per ${places.length} mete...`
  );

  try {
    lastWeatherCache = await Promise.all(
      places.map(async (p) => {
        const baseUrl = isJanuary
          ? `https://archive-api.open-meteo.com/v1/archive?latitude=${p.lat}&longitude=${p.lng}&start_date=${jan.startDate}&end_date=${jan.endDate}&daily=${dailyParam}&timezone=auto`
          : `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lng}&daily=${dailyParam}&forecast_days=14&timezone=auto`;

        const res = await fetch(baseUrl);
        if (!res.ok) throw new Error('Network error');
        const data = await res.json();
        if (data.offline || !data.daily) {
          usedOfflineFallback = true;
          return { ...p, unavailable: true };
        }

        let indices = [];
        if (isJanuary) {
          indices = data.daily.time.map((_, idx) => idx);
        } else {
          indices = data.daily.time
            .map((d, idx) => (d === wk.satStr || d === wk.sunStr ? idx : -1))
            .filter((idx) => idx !== -1);
          if (!indices.length) {
            return { ...p, unavailable: true, reason: 'Weekend fuori orizzonte' };
          }
        }

        const metrics = {};
        if (data.daily.temperature_2m_max) {
          const vals = indices.map((i) => data.daily.temperature_2m_max[i]).filter((v) => v != null);
          metrics.tempMax = isJanuary
            ? vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length)
            : Math.max(...vals);
        }
        if (data.daily.wind_speed_10m_max) {
          const vals = indices.map((i) => data.daily.wind_speed_10m_max[i]).filter((v) => v != null);
          metrics.wind = isJanuary
            ? vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length)
            : Math.max(...vals);
        }
        if (data.daily.precipitation_sum) {
          const vals = indices.map((i) => data.daily.precipitation_sum[i]).filter((v) => v != null);
          metrics.rain = vals.reduce((a, b) => a + b, 0);
        }

        // Onde interrogata solo se attiva nelle soglie
        if (prefs.enWaves) {
          try {
            const marineUrl = isJanuary
              ? `https://marine-api.open-meteo.com/v1/marine?latitude=${p.lat}&longitude=${p.lng}&start_date=${jan.startDate}&end_date=${jan.endDate}&daily=wave_height_max&timezone=auto`
              : `https://marine-api.open-meteo.com/v1/marine?latitude=${p.lat}&longitude=${p.lng}&daily=wave_height_max&forecast_days=14&timezone=auto`;
            const mRes = await fetch(marineUrl);
            if (mRes.ok) {
              const mData = await mRes.json();
              if (mData && mData.daily && Array.isArray(mData.daily.wave_height_max)) {
                const wIndices = isJanuary
                  ? mData.daily.time.map((_, idx) => idx)
                  : mData.daily.time
                      .map((d, idx) => (d === wk.satStr || d === wk.sunStr ? idx : -1))
                      .filter((idx) => idx !== -1);
                const wVals = wIndices
                  .map((i) => mData.daily.wave_height_max[i])
                  .filter((v) => v != null);
                if (wVals.length) {
                  metrics.waves = isJanuary
                    ? wVals.reduce((a, b) => a + b, 0) / wVals.length
                    : Math.max(...wVals);
                }
              }
            }
          } catch {
            // Nessuna onda disponibile (es. località interna)
          }
        }

        return { ...p, metrics, isJanuary };
      })
    );

    setStatus(
      'radar-status',
      usedOfflineFallback
        ? `Offline: alcuni dati per #${activeTag} non sono in cache.`
        : isJanuary
          ? `Clima Gennaio (${jan.year}) • #gennaio:`
          : `Weekend ${wk.label} • #${activeTag}:`
    );
    renderRadarList();
  } catch {
    setStatus('radar-status', 'Connessione assente: impossibile aggiornare il radar.', true);
  }
}

function evaluateMetrics(metrics, prefs) {
  if (!metrics) {
    return { label: 'N/D', badgeClass: 'badge-red', isOptimal: false, isRejected: true };
  }

  const issues = [];

  if (prefs.enTempMin && metrics.tempMax != null) {
    const diff = prefs.tempMin - metrics.tempMax; // >0 se sotto soglia
    const ratio = diff / Math.max(5, Math.abs(prefs.tempMin));
    if (diff > 0) {
      issues.push({ code: 'FREDDO', severity: ratio, strictMargin: false });
    } else if (diff > -2.5) {
      issues.push({ code: 'FREDDO', severity: -0.1, strictMargin: true });
    }
  }

  if (prefs.enTempMax && metrics.tempMax != null) {
    const diff = metrics.tempMax - prefs.tempMax; // >0 se sopra soglia
    const ratio = diff / Math.max(5, prefs.tempMax);
    if (diff > 0) {
      issues.push({ code: 'CALDO', severity: ratio, strictMargin: false });
    } else if (diff > -2.5) {
      issues.push({ code: 'CALDO', severity: -0.1, strictMargin: true });
    }
  }

  if (prefs.enWind && metrics.wind != null) {
    const diff = metrics.wind - prefs.wind;
    const ratio = diff / Math.max(10, prefs.wind);
    if (diff > 0) {
      issues.push({ code: 'VENTO', severity: ratio, strictMargin: false });
    } else if (diff > -4) {
      issues.push({ code: 'VENTO', severity: -0.1, strictMargin: true });
    }
  }

  if (prefs.enRain && metrics.rain != null) {
    const refRain = Math.max(2, prefs.rain);
    const diff = metrics.rain - prefs.rain;
    const ratio = diff / refRain;
    if (diff > 0) {
      issues.push({ code: 'PIOGGIA', severity: ratio, strictMargin: false });
    } else if (diff > -1.5) {
      issues.push({ code: 'PIOGGIA', severity: -0.1, strictMargin: true });
    }
  }

  if (prefs.enWaves && metrics.waves != null) {
    const diff = metrics.waves - prefs.waves;
    const ratio = diff / Math.max(0.4, prefs.waves);
    if (diff > 0) {
      issues.push({ code: 'ONDE', severity: ratio, strictMargin: false });
    } else if (diff > -0.25) {
      issues.push({ code: 'ONDE', severity: -0.1, strictMargin: true });
    }
  }

  if (!issues.length) {
    return { label: 'OTTIMA', badgeClass: 'badge-ok', isOptimal: true, isRejected: false };
  }

  issues.sort((a, b) => b.severity - a.severity);
  const worst = issues[0];

  if (worst.strictMargin) {
    return { label: worst.code, badgeClass: 'badge-yellow', isOptimal: false, isRejected: false };
  }
  if (worst.severity <= 0.25) {
    return { label: worst.code, badgeClass: 'badge-yellow', isOptimal: false, isRejected: false };
  }
  if (worst.severity <= 0.6) {
    return { label: worst.code, badgeClass: 'badge-orange', isOptimal: false, isRejected: false };
  }
  return { label: worst.code, badgeClass: 'badge-red', isOptimal: false, isRejected: true };
}

function buildDetailCells(item, prefs, verdictHtml) {
  const cells = [];
  const m = item.metrics || {};

  if ((prefs.enTempMin || prefs.enTempMax) && m.tempMax != null) {
    cells.push(`<div class="grid-cell">Temp <strong>${m.tempMax.toFixed(1)}°C</strong></div>`);
  }
  if (prefs.enWind && m.wind != null) {
    cells.push(`<div class="grid-cell">Vento <strong>${Math.round(m.wind)} km/h</strong></div>`);
  }
  if (prefs.enRain && m.rain != null) {
    const cond = describeRainCondition(m.rain);
    cells.push(`<div class="grid-cell">${cond} <strong>${m.rain.toFixed(1)}mm</strong></div>`);
  }
  if (prefs.enWaves && m.waves != null) {
    cells.push(`<div class="grid-cell">Onde <strong>${m.waves.toFixed(1)}m</strong></div>`);
  }

  // Riempi le celle fino alla penultima della riga corrente, poi metti il giudizio nell'ultima cella in basso a destra
  const remainder = cells.length % 3;
  if (remainder === 2) {
    cells.push(`<div class="grid-cell"></div>`);
    cells.push(`<div class="grid-cell"></div>`);
    cells.push(`<div class="grid-cell"></div>`);
  } else if (remainder === 0 && cells.length > 0) {
    cells.push(`<div class="grid-cell"></div>`);
    cells.push(`<div class="grid-cell"></div>`);
  } else if (remainder === 1) {
    cells.push(`<div class="grid-cell"></div>`);
  }

  cells.push(`<div class="grid-cell verdict-cell">${verdictHtml}</div>`);
  return cells.join('');
}

function renderRadarList() {
  const prefs = readPrefsFromDom();
  const container = document.getElementById('radar-results');
  container.innerHTML = '';

  let shown = 0;

  lastWeatherCache.forEach((item) => {
    if (item.unavailable) {
      shown++;
      const card = document.createElement('div');
      card.className = 'place-card';
      card.innerHTML = `
        <div class="place-top">
          <span class="place-title">${item.name}</span>
          <button type="button" class="btn-del-place" title="Rimuovi meta">✕</button>
        </div>
        <div class="place-grid">
          <div class="grid-cell">${item.reason || 'Non disponibile offline'}</div>
          <div class="grid-cell"></div>
          <div class="grid-cell verdict-cell"><span class="badge badge-red">N/D</span></div>
        </div>
      `;
      card.querySelector('.btn-del-place').addEventListener('click', () => deletePlace(item.id));
      container.appendChild(card);
      return;
    }

    const ev = evaluateMetrics(item.metrics, prefs);
    if (ev.isRejected && !prefs.showHidden) return;

    shown++;
    const verdictHtml = `<span class="badge ${ev.badgeClass}">${ev.label}</span>`;
    const gridHtml = buildDetailCells(item, prefs, verdictHtml);

    const card = document.createElement('div');
    card.className = 'place-card';
    card.innerHTML = `
      <div class="place-top">
        <span class="place-title">${item.name}</span>
        <button type="button" class="btn-del-place" title="Rimuovi meta">✕</button>
      </div>
      <div class="place-grid">${gridHtml}</div>
    `;
    card.querySelector('.btn-del-place').addEventListener('click', () => deletePlace(item.id));
    container.appendChild(card);
  });

  if (lastWeatherCache.length > 0 && shown === 0) {
    container.innerHTML = `<p class="muted" style="margin-top:8px;">Nessuna meta rientra nelle soglie (usa il filtro <strong>Nascoste</strong> in alto per vederle tutte).</p>`;
  }
}

/* --- AUTOCOMPLETE GEOCODING --- */
function hideSuggestions() {
  document.getElementById('search-suggestions').classList.add('hidden');
}

function handlePlaceAutocomplete() {
  const query = document.getElementById('new-place-query').value.trim();
  selectedSuggestion = null;

  clearTimeout(searchDebounceTimer);
  if (query.length < 2) {
    hideSuggestions();
    return;
  }

  searchDebounceTimer = setTimeout(async () => {
    try {
      const res = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=6&language=it`
      );
      const data = await res.json();
      const box = document.getElementById('search-suggestions');
      box.innerHTML = '';

      if (!data.results || !data.results.length) {
        hideSuggestions();
        return;
      }

      data.results.forEach((loc) => {
        const regionParts = [loc.admin1, loc.country].filter(Boolean).join(', ');
        const displayLabel = `${loc.name} (${loc.country_code || ''})`;

        const item = document.createElement('div');
        item.className = 'suggestion-item';
        item.innerHTML = `
          <div><strong>${loc.name}</strong> (${loc.country_code || ''})</div>
          <div class="suggestion-sub">${regionParts}</div>
        `;
        item.addEventListener('click', () => {
          selectedSuggestion = {
            name: displayLabel,
            lat: loc.latitude,
            lng: loc.longitude
          };
          document.getElementById('new-place-query').value = displayLabel;
          hideSuggestions();
        });
        box.appendChild(item);
      });

      box.classList.remove('hidden');
    } catch {
      hideSuggestions();
    }
  }, 260);
}

async function addPlaceByName() {
  const query = document.getElementById('new-place-query').value.trim();
  const tag = document.getElementById('new-place-tag').value;
  if (!query) return;

  hideSuggestions();

  if (selectedSuggestion) {
    saveNewPlace(selectedSuggestion.name, selectedSuggestion.lat, selectedSuggestion.lng, tag);
    selectedSuggestion = null;
    document.getElementById('new-place-query').value = '';
    return;
  }

  setStatus('add-place-status', 'Ricerca coordinate...');
  try {
    const res = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=it`
    );
    const data = await res.json();
    if (!data.results || !data.results.length) {
      setStatus('add-place-status', 'Luogo non trovato. Sceglilo dai suggerimenti.', true);
      return;
    }
    const loc = data.results[0];
    const name = `${loc.name} (${loc.country_code})`;
    saveNewPlace(name, loc.latitude, loc.longitude, tag);
    document.getElementById('new-place-query').value = '';
  } catch {
    setStatus('add-place-status', 'Errore ricerca luogo.', true);
  }
}

function saveNewPlace(name, lat, lng, tag) {
  const places = getPlaces();
  places.push({
    id: String(Date.now()),
    name,
    lat,
    lng,
    tag
  });
  localStorage.setItem('radar_places', JSON.stringify(places));
  setStatus('add-place-status', `Salvata "${name}" in #${tag}!`);
  activeTag = tag;
  renderTags();
  fetchWeatherForActiveTag();
}

function addCurrentApproxPlace() {
  const chosenTag = document.getElementById('new-place-tag').value;
  setStatus('add-place-status', 'Lettura posizione approssimativa...');

  if (!navigator.geolocation) {
    setStatus('add-place-status', 'Geolocalizzazione non supportata.', true);
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const name = prompt(`Nome per questa meta (verrà salvata in #${chosenTag}):`, 'Meta Locale');
      if (!name || !name.trim()) {
        setStatus('add-place-status', '');
        return;
      }
      saveNewPlace(
        name.trim(),
        Number(pos.coords.latitude.toFixed(3)),
        Number(pos.coords.longitude.toFixed(3)),
        chosenTag
      );
    },
    () => {
      setStatus('add-place-status', 'Impossibile leggere la posizione.', true);
    },
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
  );
}

applyPrefsToInputs();
bindEvents();
initCarView();
