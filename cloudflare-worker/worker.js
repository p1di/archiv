/**
 * Standalone Cloudflare Worker for Känguru Chroniken (untitled.stream backend)
 * Deploy: cd cloudflare-worker && npx wrangler deploy
 *
 * Endpoints:
 *   GET /                  -> health / service info
 *   GET /health            -> health / service info
 *   GET /api/project?id=   -> defaults to S2r4xNWIrVPYLOkmqXqFY (Känguru Chroniken)
 *   GET /api/signedUrl?object=<bucket/path>  (also accepts ?bucket=&path=)
 */

const DEFAULT_PROJECT_ID = 'S2r4xNWIrVPYLOkmqXqFY';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function corsHeaders(extra = {}) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    ...extra
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders()
  });
}

function extractObjectPath(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const match = rawUrl.match(/\/object\/(.+?)(?:\?|$)/);
  return match ? match[1] : '';
}

async function handleProject(url) {
  const rawId = (url.searchParams.get('id') || '').trim();
  const id = rawId || DEFAULT_PROJECT_ID;

  if (!/^[A-Za-z0-9_-]{4,128}$/.test(id)) {
    return jsonResponse({ error: 'Missing or invalid project id' }, 400);
  }

  const upstreamUrl = `https://untitled.stream/library/project/${encodeURIComponent(id)}?_data`;

  try {
    const upstream = await fetch(upstreamUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept': 'application/json'
      }
    });

    if (!upstream.ok) {
      return jsonResponse({ error: `Upstream project fetch failed (${upstream.status})` }, upstream.status);
    }

    const data = await upstream.json();
    const wrapper = data && data.project ? data.project : data || {};
    const meta = wrapper && wrapper.project ? wrapper.project : wrapper;
    const rawTracks = Array.isArray(wrapper.tracks)
      ? wrapper.tracks
      : Array.isArray(data.tracks)
        ? data.tracks
        : [];

    const tracks = rawTracks
      .filter((t) => t && (t.audio_fallback_url || t.audio_url))
      .map((t, idx) => {
        const rawAudioUrl = t.audio_fallback_url || t.audio_url || '';
        const objectPath = extractObjectPath(rawAudioUrl);
        return {
          index: idx + 1,
          id: t.id || `track-${idx + 1}`,
          title: t.title || `Teil ${idx + 1}`,
          duration: typeof t.duration === 'number' ? t.duration : Number(t.duration) || 0,
          raw_audio_url: rawAudioUrl,
          object_path: objectPath
        };
      });

    return jsonResponse({
      id: meta.slug || meta.id || id,
      title: meta.title || 'Känguru Chroniken',
      artist: meta.artist_name || meta.artist || meta.username || '',
      artwork_url: meta.artwork_signed_url || meta.artwork_url || '',
      tracks
    });
  } catch (err) {
    return jsonResponse({ error: err && err.message ? err.message : 'Failed to fetch project' }, 502);
  }
}

async function handleSignedUrl(url) {
  let objectParam = (url.searchParams.get('object') || '').trim();
  const legacyBucket = (url.searchParams.get('bucket') || '').trim();
  const legacyPath = (url.searchParams.get('path') || '').trim();

  let bucket = '';
  let objPath = '';

  if (objectParam) {
    objectParam = objectParam.replace(/^\/+/, '');
    const slashIdx = objectParam.indexOf('/');
    if (slashIdx <= 0 || slashIdx === objectParam.length - 1) {
      return jsonResponse({ error: 'Invalid object parameter; expected <bucket>/<path>' }, 400);
    }
    bucket = objectParam.slice(0, slashIdx);
    objPath = objectParam.slice(slashIdx + 1);
  } else if (legacyBucket && legacyPath) {
    bucket = legacyBucket;
    objPath = legacyPath.replace(/^\/+/, '');
  } else {
    return jsonResponse({ error: 'Missing object parameter' }, 400);
  }

  const upstreamUrl =
    `https://untitled.stream/api/storage/buckets/${encodeURIComponent(bucket)}` +
    `/objects/${encodeURIComponent(objPath)}/signedUrl?durationInSeconds=10800&cacheBufferInSeconds=600`;

  try {
    const upstream = await fetch(upstreamUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept': 'application/json'
      }
    });

    if (!upstream.ok) {
      return jsonResponse({ error: `Upstream signedUrl fetch failed (${upstream.status})` }, upstream.status);
    }

    const data = await upstream.json();
    const signedUrl = data.signedUrl || data.signedURL || data.url || '';

    if (!signedUrl) {
      return jsonResponse({ error: 'Upstream response did not contain a signedUrl' }, 502);
    }

    return jsonResponse({
      signedUrl,
      expiresInMs: typeof data.expiresInMs === 'number' ? data.expiresInMs : 10800 * 1000
    });
  } catch (err) {
    return jsonResponse({ error: err && err.message ? err.message : 'Failed to fetch signedUrl' }, 502);
  }
}

export default {
  async fetch(request) {
    const method = request.method.toUpperCase();
    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    if (method !== 'GET' && method !== 'HEAD') {
      return jsonResponse({ error: 'Method not allowed' }, 405);
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/' || path === '/health') {
      return jsonResponse({
        ok: true,
        service: 'archiv-kanguru-worker',
        defaultProjectId: DEFAULT_PROJECT_ID,
        endpoints: ['/api/project?id=...', '/api/signedUrl?object=...']
      });
    }
    if (path === '/api/project') {
      return handleProject(url);
    }
    if (path === '/api/signedUrl') {
      return handleSignedUrl(url);
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }
};
