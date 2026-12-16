const MISSING_ASSET_PREFIXES = ['/assets/', '/fonts/'];

export function isMissingAssetPath(pathname) {
  return MISSING_ASSET_PREFIXES.some(prefix => pathname.startsWith(prefix));
}

export default {
  async fetch(request, env) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, {
        status: 405,
        headers: {
          Allow: 'GET, HEAD',
          'Cache-Control': 'no-store',
        },
      });
    }

    const url = new URL(request.url);
    if (isMissingAssetPath(url.pathname)) {
      return new Response(request.method === 'HEAD' ? null : 'Not Found', {
        status: 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    const indexRequest = new Request(new URL('/index.html', url), request);
    const assetResponse = await env.ASSETS.fetch(indexRequest);
    const headers = new Headers(assetResponse.headers);
    headers.set(
      'Cache-Control',
      assetResponse.ok || assetResponse.status === 304 ? 'no-cache, must-revalidate' : 'no-store',
    );

    return new Response(request.method === 'HEAD' ? null : assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    });
  },
};
