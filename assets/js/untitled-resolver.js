/* ==========================================================================
   untitled-resolver.js — Lazy signedUrl resolver + 3-hour token cache
   Uses same-origin Cloudflare Pages Functions (/api/project, /api/signedUrl)
   with optional API_BASE override (window.UNTITLED_API_BASE or localStorage).
   ========================================================================== */

(function () {
  const TTL_MS = 10800 * 1000; // 3 hours
  const REFRESH_MARGIN_MS = 60 * 1000; // refresh 60s before expiry
  const cache = new Map(); // cacheKey -> { signedUrl, expiresAt }

  function getApiBase() {
    if (typeof window.UNTITLED_API_BASE === 'string' && window.UNTITLED_API_BASE.trim()) {
      return window.UNTITLED_API_BASE.trim().replace(/\/+$/, '');
    }
    try {
      const stored = localStorage.getItem('archiv_untitled_api_base');
      if (stored && stored.trim()) return stored.trim().replace(/\/+$/, '');
    } catch (_) {}
    return '';
  }

  function isUntitledTrack(track) {
    if (!track) return false;
    return Boolean(
      track.source === 'untitled' ||
      track.source === 'untitled.stream' ||
      track.object_path ||
      track.raw_audio_url
    );
  }

  function getObjectPath(track) {
    if (!track) return '';
    if (typeof track === 'string') {
      const m = track.match(/\/object\/(.+?)(?:\?|$)/);
      return m ? m[1].replace(/^\/+/, '') : track.replace(/^\/+/, '');
    }
    if (track.object_path) {
      return String(track.object_path).replace(/^\/+/, '');
    }
    if (track.bucket && track.obj_path) {
      return `${String(track.bucket).replace(/^\/+|\/+$/g, '')}/${String(track.obj_path).replace(/^\/+/, '')}`;
    }
    if (track.raw_audio_url) {
      const m = String(track.raw_audio_url).match(/\/object\/(.+?)(?:\?|$)/);
      if (m) return m[1].replace(/^\/+/, '');
    }
    return '';
  }

  function parseObjectRef(rawUrl, fallbackBucket = 'private-transcoded-audio', fallbackPath = '') {
    const objectPath = fallbackPath
      ? `${fallbackBucket || 'private-transcoded-audio'}/${String(fallbackPath).replace(/^\/+/, '')}`
      : getObjectPath(rawUrl);
    if (!objectPath) return null;
    const slash = objectPath.indexOf('/');
    if (slash === -1) return { bucket: fallbackBucket || 'private-transcoded-audio', objPath: objectPath };
    return { bucket: objectPath.slice(0, slash), objPath: objectPath.slice(slash + 1) };
  }

  function getCacheKey(track) {
    return getObjectPath(track) || (track && (track.raw_audio_url || track.url)) || '';
  }

  function isExpired(track) {
    if (!isUntitledTrack(track)) return false;
    const key = getCacheKey(track);
    if (!key) return false;
    const hit = cache.get(key);
    if (hit) {
      return Date.now() > hit.expiresAt - REFRESH_MARGIN_MS;
    }
    if (track.url && track.expiresAt) {
      return Date.now() > track.expiresAt - REFRESH_MARGIN_MS;
    }
    return !track.url;
  }

  function seed(track) {
    if (!track || !track.url || !track.expiresAt) return;
    const key = getCacheKey(track);
    if (!key) return;
    if (Date.now() < track.expiresAt - REFRESH_MARGIN_MS) {
      cache.set(key, { signedUrl: track.url, expiresAt: track.expiresAt });
    }
  }

  function formatDuration(sec) {
    const total = Math.max(0, Math.round(Number(sec) || 0));
    if (!total) return '';
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return h > 0
      ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  async function fetchProject(projectId, options = {}) {
    if (!projectId) throw new Error('Projekt-ID fehlt.');
    const apiBase = (
      typeof options.apiBase === 'string' && options.apiBase.trim()
        ? options.apiBase
        : getApiBase()
    ).replace(/\/+$/, '');
    const res = await fetch(`${apiBase}/api/project?id=${encodeURIComponent(projectId)}`, {
      cache: 'no-store',
      credentials: 'omit'
    });
    if (!res.ok) {
      throw new Error(`Projekt konnte nicht geladen werden (${res.status}).`);
    }
    return res.json();
  }

  async function resolveTrack(track, options = {}) {
    if (!track) throw new Error('Kein Track übergeben.');
    if (!isUntitledTrack(track)) {
      return track.url || '';
    }

    const key = getCacheKey(track);
    if (!options.forceRefresh && key) {
      const hit = cache.get(key);
      if (hit && Date.now() < hit.expiresAt - REFRESH_MARGIN_MS) {
        return hit.signedUrl;
      }
      if (track.url && track.expiresAt && Date.now() < track.expiresAt - REFRESH_MARGIN_MS) {
        cache.set(key, { signedUrl: track.url, expiresAt: track.expiresAt });
        return track.url;
      }
    }

    const objectPath = getObjectPath(track);
    if (!objectPath) {
      return track.url || '';
    }

    const apiBase = (
      typeof options.apiBase === 'string' && options.apiBase.trim()
        ? options.apiBase
        : (typeof track.apiBase === 'string' && track.apiBase.trim() ? track.apiBase : getApiBase())
    ).replace(/\/+$/, '');
    const ref = parseObjectRef(objectPath);
    const query = 'durationInSeconds=10800&cacheBufferInSeconds=600';
    const candidates = [
      `${apiBase}/api/signedUrl?object=${encodeURIComponent(objectPath)}`
    ];
    if (ref) {
      candidates.push(
        `https://untitled.stream/api/storage/buckets/${encodeURIComponent(ref.bucket)}/objects/${encodeURIComponent(ref.objPath)}/signedUrl?${query}`
      );
    }

    let lastErr = null;
    for (const endpoint of candidates) {
      try {
        const res = await fetch(endpoint, { cache: 'no-store', credentials: 'omit' });
        if (!res.ok) continue;
        const data = await res.json();
        const signedUrl = data.signedUrl || data.signedURL || data.url || '';
        if (signedUrl) {
          const ttl = typeof data.expiresInMs === 'number' && data.expiresInMs > 0 ? data.expiresInMs : TTL_MS;
          const expiresAt = Date.now() + ttl;
          if (key) cache.set(key, { signedUrl, expiresAt });
          track.expiresAt = expiresAt;
          return signedUrl;
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (!options.forceRefresh && track.url) return track.url;
    throw lastErr || new Error('Stream konnte nicht aufgelöst werden.');
  }

  window.UntitledResolver = {
    TTL_MS,
    REFRESH_MARGIN_MS,
    getApiBase,
    isUntitledTrack,
    getObjectPath,
    parseObjectRef,
    isExpired,
    seed,
    formatDuration,
    fetchProject,
    resolveTrack,
    getCacheSize: () => cache.size
  };
})();
