import type { IncomingMessage, ServerResponse } from 'node:http';

let cachedApp: ((req: IncomingMessage, res: ServerResponse) => void) | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (!cachedApp) {
    const mod = await import('../backend/dist/app.js');
    const { app } = mod.createApp();
    cachedApp = app as unknown as (req: IncomingMessage, res: ServerResponse) => void;
  }
  return cachedApp(req, res);
}
