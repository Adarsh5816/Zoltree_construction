let cachedApp = null;

function restoreForwardedUrl(req) {
  const url = new URL(req.url || '/', 'http://localhost');
  const forwardedPath = url.searchParams.get('__path');
  if (forwardedPath) {
    url.searchParams.delete('__path');
    const qs = url.searchParams.toString();
    req.url = qs ? `${forwardedPath}?${qs}` : forwardedPath;
  }
}

export default async function handler(req, res) {
  try {
    restoreForwardedUrl(req);
    if (!cachedApp) {
      const mod = await import('../backend/dist/app.js');
      const { app } = mod.createApp();
      cachedApp = app;
    }
    return cachedApp(req, res);
  } catch (err) {
    console.error('[Vercel API Error]', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          error: {
            code: 'SERVERLESS_BOOT_ERROR',
            message: err instanceof Error ? err.message : 'Server initialization failed',
          },
        })
      );
    }
  }
}
