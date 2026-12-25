/**
 * Cloudflare Pages Function: GET /api/signedUrl?object=<bucket/path>
 * Resolves an untitled.stream storage object path into a 3-hour signed CDN URL.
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

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  let objectParam = (url.searchParams.get('object') || '').trim();
  const legacyBucket = (url.searchParams.get('bucket') || '').trim();
  const legacyPath = (url.searchParams.get('path') || '').trim();

  let bucket = '';
  let objPath = '';

  if (objectParam) {
    objectParam = objectParam.replace(/^\/+/, '');
    const slashIdx = objectParam.indexOf('/');
    if (slashIdx <= 0 || slashIdx === objectParam.length - 1) {
      return new Response(JSON.stringify({ error: 'Invalid object parameter; expected <bucket>/<path>' }), {
        status: 400,
        headers: corsHeaders()
      });
    }
    bucket = objectParam.slice(0, slashIdx);
    objPath = objectParam.slice(slashIdx + 1);
  } else if (legacyBucket && legacyPath) {
    bucket = legacyBucket;
    objPath = legacyPath.replace(/^\/+/, '');
  } else {
    return new Response(JSON.stringify({ error: 'Missing object parameter' }), {
      status: 400,
      headers: corsHeaders()
    });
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
      return new Response(
        JSON.stringify({ error: `Upstream signedUrl fetch failed (${upstream.status})` }),
        { status: upstream.status, headers: corsHeaders() }
      );
    }

    const data = await upstream.json();
    const signedUrl = data.signedUrl || data.signedURL || data.url || '';

    if (!signedUrl) {
      return new Response(JSON.stringify({ error: 'Upstream response did not contain a signedUrl' }), {
        status: 502,
        headers: corsHeaders()
      });
    }

    return new Response(
      JSON.stringify({
        signedUrl,
        expiresInMs: typeof data.expiresInMs === 'number' ? data.expiresInMs : 10800 * 1000
      }),
      { status: 200, headers: corsHeaders() }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err && err.message ? err.message : 'Failed to fetch signedUrl' }),
      { status: 502, headers: corsHeaders() }
    );
  }
}
