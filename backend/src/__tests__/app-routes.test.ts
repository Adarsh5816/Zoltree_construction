import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { env } from '../config/env.js';

describe('Express App Health, Auth Guards & Webhook Security', () => {
  const { app } = createApp();

  it('serves /health with Zoltree SiteBooks metadata', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'ok',
      product: 'Zoltree SiteBooks',
      tagline: 'ABSORB AND UPGRADE',
    });
  });

  it('rejects unauthenticated requests to protected tenant endpoints', async () => {
    const res = await request(app).get('/api/v1/projects');
    expect(res.status).toBe(401);
  });

  it('rejects Telegram webhook calls with invalid or missing secret token', async () => {
    const bad = await request(app)
      .post('/api/v1/telegram/webhook')
      .set('X-Telegram-Bot-Api-Secret-Token', 'wrong-secret')
      .send({ update_id: 1 });
    expect(bad.status).toBe(401);

    const good = await request(app)
      .post('/api/v1/telegram/webhook')
      .set('X-Telegram-Bot-Api-Secret-Token', env.TELEGRAM_WEBHOOK_SECRET)
      .send({ update_id: 1 });
    expect(good.status).toBe(200);
  });
});
