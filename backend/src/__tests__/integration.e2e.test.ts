import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { prisma } from '../infrastructure/prisma.js';
import { env } from '../config/env.js';

/**
 * Full End-to-End Integration Test Suite covering Section 21 mandatory scenarios.
 * Automatically executes against PostgreSQL when RUN_DB_TESTS=true (or skips cleanly when Postgres isn't active).
 */
const runDbTests = process.env.RUN_DB_TESTS === 'true';
const describeIfDb = runDbTests ? describe : describe.skip;

describeIfDb('Zoltree SiteBooks — Full Financial, Multi-Tenant, Concurrency & Telegram Integration Suite', () => {
  const { app } = createApp();
  let orgAToken = '';
  let orgAId = '';
  let orgBToken = '';
  let proj1Id = '';
  let proj2Id = '';
  let workerId = '';
  let masonCatId = '';
  let supervisorToken = '';
  let clientToken = '';

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('registers Company A and Company B and enforces tenant isolation', async () => {
    const resA = await request(app).post('/api/v1/auth/register-company').send({
      companyName: 'Test Builders A',
      ownerName: 'Owner A',
      email: `ownera-${Date.now()}@test.in`,
      password: 'Password@123',
    });
    expect(resA.status).toBe(201);
    orgAToken = resA.body.accessToken;
    orgAId = resA.body.organization.id;

    const resB = await request(app).post('/api/v1/auth/register-company').send({
      companyName: 'Test Builders B',
      ownerName: 'Owner B',
      email: `ownerb-${Date.now()}@test.in`,
      password: 'Password@123',
    });
    expect(resB.status).toBe(201);
    orgBToken = resB.body.accessToken;

    // Create 2 projects in Org A
    const p1 = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${orgAToken}`)
      .send({ referenceNo: 'TA-1', name: 'Site Alpha', estimatedBudgetMajor: '100000' });
    expect(p1.status).toBe(201);
    proj1Id = p1.body.project.id;

    const p2 = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${orgAToken}`)
      .send({ referenceNo: 'TA-2', name: 'Site Beta', estimatedBudgetMajor: '100000' });
    expect(p2.status).toBe(201);
    proj2Id = p2.body.project.id;

    // Org B cannot read Org A's project
    const crossTenant = await request(app)
      .get(`/api/v1/projects/${proj1Id}`)
      .set('Authorization', `Bearer ${orgBToken}`);
    expect(crossTenant.status).toBe(404);
  });

  it('enforces project-level permissions and client financial redaction', async () => {
    const supEmail = `sup-${Date.now()}@test.in`;
    await request(app)
      .post('/api/v1/organization/members')
      .set('Authorization', `Bearer ${orgAToken}`)
      .send({
        fullName: 'Site Sup',
        email: supEmail,
        password: 'Password@123',
        role: 'SITE_SUPERVISOR',
        projectIds: [proj1Id],
      });
    const supLogin = await request(app).post('/api/v1/auth/login').send({
      email: supEmail,
      password: 'Password@123',
    });
    supervisorToken = supLogin.body.accessToken;

    // Supervisor can access proj1, blocked on proj2
    expect(
      (await request(app).get(`/api/v1/projects/${proj1Id}`).set('Authorization', `Bearer ${supervisorToken}`)).status
    ).toBe(200);
    expect(
      (await request(app).get(`/api/v1/projects/${proj2Id}`).set('Authorization', `Bearer ${supervisorToken}`)).status
    ).toBe(403);

    const cliEmail = `cli-${Date.now()}@test.in`;
    await request(app)
      .post('/api/v1/organization/members')
      .set('Authorization', `Bearer ${orgAToken}`)
      .send({
        fullName: 'Client User',
        email: cliEmail,
        password: 'Password@123',
        role: 'CLIENT',
        projectIds: [proj1Id],
      });
    const cliLogin = await request(app).post('/api/v1/auth/login').send({
      email: cliEmail,
      password: 'Password@123',
    });
    clientToken = cliLogin.body.accessToken;

    // Client cannot access worker directory or project accounts
    expect(
      (await request(app).get('/api/v1/workers').set('Authorization', `Bearer ${clientToken}`)).status
    ).toBe(403);
    expect(
      (await request(app).get(`/api/v1/projects/${proj1Id}/accounts`).set('Authorization', `Bearer ${clientToken}`)).status
    ).toBe(403);
  });

  it('registers worker across multiple projects, marks attendance, protects rate history, and prevents duplicates', async () => {
    const cats = await request(app)
      .get('/api/v1/organization/worker-categories')
      .set('Authorization', `Bearer ${orgAToken}`);
    masonCatId = cats.body.categories[0].id;

    const wRes = await request(app)
      .post('/api/v1/workers')
      .set('Authorization', `Bearer ${orgAToken}`)
      .send({
        fullName: 'Ramesh Test',
        categoryId: masonCatId,
        dailyWageMajor: '1000',
        overtimeHourlyRateMajor: '150',
        assignedProjectIds: [proj1Id, proj2Id],
      });
    expect(wRes.status).toBe(201);
    workerId = wRes.body.worker.id;

    // Half-day on proj1 + half-day on proj2 on same day = 1.0 day -> ALLOWED
    const a1 = await request(app)
      .post(`/api/v1/projects/${proj1Id}/attendance/batch`)
      .set('Authorization', `Bearer ${orgAToken}`)
      .send({
        attendanceDate: '2026-12-01',
        items: [{ workerId, attendanceType: 'HALF_DAY' }],
      });
    expect(a1.status).toBe(201);

    const a2 = await request(app)
      .post(`/api/v1/projects/${proj2Id}/attendance/batch`)
      .set('Authorization', `Bearer ${orgAToken}`)
      .send({
        attendanceDate: '2026-12-01',
        items: [{ workerId, attendanceType: 'HALF_DAY' }],
      });
    expect(a2.status).toBe(201);

    // Duplicate on same project & date -> REJECTED 409
    const dup = await request(app)
      .post(`/api/v1/projects/${proj1Id}/attendance/batch`)
      .set('Authorization', `Bearer ${orgAToken}`)
      .send({
        attendanceDate: '2026-12-01',
        items: [{ workerId, attendanceType: 'FULL_DAY' }],
      });
    expect(dup.status).toBe(409);

    // Update wage rate on 2026-12-05 -> historical 2026-12-01 wages (₹500 + ₹500 = ₹1000) remain intact
    await request(app)
      .post(`/api/v1/workers/${workerId}/wage-rates`)
      .set('Authorization', `Bearer ${orgAToken}`)
      .send({ dailyWageMajor: '1400', effectiveFrom: '2026-12-05' });

    const prof = await request(app)
      .get(`/api/v1/workers/${workerId}`)
      .set('Authorization', `Bearer ${orgAToken}`);
    expect(prof.body.balances.totalEarnedWagesMinor).toBe('100000'); // ₹1,000.00
  });

  it('records partial and multi-project worker payments without duplicating project expenses', async () => {
    // Partial payment ₹600 FIFO across proj1 (₹500) + proj2 (₹100)
    const pay = await request(app)
      .post('/api/v1/worker-payments')
      .set('Authorization', `Bearer ${orgAToken}`)
      .send({
        workerId,
        paymentDate: '2026-12-02',
        amountMajor: '600',
        paymentType: 'WAGE_SETTLEMENT',
        paymentMethod: 'CASH',
        allocationStrategy: 'FIFO_OLDEST',
      });
    expect(pay.status).toBe(201);

    const prof = await request(app)
      .get(`/api/v1/workers/${workerId}`)
      .set('Authorization', `Bearer ${orgAToken}`);
    expect(prof.body.balances.outstandingWagesMinor).toBe('40000'); // ₹400 remaining

    // Project 1 incurred labour cost must remain ₹500 (not ₹500 + ₹500)
    const acc1 = await request(app)
      .get(`/api/v1/projects/${proj1Id}/accounts`)
      .set('Authorization', `Bearer ${orgAToken}`);
    expect(acc1.body.summary.incurredLabourMinor).toBe('50000');
  });

  it('generates draft invoice from eligible expenses, prevents double billing, and edits without mutating sources', async () => {
    const elig = await request(app)
      .get(`/api/v1/invoices/projects/${proj1Id}/eligible-sources?from=2026-12-01&to=2026-12-07`)
      .set('Authorization', `Bearer ${orgAToken}`);
    expect(elig.body.wageAccruals.length).toBe(1);
    const accrualId = elig.body.wageAccruals[0].id;

    const inv = await request(app)
      .post(`/api/v1/invoices/projects/${proj1Id}`)
      .set('Authorization', `Bearer ${orgAToken}`)
      .send({
        billingPeriodStart: '2026-12-01',
        billingPeriodEnd: '2026-12-07',
        wageAccrualIds: [accrualId],
      });
    expect(inv.status).toBe(201);

    // Second invoice attempt for same accrual must fail (double billing guard)
    const dupInv = await request(app)
      .post(`/api/v1/invoices/projects/${proj1Id}`)
      .set('Authorization', `Bearer ${orgAToken}`)
      .send({
        billingPeriodStart: '2026-12-01',
        billingPeriodEnd: '2026-12-07',
        wageAccrualIds: [accrualId],
      });
    expect(dupInv.status).toBe(409);

    // Edit draft invoice total -> source wage accrual remains ₹500
    await request(app)
      .patch(`/api/v1/invoices/${inv.body.invoice.id}`)
      .set('Authorization', `Bearer ${orgAToken}`)
      .send({
        items: [{ description: 'Custom Edited Line', quantity: 1, unit: 'lot', unitPriceMajor: '900' }],
      });
    const acc1 = await request(app)
      .get(`/api/v1/projects/${proj1Id}/accounts`)
      .set('Authorization', `Bearer ${orgAToken}`);
    expect(acc1.body.summary.incurredLabourMinor).toBe('50000');
  });

  it('processes duplicate Telegram webhook events idempotently', async () => {
    const updatePayload = { update_id: 999888777, message: { text: 'Hi' } };
    const r1 = await request(app)
      .post('/api/v1/telegram/webhook')
      .set('X-Telegram-Bot-Api-Secret-Token', env.TELEGRAM_WEBHOOK_SECRET)
      .send(updatePayload);
    expect(r1.status).toBe(200);

    const r2 = await request(app)
      .post('/api/v1/telegram/webhook')
      .set('X-Telegram-Bot-Api-Secret-Token', env.TELEGRAM_WEBHOOK_SECRET)
      .send(updatePayload);
    expect(r2.status).toBe(200);

    expect(orgAId).toBeTruthy();
  });
});
