/* exporter.js — Pure Vanilla JS ZIP & MP3/Audio Exporter for p1di/archiv */
(function () {
  const AUDIO_CACHE = 'archiv-offline-audio-v1';

  // Standard IEEE CRC-32 lookup table
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function sanitizeFilename(name) {
    return String(name || 'audio')
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || 'audio';
  }

  function inferExtension(url, contentType = '') {
    const m = String(url || '').match(/\.(mp3|m4a|m4b|flac|ogg|opus|wav)(\?|$)/i);
    if (m) return '.' + m[1].toLowerCase();
    const ct = String(contentType || '').toLowerCase();
    if (ct.includes('mp4') || ct.includes('m4a') || ct.includes('aac')) return '.m4a';
    if (ct.includes('flac')) return '.flac';
    if (ct.includes('ogg')) return '.ogg';
    return '.mp3';
  }

  function triggerDownload(blob, filename) {
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => {
      try { URL.revokeObjectURL(blobUrl); } catch (_) {}
    }, 30000);
  }

  function toDosDateTime(date = new Date()) {
    const year = Math.max(1980, date.getFullYear());
    const dosTime = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f);
    const dosDate = (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
    return { dosTime, dosDate };
  }

  function buildZipBlob(files) {
    const encoder = new TextEncoder();
    const parts = [];
    const centralEntries = [];
    let offset = 0;
    const { dosTime, dosDate } = toDosDateTime();

    for (const file of files) {
      const nameBytes = encoder.encode(file.name);
      const data = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data);
      const crc = crc32(data);
      const size = data.byteLength;

      // Local file header (30 bytes + filename)
      const lh = new ArrayBuffer(30 + nameBytes.length);
      const lv = new DataView(lh);
      lv.setUint32(0, 0x04034b50, true); // local signature
      lv.setUint16(4, 20, true);         // version needed
      lv.setUint16(6, 0x0800, true);     // UTF-8 filename flag
      lv.setUint16(8, 0, true);          // method 0 = STORE
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      new Uint8Array(lh, 30).set(nameBytes);

      parts.push(lh, data);

      // Central directory header (46 bytes + filename)
      const ch = new ArrayBuffer(46 + nameBytes.length);
      const cv = new DataView(ch);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      new Uint8Array(ch, 46).set(nameBytes);
      centralEntries.push(ch);

      offset += lh.byteLength + size;
    }

    const cdStart = offset;
    let cdSize = 0;
    for (const ch of centralEntries) {
      parts.push(ch);
      cdSize += ch.byteLength;
    }

    // End of central directory record (22 bytes)
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, cdStart, true);
    ev.setUint16(20, 0, true);
    parts.push(eocd);

    return new Blob(parts, { type: 'application/zip' });
  }

  async function fetchAudioBytes(url, signal) {
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(AUDIO_CACHE);
        const cached = await cache.match(url);
        if (cached) {
          const buf = await cached.arrayBuffer();
          return { data: new Uint8Array(buf), contentType: cached.headers.get('content-type') || '' };
        }
      } catch (_) {}
    }
    const res = await fetch(url, { mode: 'cors', signal });
    if (!res || !res.ok) {
      throw new Error(`HTTP ${res ? res.status : 'Fehler'}`);
    }
    const buf = await res.arrayBuffer();
    return { data: new Uint8Array(buf), contentType: res.headers.get('content-type') || '' };
  }

  async function exportTrackAsMp3(track, options = {}) {
    if (!track || !track.url) throw new Error('Keine Audio-URL vorhanden.');
    const onProgress = options.onProgress || (() => {});
    onProgress({ done: 0, total: 1, currentTitle: track.title || 'Track' });
    const { data, contentType } = await fetchAudioBytes(track.url, options.signal);
    const ext = inferExtension(track.url, contentType);
    const filename = `${sanitizeFilename(track.title || 'audio')}${ext}`;
    const mime = ext === '.flac' ? 'audio/flac' : ext === '.m4a' ? 'audio/mp4' : 'audio/mpeg';
    triggerDownload(new Blob([data], { type: mime }), filename);
    onProgress({ done: 1, total: 1, currentTitle: track.title || 'Track' });
    return filename;
  }

  async function exportBookAsZip(book, options = {}) {
    const tracks = Array.isArray(book) ? book : (book && Array.isArray(book.chapters) ? book.chapters : []);
    if (!tracks.length) throw new Error('Keine Kapitel zum Exportieren vorhanden.');
    const bookTitle = sanitizeFilename(Array.isArray(book) ? 'Hoerbuch' : (book.shortTitle || book.title || 'Hoerbuch'));
    const onProgress = options.onProgress || (() => {});
    const total = tracks.length;
    const files = [];
    const pad = Math.max(2, String(total).length);

    for (let i = 0; i < total; i++) {
      if (options.signal && options.signal.aborted) {
        const err = new Error('Export abgebrochen');
        err.name = 'AbortError';
        throw err;
      }
      const tr = tracks[i];
      onProgress({ done: i, total, currentTitle: tr.title || `Kapitel ${i + 1}` });
      const { data, contentType } = await fetchAudioBytes(tr.url, options.signal);
      const ext = inferExtension(tr.url, contentType);
      const num = String(i + 1).padStart(pad, '0');
      const name = `${num} - ${sanitizeFilename(tr.title || `Kapitel ${i + 1}`)}${ext}`;
      files.push({ name, data });
      onProgress({ done: i + 1, total, currentTitle: tr.title || `Kapitel ${i + 1}` });
    }

    const zipBlob = buildZipBlob(files);
    const filename = `${bookTitle}.zip`;
    triggerDownload(zipBlob, filename);
    return filename;
  }

  window.ArchivExporter = {
    sanitizeFilename,
    buildZipBlob,
    exportTrackAsMp3,
    exportBookAsZip
  };
})();
