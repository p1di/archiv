/* offline.js — Offline-Downloads für Hörbücher & Folgen (Cache Storage + Index) */
(function () {
  const AUDIO_CACHE = 'archiv-offline-audio-v1';
  const INDEX_KEY = 'archiv_offline_downloads_v1';
  let persistRequested = false;

  function loadIndex() {
    try {
      const raw = localStorage.getItem(INDEX_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (_) {}
    return {};
  }

  function saveIndex(index) {
    try {
      localStorage.setItem(INDEX_KEY, JSON.stringify(index));
    } catch (_) {}
    window.dispatchEvent(new CustomEvent('archiv_offline_updated'));
  }

  function requestPersistenceOnce() {
    if (persistRequested) return;
    persistRequested = true;
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      navigator.storage.persist().catch(() => {});
    }
  }

  function isSupported() {
    return typeof caches !== 'undefined' && typeof fetch !== 'undefined';
  }

  function isDownloaded(url) {
    if (!url) return false;
    const index = loadIndex();
    return Boolean(index[url]);
  }

  function getDownloadedCount(urls) {
    const index = loadIndex();
    let count = 0;
    for (const u of urls) {
      if (u && index[u]) count++;
    }
    return count;
  }

  function getAll() {
    const index = loadIndex();
    return Object.values(index).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  }

  function getTotalSize() {
    return getAll().reduce((sum, item) => sum + (Number(item.size) || 0), 0);
  }

  function formatBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    if (b < 1024 * 1024 * 1024) return (b / (1024 * 1024)).toFixed(1) + ' MB';
    return (b / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  }

  function inferShowId(track) {
    if (track && track.showId) return track.showId;
    const p = (window.location.pathname || '').toLowerCase();
    if (p.includes('/greg')) return 'greg';
    if (p.includes('/hp')) return 'hp';
    if (p.includes('/alf')) return 'alf';
    if (p.includes('/ddf')) return 'ddf';
    return 'ddf';
  }

  async function downloadTrack(track, options = {}) {
    if (!isSupported()) {
      throw new Error('Offline-Downloads werden von diesem Browser nicht unterstützt.');
    }
    if (!track || !track.url) {
      throw new Error('Keine Audio-URL vorhanden.');
    }

    requestPersistenceOnce();
    const { signal } = options;
    const cache = await caches.open(AUDIO_CACHE);

    const existing = await cache.match(track.url);
    if (!existing) {
      const response = await fetch(track.url, { mode: 'cors', signal });
      if (!response || !response.ok) {
        throw new Error(`HTTP ${response ? response.status : 'Fehler'}`);
      }
      const lenHeader = response.headers.get('content-length');
      const cloned = response.clone();
      await cache.put(track.url, response);

      let size = Number(track.size) || (lenHeader ? parseInt(lenHeader, 10) : 0);
      if (!size) {
        try {
          const blob = await cloned.blob();
          size = blob.size;
        } catch (_) {}
      }

      const index = loadIndex();
      index[track.url] = {
        url: track.url,
        title: track.episodeTitle || track.title || 'Unbekanntes Kapitel',
        showId: inferShowId(track),
        showName: track.showName || track.artist || 'Hörspielarchiv',
        album: track.album || track.bookTitle || '',
        cover: track.cover || 'cover.jpg',
        bandId: track.bandId || null,
        size: size || 0,
        savedAt: Date.now()
      };
      saveIndex(index);
    } else if (!isDownloaded(track.url)) {
      const index = loadIndex();
      index[track.url] = {
        url: track.url,
        title: track.episodeTitle || track.title || 'Unbekanntes Kapitel',
        showId: inferShowId(track),
        showName: track.showName || track.artist || 'Hörspielarchiv',
        album: track.album || track.bookTitle || '',
        cover: track.cover || 'cover.jpg',
        bandId: track.bandId || null,
        size: Number(track.size) || 0,
        savedAt: Date.now()
      };
      saveIndex(index);
    }

    return true;
  }

  async function downloadGroup(tracks, options = {}) {
    const list = (tracks || []).filter((t) => t && t.url);
    const total = list.length;
    const onProgress = options.onProgress || (() => {});
    const signal = options.signal;
    let done = 0;
    let failed = 0;

    for (const track of list) {
      if (signal && signal.aborted) {
        const err = new Error('Download abgebrochen');
        err.name = 'AbortError';
        throw err;
      }
      if (isDownloaded(track.url)) {
        done++;
        onProgress({ done, total, failed, currentTitle: track.title || '', skipped: true });
        continue;
      }
      onProgress({ done, total, failed, currentTitle: track.title || '', skipped: false });
      try {
        await downloadTrack(track, { signal });
        done++;
      } catch (err) {
        if (err && err.name === 'AbortError') throw err;
        console.warn('Download fehlgeschlagen:', track.url, err);
        failed++;
      }
      onProgress({ done, total, failed, currentTitle: track.title || '', skipped: false });
    }

    return { done, total, failed };
  }

  async function removeTrack(url) {
    if (!url) return;
    if (isSupported()) {
      try {
        const cache = await caches.open(AUDIO_CACHE);
        await cache.delete(url);
      } catch (_) {}
    }
    const index = loadIndex();
    if (index[url]) {
      delete index[url];
      saveIndex(index);
    }
  }

  async function removeGroup(urls) {
    if (!urls || !urls.length) return;
    if (isSupported()) {
      try {
        const cache = await caches.open(AUDIO_CACHE);
        await Promise.all(urls.map((u) => (u ? cache.delete(u) : Promise.resolve())));
      } catch (_) {}
    }
    const index = loadIndex();
    let changed = false;
    for (const u of urls) {
      if (u && index[u]) {
        delete index[u];
        changed = true;
      }
    }
    if (changed) saveIndex(index);
  }

  async function clearAll() {
    if (isSupported()) {
      try {
        await caches.delete(AUDIO_CACHE);
      } catch (_) {}
    }
    saveIndex({});
  }

  async function getPlaybackUrl(url) {
    if (!url || !isSupported()) return { src: url, isBlob: false };
    try {
      const cache = await caches.open(AUDIO_CACHE);
      const match = await cache.match(url);
      if (match) {
        const blob = await match.blob();
        return { src: URL.createObjectURL(blob), isBlob: true };
      }
    } catch (_) {}
    return { src: url, isBlob: false };
  }

  async function getStorageEstimate() {
    if (navigator.storage && typeof navigator.storage.estimate === 'function') {
      try {
        return await navigator.storage.estimate();
      } catch (_) {}
    }
    return { usage: getTotalSize(), quota: 0 };
  }

  window.ArchivOffline = {
    AUDIO_CACHE,
    isSupported,
    isDownloaded,
    getDownloadedCount,
    getAll,
    getTotalSize,
    formatBytes,
    downloadTrack,
    downloadGroup,
    removeTrack,
    removeGroup,
    clearAll,
    getPlaybackUrl,
    getStorageEstimate
  };
})();
