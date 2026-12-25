/**
 * Cloudflare Pages Function: GET /api/project?id=<id>
 * Proxies https://untitled.stream/library/project/<id>?_data
 * and returns clean normalized JSON for p1di/archiv.
 */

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

function extractObjectPath(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const match = rawUrl.match(/\/object\/(.+?)(?:\?|$)/);
  return match ? match[1] : '';
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const id = (url.searchParams.get('id') || '').trim();

  if (!id || !/^[A-Za-z0-9_-]{4,128}$/.test(id)) {
    return new Response(JSON.stringify({ error: 'Missing or invalid project id' }), {
      status: 400,
      headers: corsHeaders()
    });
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
      return new Response(
        JSON.stringify({ error: `Upstream project fetch failed (${upstream.status})` }),
        { status: upstream.status, headers: corsHeaders() }
      );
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

    const payload = {
      id: meta.slug || meta.id || id,
      title: meta.title || 'Unbekanntes Hörbuch',
      artist: meta.artist_name || meta.artist || meta.username || '',
      artwork_url: meta.artwork_signed_url || meta.artwork_url || '',
      tracks
    };

    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: corsHeaders()
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err && err.message ? err.message : 'Failed to fetch project' }),
      { status: 502, headers: corsHeaders() }
    );
  }
}
