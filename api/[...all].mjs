let cachedApp = null;

export default async function handler(req, res) {
  try {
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
