import crypto from 'node:crypto';
import { Bot, Context, InlineKeyboard, Keyboard } from 'grammy';
import { Router } from 'express';
import {
  addDaysToDateStr,
  formatMinorToMajor,
  getDateRangeForPreset,
  getOrgDateString,
  hasPermission,
  sumMinor,
} from '@zoltree/shared';
import { env } from '../../config/env.js';
import { prisma } from '../../infrastructure/prisma.js';
import { sha256Hex } from '../../infrastructure/crypto.js';
import { storageService, validateUploadBuffer } from '../../infrastructure/s3.js';
import { RequestContext } from '../../middleware/auth.js';
import { telegramService } from './telegram.service.js';
import { projectsService } from '../projects/projects.service.js';
import { workersService } from '../workers/workers.service.js';
import { attendanceService } from '../attendance/attendance.service.js';
import { purchasesService } from '../purchases/purchases.service.js';
import { workerPaymentsService } from '../worker-payments/worker-payments.service.js';
import { accountsService } from '../accounts/accounts.service.js';
import { dashboardsService } from '../dashboards/dashboards.service.js';
import { reportsService } from '../reports/reports.service.js';

const PAGE_SIZE = 8;

const MENU_ITEMS = {
  ATTENDANCE: '📋 Mark Attendance',
  GROUP_LABOUR: '👷 Group Labour',
  PURCHASES: '🛒 Add Purchases',
  LABOUR_PAYMENT: '💸 Record Labour Payment',
  WORKER_BALANCE: '👤 Worker Balance',
  REGISTER_WORKER: '➕ Register Worker',
  WORKER_ADVANCE: '💵 Worker Advance',
  PENDING_WAGES: '⏳ Pending Wages',
  DAILY_SUMMARY: '📊 Daily Project Summary',
  WEEKLY_SUMMARY: '📈 Weekly Project Summary',
  PROJECT_ACCOUNTS: '🏦 Project Accounts',
  SITE_LOCATION: '📍 Site Location',
  VIEW_INVOICES: '🧾 View Invoices',
} as const;

function buildMainMenuKeyboard(ctx: RequestContext): Keyboard {
  const kb = new Keyboard();
  if (hasPermission(ctx.orgRole, 'attendance:mark')) kb.text(MENU_ITEMS.ATTENDANCE);
  if (hasPermission(ctx.orgRole, 'group_labour:create')) kb.text(MENU_ITEMS.GROUP_LABOUR);
  kb.row();
  if (hasPermission(ctx.orgRole, 'purchases:create')) kb.text(MENU_ITEMS.PURCHASES);
  if (hasPermission(ctx.orgRole, 'worker_payments:create')) kb.text(MENU_ITEMS.LABOUR_PAYMENT);
  kb.row();
  if (hasPermission(ctx.orgRole, 'workers:read')) kb.text(MENU_ITEMS.WORKER_BALANCE);
  if (hasPermission(ctx.orgRole, 'workers:create')) kb.text(MENU_ITEMS.REGISTER_WORKER);
  kb.row();
  if (hasPermission(ctx.orgRole, 'worker_payments:advance')) kb.text(MENU_ITEMS.WORKER_ADVANCE);
  if (hasPermission(ctx.orgRole, 'workers:read')) kb.text(MENU_ITEMS.PENDING_WAGES);
  kb.row();
  kb.text(MENU_ITEMS.DAILY_SUMMARY).text(MENU_ITEMS.WEEKLY_SUMMARY).row();
  if (hasPermission(ctx.orgRole, 'accounts:view')) kb.text(MENU_ITEMS.PROJECT_ACCOUNTS);
  kb.text(MENU_ITEMS.SITE_LOCATION).row();
  if (hasPermission(ctx.orgRole, 'invoices:view')) kb.text(MENU_ITEMS.VIEW_INVOICES);
  return kb.resized();
}

function fmtMoney(amountMinor: bigint, ctx: RequestContext): string {
  return formatMinorToMajor(amountMinor, ctx.currency, ctx.minorUnitExponent);
}

interface SessionState {
  projectId?: string;
  projectName?: string;
  date?: string;
  page?: number;
  search?: string;
  selected?: Record<string, { type: 'FULL_DAY' | 'HALF_DAY'; otHours?: string }>;
  activeWorkerId?: string;
  items?: Array<{ itemName: string; lineTotalMajor: string }>;
  vendorId?: string;
  paymentStatus?: 'PAID' | 'UNPAID';
  amountMajor?: string;
  paymentMethod?: 'CASH' | 'UPI' | 'BANK_TRANSFER';
  paymentType?: 'WAGE_SETTLEMENT' | 'ADVANCE';
  categoryId?: string;
  headcount?: number;
  workerDraft?: Record<string, string>;
  confirmToken?: string;
}

export function createTelegramBot(token: string): Bot {
  const bot = new Bot(token);

  // Middleware: Idempotent update_id processing + auth resolution
  bot.use(async (tgCtx, next) => {
    const updateId = tgCtx.update.update_id;
    const chatId = tgCtx.chat?.id;
    const claimed = await telegramService.claimUpdateId(updateId, chatId);
    if (!claimed) {
      return; // Duplicate Telegram webhook retry — safely ignore
    }
    await next();
  });

  async function requireLinkedUser(tgCtx: Context): Promise<RequestContext | null> {
    if (!tgCtx.from) return null;
    const appCtx = await telegramService.resolveContext(tgCtx.from.id);
    if (!appCtx) {
      await tgCtx.reply(
        'Welcome to *Zoltree SiteBooks* (`ABSORB AND UPGRADE`).\n\nYour Telegram account is not linked yet.\n1. Log in to Zoltree SiteBooks on Web\n2. Go to *Settings -> Link Telegram*\n3. Send `/link YOUR_CODE` here.',
        { parse_mode: 'Markdown' }
      );
      return null;
    }
    return appCtx;
  }

  async function showMainMenu(tgCtx: Context, appCtx: RequestContext, prefix = '') {
    if (tgCtx.from && tgCtx.chat) {
      await telegramService.clearSession(tgCtx.from.id, tgCtx.chat.id);
    }
    await tgCtx.reply(
      `${prefix}*Zoltree SiteBooks* (${appCtx.orgRole})\nSelect an action:`,
      { parse_mode: 'Markdown', reply_markup: buildMainMenuKeyboard(appCtx) }
    );
  }

  bot.command('link', async (tgCtx) => {
    const code = tgCtx.match?.trim();
    if (!code || !tgCtx.from || !tgCtx.chat) {
      await tgCtx.reply('Usage: `/link YOUR_8_CHAR_CODE`', { parse_mode: 'Markdown' });
      return;
    }
    const res = await telegramService.linkAccountWithCode({
      code,
      telegramUserId: tgCtx.from.id,
      telegramChatId: tgCtx.chat.id,
      telegramUsername: tgCtx.from.username,
      firstName: tgCtx.from.first_name,
    });
    if (!res.ok) {
      await tgCtx.reply(`❌ ${res.message}`);
      return;
    }
    const appCtx = await telegramService.resolveContext(tgCtx.from.id);
    if (appCtx) {
      await showMainMenu(tgCtx, appCtx, `✅ ${res.message}\n\n`);
    }
  });

  bot.command('start', async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (appCtx) await showMainMenu(tgCtx, appCtx);
  });

  bot.hears(/^hi$/i, async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (appCtx) await showMainMenu(tgCtx, appCtx);
  });

  async function sendProjectPicker(
    tgCtx: Context,
    appCtx: RequestContext,
    workflow: string,
    extraState: SessionState = {}
  ) {
    const projects = await projectsService.listProjects(appCtx, { status: 'ACTIVE' });
    if (projects.length === 0) {
      await tgCtx.reply('No active projects found for your account.');
      return;
    }
    await telegramService.saveSession({
      telegramUserId: tgCtx.from!.id,
      chatId: tgCtx.chat!.id,
      organizationId: appCtx.organizationId!,
      userId: appCtx.userId,
      workflow,
      step: 'PICK_PROJECT',
      state: extraState as Record<string, unknown>,
    });

    const kb = new InlineKeyboard();
    for (const p of projects.slice(0, 12)) {
      kb.text(`${p.name} (${p.referenceNo})`, `proj:${p.id}`).row();
    }
    kb.text('❌ Cancel', 'nav:cancel');
    await tgCtx.reply('Select Project:', { reply_markup: kb });
  }

  async function sendDatePicker(tgCtx: Context, appCtx: RequestContext, workflow: string) {
    const today = getOrgDateString(new Date(), appCtx.timezone);
    const yesterday = addDaysToDateStr(today, -1);
    await telegramService.saveSession({
      telegramUserId: tgCtx.from!.id,
      chatId: tgCtx.chat!.id,
      organizationId: appCtx.organizationId!,
      userId: appCtx.userId,
      workflow,
      step: 'PICK_DATE',
      state: {},
    });
    const kb = new InlineKeyboard()
      .text(`Today (${today})`, `date:${today}`)
      .text(`Yesterday (${yesterday})`, `date:${yesterday}`)
      .row()
      .text('📅 Custom Date (YYYY-MM-DD)', 'date:custom')
      .row()
      .text('❌ Cancel', 'nav:cancel');
    await tgCtx.reply('Select Date:', { reply_markup: kb });
  }

  async function renderAttendanceWorkerPage(
    tgCtx: Context,
    appCtx: RequestContext,
    state: SessionState,
    edit = false
  ) {
    const workers = await workersService.listWorkers(appCtx, {
      status: 'ACTIVE',
      search: state.search,
    });
    const page = state.page ?? 0;
    const totalPages = Math.max(1, Math.ceil(workers.length / PAGE_SIZE));
    const slice = workers.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    const selected = state.selected ?? {};

    const kb = new InlineKeyboard();
    for (const w of slice) {
      const sel = selected[w.id];
      const mark = sel ? (sel.type === 'HALF_DAY' ? '🌗' : '✅') : '⬜';
      kb.text(`${mark} ${w.fullName} (${w.category.name})`, `att:tog:${w.id}`).row();
    }
    if (page > 0) kb.text('◀ Prev', `att:page:${page - 1}`);
    kb.text(`Page ${page + 1}/${totalPages}`, 'noop');
    if (page + 1 < totalPages) kb.text('Next ▶', `att:page:${page + 1}`);
    kb.row();
    kb.text('✅ Select All', 'att:all').text('📋 Copy Yesterday', 'att:copy').row();
    kb.text('🔍 Search', 'att:search').text('🧹 Clear', 'att:clear').row();
    kb.text(`Continue (${Object.keys(selected).length}) ➡`, 'att:preview').row();
    kb.text('⬅ Back', 'nav:cancel').text('❌ Cancel', 'nav:cancel');

    const text = `*Mark Attendance* — ${state.projectName}\nDate: \`${state.date}\`\nSelected: *${Object.keys(selected).length}* workers${state.search ? `\nFilter: _${state.search}_` : ''}`;
    if (edit && tgCtx.callbackQuery?.message) {
      await tgCtx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: kb });
    } else {
      await tgCtx.reply(text, { parse_mode: 'Markdown', reply_markup: kb });
    }
  }

  // Menu triggers
  bot.hears(MENU_ITEMS.ATTENDANCE, async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx || !hasPermission(appCtx.orgRole, 'attendance:mark')) return;
    await sendDatePicker(tgCtx, appCtx, 'ATTENDANCE');
  });

  bot.hears(MENU_ITEMS.GROUP_LABOUR, async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx || !hasPermission(appCtx.orgRole, 'group_labour:create')) return;
    await sendDatePicker(tgCtx, appCtx, 'GROUP_LABOUR');
  });

  bot.hears(MENU_ITEMS.PURCHASES, async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx || !hasPermission(appCtx.orgRole, 'purchases:create')) return;
    await sendDatePicker(tgCtx, appCtx, 'PURCHASE');
  });

  bot.hears(MENU_ITEMS.LABOUR_PAYMENT, async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx || !hasPermission(appCtx.orgRole, 'worker_payments:create')) return;
    await telegramService.saveSession({
      telegramUserId: tgCtx.from!.id,
      chatId: tgCtx.chat!.id,
      organizationId: appCtx.organizationId!,
      userId: appCtx.userId,
      workflow: 'WORKER_PAYMENT',
      step: 'SEARCH_WORKER',
      state: { paymentType: 'WAGE_SETTLEMENT' },
    });
    await tgCtx.reply('Enter worker name, code (e.g. WRK-0001), or mobile to search:');
  });

  bot.hears(MENU_ITEMS.WORKER_ADVANCE, async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx || !hasPermission(appCtx.orgRole, 'worker_payments:advance')) return;
    await telegramService.saveSession({
      telegramUserId: tgCtx.from!.id,
      chatId: tgCtx.chat!.id,
      organizationId: appCtx.organizationId!,
      userId: appCtx.userId,
      workflow: 'WORKER_PAYMENT',
      step: 'SEARCH_WORKER',
      state: { paymentType: 'ADVANCE' },
    });
    await tgCtx.reply('Enter worker name or code to record an *Advance*:', { parse_mode: 'Markdown' });
  });

  bot.hears(MENU_ITEMS.WORKER_BALANCE, async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx || !hasPermission(appCtx.orgRole, 'workers:read')) return;
    await telegramService.saveSession({
      telegramUserId: tgCtx.from!.id,
      chatId: tgCtx.chat!.id,
      organizationId: appCtx.organizationId!,
      userId: appCtx.userId,
      workflow: 'WORKER_BALANCE',
      step: 'SEARCH_WORKER',
      state: {},
    });
    await tgCtx.reply('Enter worker name, code, or mobile number:');
  });

  bot.hears(MENU_ITEMS.REGISTER_WORKER, async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx || !hasPermission(appCtx.orgRole, 'workers:create')) return;
    await telegramService.saveSession({
      telegramUserId: tgCtx.from!.id,
      chatId: tgCtx.chat!.id,
      organizationId: appCtx.organizationId!,
      userId: appCtx.userId,
      workflow: 'REGISTER_WORKER',
      step: 'ASK_NAME',
      state: { workerDraft: {} },
    });
    await tgCtx.reply('Enter worker full name:');
  });

  bot.hears(MENU_ITEMS.PENDING_WAGES, async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx) return;
    const pending = await workersService.listWorkers(appCtx, { balanceFilter: 'PENDING' });
    if (pending.length === 0) {
      await tgCtx.reply('✅ No pending worker wages.');
      return;
    }
    const total = sumMinor(pending.map((w) => w.balances.outstandingWagesMinor));
    const lines = pending
      .slice(0, 15)
      .map((w) => `• ${w.fullName} (${w.workerCode}): *${fmtMoney(w.balances.outstandingWagesMinor, appCtx)}*`);
    await tgCtx.reply(
      `⏳ *Pending Worker Wages* (${pending.length})\nTotal: *${fmtMoney(total, appCtx)}*\n\n${lines.join('\n')}`,
      { parse_mode: 'Markdown' }
    );
  });

  bot.hears(MENU_ITEMS.DAILY_SUMMARY, async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx) return;
    await sendProjectPicker(tgCtx, appCtx, 'DAILY_SUMMARY');
  });

  bot.hears(MENU_ITEMS.WEEKLY_SUMMARY, async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx) return;
    await sendProjectPicker(tgCtx, appCtx, 'WEEKLY_SUMMARY');
  });

  bot.hears(MENU_ITEMS.PROJECT_ACCOUNTS, async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx || !hasPermission(appCtx.orgRole, 'accounts:view')) return;
    await sendProjectPicker(tgCtx, appCtx, 'PROJECT_ACCOUNTS');
  });

  bot.hears(MENU_ITEMS.SITE_LOCATION, async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx) return;
    await sendProjectPicker(tgCtx, appCtx, 'SITE_LOCATION');
  });

  bot.hears(MENU_ITEMS.VIEW_INVOICES, async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx || !hasPermission(appCtx.orgRole, 'invoices:view')) return;
    const invoices = await prisma.invoice.findMany({
      where: { organizationId: appCtx.organizationId!, status: { not: 'CANCELLED' } },
      include: { project: true },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    if (invoices.length === 0) {
      await tgCtx.reply('No invoices found.');
      return;
    }
    const lines = invoices.map(
      (i) =>
        `• *${i.invoiceNumber}* (${i.project.name}) — ${i.status} | Total: ${fmtMoney(i.totalAmountMinor, appCtx)} | Due: ${fmtMoney(i.balanceDueMinor, appCtx)}`
    );
    await tgCtx.reply(`🧾 *Recent Invoices*\n\n${lines.join('\n')}`, { parse_mode: 'Markdown' });
  });

  // Callback queries
  bot.on('callback_query:data', async (tgCtx) => {
    await tgCtx.answerCallbackQuery().catch(() => undefined);
    const data = tgCtx.callbackQuery.data;
    if (data === 'noop') return;

    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx || !tgCtx.from || !tgCtx.chat) return;

    if (data === 'nav:cancel') {
      await showMainMenu(tgCtx, appCtx, 'Cancelled. ');
      return;
    }

    const session = await telegramService.getSession(tgCtx.from.id, tgCtx.chat.id);
    if (!session) {
      await showMainMenu(tgCtx, appCtx, 'Session expired. ');
      return;
    }
    const state = (session.stateJson ?? {}) as SessionState;

    // Date selection
    if (data.startsWith('date:')) {
      const val = data.slice(5);
      if (val === 'custom') {
        await telegramService.saveSession({
          telegramUserId: tgCtx.from.id,
          chatId: tgCtx.chat.id,
          organizationId: appCtx.organizationId!,
          userId: appCtx.userId,
          workflow: session.workflow,
          step: 'ENTER_CUSTOM_DATE',
          state: state as Record<string, unknown>,
        });
        await tgCtx.reply('Enter date as `YYYY-MM-DD` (e.g. 2026-12-07):', { parse_mode: 'Markdown' });
        return;
      }
      state.date = val;
      if (session.workflow === 'WORKER_PAYMENT') {
        const preview = await workerPaymentsService.previewPayment(appCtx, state.activeWorkerId!, state.amountMajor);
        const token = crypto.randomBytes(6).toString('hex');
        state.confirmToken = token;
        await telegramService.saveSession({
          telegramUserId: tgCtx.from.id,
          chatId: tgCtx.chat.id,
          organizationId: appCtx.organizationId!,
          userId: appCtx.userId,
          workflow: 'WORKER_PAYMENT',
          step: 'PICK_METHOD',
          state: state as Record<string, unknown>,
        });
        const kb = new InlineKeyboard()
          .text('Cash', 'wpay:method:CASH')
          .text('UPI', 'wpay:method:UPI')
          .text('Bank Transfer', 'wpay:method:BANK_TRANSFER')
          .row()
          .text('❌ Cancel', 'nav:cancel');
        await tgCtx.reply(
          `Worker: *${preview.worker.fullName}*\nOutstanding: ${fmtMoney(preview.outstandingWagesMinor, appCtx)}\nProposed: *${state.amountMajor}*\nSelect Payment Method:`,
          { parse_mode: 'Markdown', reply_markup: kb }
        );
        return;
      }
      await sendProjectPicker(tgCtx, appCtx, session.workflow, state);
      return;
    }

    // Project selection
    if (data.startsWith('proj:')) {
      const projectId = data.slice(5);
      const proj = await projectsService.getProjectById(appCtx, projectId);
      state.projectId = proj.id;
      state.projectName = proj.name;

      if (session.workflow === 'DAILY_SUMMARY') {
        const today = getOrgDateString(new Date(), appCtx.timezone);
        const rec = await attendanceService.getDailySiteRecord(appCtx, proj.id, today);
        await telegramService.clearSession(tgCtx.from.id, tgCtx.chat.id);
        await tgCtx.reply(
          `📊 *Daily Summary — ${proj.name}* (${today})\nWorkers Present: *${rec.totals.workersPresent}*\nGroup Headcount: *${rec.totals.groupHeadcount}*\nLabour Cost: *${fmtMoney(rec.totals.totalLabourCostMinor, appCtx)}*\nPurchases: *${fmtMoney(rec.totals.totalPurchasesMinor, appCtx)}*\nTotal Expense: *${fmtMoney(rec.totals.totalDailyExpenseMinor, appCtx)}*`,
          { parse_mode: 'Markdown' }
        );
        return;
      }

      if (session.workflow === 'WEEKLY_SUMMARY') {
        const today = getOrgDateString(new Date(), appCtx.timezone);
        const wb = getDateRangeForPreset('WEEKLY', appCtx.timezone, { referenceDate: today });
        const dash = await dashboardsService.getProjectDashboard(appCtx, proj.id, {
          preset: 'CUSTOM',
          from: wb.from,
          to: wb.to,
        });
        await telegramService.clearSession(tgCtx.from.id, tgCtx.chat.id);
        if (!dash.isClientView && dash.metrics) {
          await tgCtx.reply(
            `📈 *Weekly Summary — ${proj.name}* (${wb.from} to ${wb.to})\nLabour: *${fmtMoney(dash.metrics.labourMinor, appCtx)}*\nPurchases: *${fmtMoney(dash.metrics.purchaseMinor, appCtx)}*\nTotal Expense: *${fmtMoney(dash.metrics.totalExpenseMinor, appCtx)}*\nWages Paid: *${fmtMoney(dash.metrics.wagesPaidMinor, appCtx)}*`,
            { parse_mode: 'Markdown' }
          );
        }
        return;
      }

      if (session.workflow === 'PROJECT_ACCOUNTS') {
        const acc = await accountsService.getProjectAccounts(appCtx, proj.id);
        await telegramService.clearSession(tgCtx.from.id, tgCtx.chat.id);
        await tgCtx.reply(
          `🏦 *Project Accounts — ${proj.name}*\nIncurred Expenses: *${fmtMoney(acc.summary.totalIncurredExpenseMinor, appCtx)}*\nCash Outflow: *${fmtMoney(acc.summary.totalCashOutflowMinor, appCtx)}*\nCustomer Inflow: *${fmtMoney(acc.summary.totalCashInflowMinor, appCtx)}*\nCash Balance: *${fmtMoney(acc.summary.projectCashBalanceMinor, appCtx)}*\nLabour Payable: *${fmtMoney(acc.summary.labourPayableBalanceMinor, appCtx)}*\nVendor Payable: *${fmtMoney(acc.summary.vendorPayableMinor, appCtx)}*`,
          { parse_mode: 'Markdown' }
        );
        return;
      }

      if (session.workflow === 'SITE_LOCATION') {
        await telegramService.clearSession(tgCtx.from.id, tgCtx.chat.id);
        if (!proj.googleMapsUrl) {
          await tgCtx.reply(`📍 Location has not been captured for *${proj.name}* yet. Capture via Web GPS tab.`, {
            parse_mode: 'Markdown',
          });
          return;
        }
        await tgCtx.reply(`📍 *${proj.name}* Site Location:\n${proj.googleMapsUrl}`, {
          parse_mode: 'Markdown',
        });
        return;
      }

      if (session.workflow === 'ATTENDANCE') {
        state.page = 0;
        state.selected = state.selected ?? {};
        await telegramService.saveSession({
          telegramUserId: tgCtx.from.id,
          chatId: tgCtx.chat.id,
          organizationId: appCtx.organizationId!,
          userId: appCtx.userId,
          workflow: 'ATTENDANCE',
          step: 'SELECT_WORKERS',
          state: state as Record<string, unknown>,
        });
        await renderAttendanceWorkerPage(tgCtx, appCtx, state, false);
        return;
      }

      if (session.workflow === 'PURCHASE') {
        state.items = [];
        await telegramService.saveSession({
          telegramUserId: tgCtx.from.id,
          chatId: tgCtx.chat.id,
          organizationId: appCtx.organizationId!,
          userId: appCtx.userId,
          workflow: 'PURCHASE',
          step: 'ENTER_ITEMS',
          state: state as Record<string, unknown>,
        });
        await tgCtx.reply(
          `🛒 *Purchase for ${proj.name}* (${state.date})\nSend items one by one as:\n\`ItemName Amount\` (e.g. \`Cement 10 bags 3800\` or \`Diesel 1500\`)\nSend a receipt photo anytime or tap Done when finished.`,
          {
            parse_mode: 'Markdown',
            reply_markup: new InlineKeyboard().text('✅ Done Adding Items', 'pur:done').text('❌ Cancel', 'nav:cancel'),
          }
        );
        return;
      }

      if (session.workflow === 'GROUP_LABOUR') {
        const cats = await prisma.workerCategory.findMany({
          where: { organizationId: appCtx.organizationId!, isActive: true },
        });
        await telegramService.saveSession({
          telegramUserId: tgCtx.from.id,
          chatId: tgCtx.chat.id,
          organizationId: appCtx.organizationId!,
          userId: appCtx.userId,
          workflow: 'GROUP_LABOUR',
          step: 'PICK_CATEGORY',
          state: state as Record<string, unknown>,
        });
        const kb = new InlineKeyboard();
        for (const c of cats) kb.text(c.name, `gl:cat:${c.id}`).row();
        kb.text('❌ Cancel', 'nav:cancel');
        await tgCtx.reply('Select Group Labour Category:', { reply_markup: kb });
        return;
      }
    }

    // Attendance inline actions
    if (data.startsWith('att:')) {
      const [, action, arg] = data.split(':');
      state.selected = state.selected ?? {};
      if (action === 'tog' && arg) {
        if (state.selected[arg]) {
          delete state.selected[arg];
        } else {
          state.selected[arg] = { type: 'FULL_DAY' };
        }
      } else if (action === 'page') {
        state.page = Number(arg);
      } else if (action === 'clear') {
        state.selected = {};
      } else if (action === 'all') {
        const workers = await workersService.listWorkers(appCtx, { status: 'ACTIVE', search: state.search });
        for (const w of workers) state.selected[w.id] = { type: 'FULL_DAY' };
      } else if (action === 'copy') {
        const prev = await attendanceService.getPreviousDayTemplate(appCtx, state.projectId!, state.date!);
        for (const e of prev.entries) {
          state.selected[e.workerId] = {
            type: e.attendanceType === 'HALF_DAY' ? 'HALF_DAY' : 'FULL_DAY',
          };
        }
      } else if (action === 'search') {
        await telegramService.saveSession({
          telegramUserId: tgCtx.from.id,
          chatId: tgCtx.chat.id,
          organizationId: appCtx.organizationId!,
          userId: appCtx.userId,
          workflow: 'ATTENDANCE',
          step: 'SEARCH_QUERY',
          state: state as Record<string, unknown>,
        });
        await tgCtx.reply('Type worker name or code to filter (or `all` to reset):', { parse_mode: 'Markdown' });
        return;
      } else if (action === 'half' && arg && state.selected[arg]) {
        state.selected[arg].type = state.selected[arg].type === 'FULL_DAY' ? 'HALF_DAY' : 'FULL_DAY';
      } else if (action === 'preview' || action === 'confirm') {
        const ids = Object.keys(state.selected);
        if (ids.length === 0) {
          await tgCtx.reply('Select at least one worker first.');
          return;
        }
        const items = ids.map((id) => ({
          workerId: id,
          attendanceType: state.selected![id].type,
        }));
        const preview = await attendanceService.previewBatch(appCtx, state.projectId!, state.date!, items);
        if (action === 'preview') {
          const token = crypto.randomBytes(6).toString('hex');
          state.confirmToken = token;
          await telegramService.saveSession({
            telegramUserId: tgCtx.from.id,
            chatId: tgCtx.chat.id,
            organizationId: appCtx.organizationId!,
            userId: appCtx.userId,
            workflow: 'ATTENDANCE',
            step: 'CONFIRM',
            state: state as Record<string, unknown>,
          });

          const kb = new InlineKeyboard();
          for (const line of preview.lines.slice(0, 8)) {
            kb.text(
              `Toggle Half/Full: ${line.workerName} (${line.attendanceType === 'HALF_DAY' ? '0.5' : '1.0'})`,
              `att:half:${line.workerId}`
            ).row();
          }
          if (!preview.hasBlockingErrors) {
            kb.text('✅ Confirm & Save', `att:commit:${token}`).row();
          }
          kb.text('⬅ Back to List', 'att:back').text('❌ Cancel', 'nav:cancel');

          const summaryLines = preview.lines.map(
            (l) =>
              `• ${l.workerName}: ${l.attendanceType} — ${fmtMoney(l.totalWageMinor, appCtx)}${l.existingSameProject ? ' ⚠️ DUPLICATE' : ''}${l.crossProjectConflict ? ' ⚠️ CROSS-PROJECT CONFLICT' : ''}`
          );
          await tgCtx.reply(
            `📋 *Attendance Summary*\nProject: *${state.projectName}* | Date: \`${state.date}\`\nHeadcount: *${preview.totalWorkers}* | Total Wages: *${fmtMoney(preview.totalWagesMinor, appCtx)}*\n\n${summaryLines.join('\n')}`,
            { parse_mode: 'Markdown', reply_markup: kb }
          );
          return;
        }
      } else if (action === 'back') {
        await telegramService.saveSession({
          telegramUserId: tgCtx.from.id,
          chatId: tgCtx.chat.id,
          organizationId: appCtx.organizationId!,
          userId: appCtx.userId,
          workflow: 'ATTENDANCE',
          step: 'SELECT_WORKERS',
          state: state as Record<string, unknown>,
        });
        await renderAttendanceWorkerPage(tgCtx, appCtx, state, false);
        return;
      } else if (action === 'commit') {
        if (!arg || arg !== state.confirmToken) {
          await tgCtx.reply('This submission was already processed or expired.');
          return;
        }
        state.confirmToken = undefined;
        await telegramService.saveSession({
          telegramUserId: tgCtx.from.id,
          chatId: tgCtx.chat.id,
          organizationId: appCtx.organizationId!,
          userId: appCtx.userId,
          workflow: 'ATTENDANCE',
          step: 'COMMITTING',
          state: state as Record<string, unknown>,
        });
        const items = Object.keys(state.selected).map((id) => ({
          workerId: id,
          attendanceType: state.selected![id].type,
        }));
        const committed = await attendanceService.commitBatch(appCtx, state.projectId!, state.date!, items);
        await showMainMenu(
          tgCtx,
          appCtx,
          `✅ Attendance saved!\nRef: \`${committed.referenceNo}\`\nWorkers: *${committed.count}* | Total Wages: *${fmtMoney(committed.totalWagesMinor, appCtx)}*\n\n`
        );
        return;
      }

      await telegramService.saveSession({
        telegramUserId: tgCtx.from.id,
        chatId: tgCtx.chat.id,
        organizationId: appCtx.organizationId!,
        userId: appCtx.userId,
        workflow: 'ATTENDANCE',
        step: 'SELECT_WORKERS',
        state: state as Record<string, unknown>,
      });
      await renderAttendanceWorkerPage(tgCtx, appCtx, state, true);
      return;
    }

    // Purchase inline actions
    if (data.startsWith('pur:')) {
      const [, act, arg] = data.split(':');
      if (act === 'done') {
        if (!state.items?.length) {
          await tgCtx.reply('Please enter at least one item before continuing.');
          return;
        }
        const token = crypto.randomBytes(6).toString('hex');
        state.confirmToken = token;
        await telegramService.saveSession({
          telegramUserId: tgCtx.from.id,
          chatId: tgCtx.chat.id,
          organizationId: appCtx.organizationId!,
          userId: appCtx.userId,
          workflow: 'PURCHASE',
          step: 'PICK_STATUS',
          state: state as Record<string, unknown>,
        });
        const kb = new InlineKeyboard()
          .text('Paid (Cash/UPI)', `pur:status:PAID`)
          .text('Unpaid (Credit)', `pur:status:UNPAID`)
          .row()
          .text('❌ Cancel', 'nav:cancel');
        await tgCtx.reply('Select Purchase Payment Status:', { reply_markup: kb });
        return;
      }
      if (act === 'status' && arg) {
        state.paymentStatus = arg === 'PAID' ? 'PAID' : 'UNPAID';
        const kb = new InlineKeyboard()
          .text('✅ Confirm & Save', `pur:commit:${state.confirmToken}`)
          .text('❌ Cancel', 'nav:cancel');
        const list = state.items!.map((i) => `• ${i.itemName}: ${i.lineTotalMajor}`).join('\n');
        await telegramService.saveSession({
          telegramUserId: tgCtx.from.id,
          chatId: tgCtx.chat.id,
          organizationId: appCtx.organizationId!,
          userId: appCtx.userId,
          workflow: 'PURCHASE',
          step: 'CONFIRM',
          state: state as Record<string, unknown>,
        });
        await tgCtx.reply(
          `🛒 *Confirm Purchase*\nProject: *${state.projectName}* | Date: \`${state.date}\`\nStatus: *${state.paymentStatus}*\n\n${list}`,
          { parse_mode: 'Markdown', reply_markup: kb }
        );
        return;
      }
      if (act === 'commit' && arg === state.confirmToken) {
        state.confirmToken = undefined;
        const exp = await purchasesService.createExpense(appCtx, {
          projectId: state.projectId!,
          purchaseDate: state.date!,
          isQuickEntry: true,
          paymentStatus: state.paymentStatus ?? 'UNPAID',
          paymentMethod: 'CASH',
          items: state.items!,
        });
        await showMainMenu(
          tgCtx,
          appCtx,
          `✅ Purchase saved! Ref: \`${exp.expenseRefNo}\` | Total: *${fmtMoney(exp.totalAmountMinor, appCtx)}*\n\n`
        );
        return;
      }
    }

    // Group labour category
    if (data.startsWith('gl:cat:')) {
      state.categoryId = data.slice(7);
      await telegramService.saveSession({
        telegramUserId: tgCtx.from.id,
        chatId: tgCtx.chat.id,
        organizationId: appCtx.organizationId!,
        userId: appCtx.userId,
        workflow: 'GROUP_LABOUR',
        step: 'ENTER_HEADCOUNT_AMOUNT',
        state: state as Record<string, unknown>,
      });
      await tgCtx.reply('Enter `<headcount> <totalAmount>` (example: `6 4800`):', { parse_mode: 'Markdown' });
      return;
    }

    // Worker selection for balance / payment
    if (data.startsWith('wselect:')) {
      const workerId = data.slice(8);
      state.activeWorkerId = workerId;
      if (session.workflow === 'WORKER_BALANCE') {
        const prof = await workersService.getWorkerProfile(appCtx, workerId);
        await telegramService.saveSession({
          telegramUserId: tgCtx.from.id,
          chatId: tgCtx.chat.id,
          organizationId: appCtx.organizationId!,
          userId: appCtx.userId,
          workflow: 'WORKER_BALANCE',
          step: 'VIEW',
          state: state as Record<string, unknown>,
        });
        const kb = new InlineKeyboard()
          .text('📄 Download Statement PDF', `wstmt:${workerId}`)
          .row()
          .text('🏠 Main Menu', 'nav:cancel');
        const projLines = prof.projectBreakdown.map(
          (p) => `• ${p.projectName}: Earned ${fmtMoney(p.earnedMinor, appCtx)} | Due ${fmtMoney(p.outstandingMinor, appCtx)}`
        );
        await tgCtx.reply(
          `👤 *${prof.worker.fullName}* (${prof.worker.workerCode})\nWorking Days: *${prof.balances.distinctWorkingDates}* | Units: *${(prof.balances.totalUnitsMilli / 1000).toFixed(2)}*\nEarned: *${fmtMoney(prof.balances.totalEarnedWagesMinor, appCtx)}*\nPaid: *${fmtMoney(prof.balances.totalWagePaymentsMinor, appCtx)}*\nOutstanding: *${fmtMoney(prof.balances.outstandingWagesMinor, appCtx)}*\nAdvances: *${fmtMoney(prof.balances.outstandingAdvanceMinor, appCtx)}*\n\n${projLines.join('\n')}`,
          { parse_mode: 'Markdown', reply_markup: kb }
        );
        return;
      }

      if (session.workflow === 'WORKER_PAYMENT') {
        const preview = await workerPaymentsService.previewPayment(appCtx, workerId);
        await telegramService.saveSession({
          telegramUserId: tgCtx.from.id,
          chatId: tgCtx.chat.id,
          organizationId: appCtx.organizationId!,
          userId: appCtx.userId,
          workflow: 'WORKER_PAYMENT',
          step: 'ENTER_AMOUNT',
          state: state as Record<string, unknown>,
        });
        await tgCtx.reply(
          `💸 *${preview.worker.fullName}* (${preview.worker.workerCode})\nEarned: ${fmtMoney(preview.totalWagesEarnedMinor, appCtx)}\nPaid: ${fmtMoney(preview.alreadyPaidMinor, appCtx)}\nOutstanding: *${fmtMoney(preview.outstandingWagesMinor, appCtx)}*\nAdvances: ${fmtMoney(preview.outstandingAdvanceMinor, appCtx)}\n\nEnter payment amount:`
        );
        return;
      }
    }

    if (data.startsWith('wstmt:')) {
      const workerId = data.slice(6);
      const { buffer, fileName } = await reportsService.generateReport(appCtx, 'worker-statement', 'pdf', {
        workerId,
      });
      const { InputFile } = await import('grammy');
      await tgCtx.replyWithDocument(new InputFile(buffer, fileName));
      return;
    }

    if (data.startsWith('wpay:')) {
      const parts = data.split(':');
      if (parts[1] === 'method') {
        state.paymentMethod = parts[2] as 'CASH' | 'UPI' | 'BANK_TRANSFER';
        const kb = new InlineKeyboard()
          .text('✅ Confirm Payment', `wpay:commit:${state.confirmToken}`)
          .text('❌ Cancel', 'nav:cancel');
        await telegramService.saveSession({
          telegramUserId: tgCtx.from.id,
          chatId: tgCtx.chat.id,
          organizationId: appCtx.organizationId!,
          userId: appCtx.userId,
          workflow: 'WORKER_PAYMENT',
          step: 'CONFIRM',
          state: state as Record<string, unknown>,
        });
        await tgCtx.reply(
          `Confirm *${state.paymentType}* of *${state.amountMajor}* via *${state.paymentMethod}* on \`${state.date}\` (FIFO Oldest Unpaid)?`,
          { parse_mode: 'Markdown', reply_markup: kb }
        );
        return;
      }
      if (parts[1] === 'commit' && parts[2] === state.confirmToken) {
        state.confirmToken = undefined;
        const payment = await workerPaymentsService.recordPayment(appCtx, {
          workerId: state.activeWorkerId!,
          paymentDate: state.date!,
          amountMajor: state.amountMajor!,
          paymentType: state.paymentType ?? 'WAGE_SETTLEMENT',
          paymentMethod: state.paymentMethod ?? 'CASH',
          allocationStrategy: state.paymentType === 'ADVANCE' ? 'ADVANCE' : 'FIFO_OLDEST',
        });
        await showMainMenu(
          tgCtx,
          appCtx,
          `✅ Payment recorded!\nRef: \`${payment.paymentRefNo}\` | Amount: *${fmtMoney(payment.amountMinor, appCtx)}*\n\n`
        );
        return;
      }
    }
  });

  // Photo receipts during purchase workflow
  bot.on('message:photo', async (tgCtx) => {
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx || !tgCtx.from || !tgCtx.chat) return;
    const session = await telegramService.getSession(tgCtx.from.id, tgCtx.chat.id);
    if (!session || session.workflow !== 'PURCHASE') return;
    const state = (session.stateJson ?? {}) as SessionState;

    const largest = tgCtx.message.photo[tgCtx.message.photo.length - 1];
    const file = await tgCtx.api.getFile(largest.file_id);
    if (!file.file_path) return;
    const url = `https://api.telegram.org/file/bot${token}/${file.file_path}`;
    const resp = await fetch(url);
    const buf = Buffer.from(await resp.arrayBuffer());
    validateUploadBuffer('image/jpeg', buf);

    const storageKey = `org/${appCtx.organizationId}/expense_receipt/${Date.now()}-tg-receipt.jpg`;
    await storageService.putObject(storageKey, buf, 'image/jpeg');
    await prisma.attachment.create({
      data: {
        organizationId: appCtx.organizationId!,
        entityType: 'EXPENSE_RECEIPT',
        entityId: state.projectId ?? 'telegram-draft',
        projectId: state.projectId ?? null,
        fileName: 'tg-receipt.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: buf.length,
        storageKey,
        sha256: sha256Hex(buf),
        uploadedById: appCtx.userId,
      },
    });
    await tgCtx.reply('📎 Receipt photo saved securely. Continue entering items or tap Done.');
  });

  // Text step handler
  bot.on('message:text', async (tgCtx) => {
    if (tgCtx.message.text.startsWith('/')) return;
    const appCtx = await requireLinkedUser(tgCtx);
    if (!appCtx || !tgCtx.from || !tgCtx.chat) return;

    const session = await telegramService.getSession(tgCtx.from.id, tgCtx.chat.id);
    if (!session) {
      await showMainMenu(tgCtx, appCtx);
      return;
    }

    const text = tgCtx.message.text.trim();
    const state = (session.stateJson ?? {}) as SessionState;

    if (session.step === 'ENTER_CUSTOM_DATE') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
        await tgCtx.reply('Invalid format. Use `YYYY-MM-DD` (e.g. `2026-12-07`):', { parse_mode: 'Markdown' });
        return;
      }
      state.date = text;
      await sendProjectPicker(tgCtx, appCtx, session.workflow, state);
      return;
    }

    if (session.workflow === 'ATTENDANCE' && session.step === 'SEARCH_QUERY') {
      state.search = text.toLowerCase() === 'all' ? undefined : text;
      state.page = 0;
      await telegramService.saveSession({
        telegramUserId: tgCtx.from.id,
        chatId: tgCtx.chat.id,
        organizationId: appCtx.organizationId!,
        userId: appCtx.userId,
        workflow: 'ATTENDANCE',
        step: 'SELECT_WORKERS',
        state: state as Record<string, unknown>,
      });
      await renderAttendanceWorkerPage(tgCtx, appCtx, state, false);
      return;
    }

    if (session.workflow === 'PURCHASE' && session.step === 'ENTER_ITEMS') {
      const match = text.match(/^(.+?)\s+(\d+(?:\.\d{1,2})?)$/);
      if (!match) {
        await tgCtx.reply('Format: `ItemName Amount` (e.g. `Sand 4200`)', { parse_mode: 'Markdown' });
        return;
      }
      state.items = state.items ?? [];
      state.items.push({ itemName: match[1].trim(), lineTotalMajor: match[2] });
      await telegramService.saveSession({
        telegramUserId: tgCtx.from.id,
        chatId: tgCtx.chat.id,
        organizationId: appCtx.organizationId!,
        userId: appCtx.userId,
        workflow: 'PURCHASE',
        step: 'ENTER_ITEMS',
        state: state as Record<string, unknown>,
      });
      await tgCtx.reply(
        `Added *${match[1].trim()}* (${match[2]}). Total items: ${state.items.length}. Send another or tap Done.`,
        {
          parse_mode: 'Markdown',
          reply_markup: new InlineKeyboard().text('✅ Done Adding Items', 'pur:done').text('❌ Cancel', 'nav:cancel'),
        }
      );
      return;
    }

    if (session.workflow === 'GROUP_LABOUR' && session.step === 'ENTER_HEADCOUNT_AMOUNT') {
      const parts = text.split(/\s+/);
      const headcount = Number(parts[0]);
      const amount = parts[1];
      if (!Number.isInteger(headcount) || headcount <= 0 || !amount) {
        await tgCtx.reply('Enter `<headcount> <totalAmount>` (e.g. `5 3500`):', { parse_mode: 'Markdown' });
        return;
      }
      const gl = await attendanceService.createGroupLabourExpense(appCtx, state.projectId!, {
        expenseDate: state.date!,
        categoryId: state.categoryId!,
        headcount,
        totalAmountMajor: amount,
      });
      await showMainMenu(
        tgCtx,
        appCtx,
        `✅ Group labour saved (${gl.headcount} workers = *${fmtMoney(gl.totalAmountMinor, appCtx)}*).\n\n`
      );
      return;
    }

    if (
      (session.workflow === 'WORKER_BALANCE' || session.workflow === 'WORKER_PAYMENT') &&
      session.step === 'SEARCH_WORKER'
    ) {
      const matches = await workersService.listWorkers(appCtx, { search: text });
      if (matches.length === 0) {
        await tgCtx.reply('No workers matched. Try another name or code:');
        return;
      }
      const kb = new InlineKeyboard();
      for (const w of matches.slice(0, 8)) {
        kb.text(`${w.fullName} (${w.workerCode}) — ${w.category.name}`, `wselect:${w.id}`).row();
      }
      kb.text('❌ Cancel', 'nav:cancel');
      await tgCtx.reply('Select Worker:', { reply_markup: kb });
      return;
    }

    if (session.workflow === 'WORKER_PAYMENT' && session.step === 'ENTER_AMOUNT') {
      if (!/^\d+(?:\.\d{1,2})?$/.test(text) || Number(text) <= 0) {
        await tgCtx.reply('Enter a valid positive payment amount:');
        return;
      }
      state.amountMajor = text;
      const today = getOrgDateString(new Date(), appCtx.timezone);
      const yesterday = addDaysToDateStr(today, -1);
      await telegramService.saveSession({
        telegramUserId: tgCtx.from.id,
        chatId: tgCtx.chat.id,
        organizationId: appCtx.organizationId!,
        userId: appCtx.userId,
        workflow: 'WORKER_PAYMENT',
        step: 'PICK_DATE',
        state: state as Record<string, unknown>,
      });
      const kb = new InlineKeyboard()
        .text(`Today (${today})`, `date:${today}`)
        .text(`Yesterday (${yesterday})`, `date:${yesterday}`)
        .row()
        .text('❌ Cancel', 'nav:cancel');
      await tgCtx.reply('Select Payment Date:', { reply_markup: kb });
      return;
    }

    if (session.workflow === 'REGISTER_WORKER') {
      state.workerDraft = state.workerDraft ?? {};
      if (session.step === 'ASK_NAME') {
        state.workerDraft.fullName = text;
        await telegramService.saveSession({
          telegramUserId: tgCtx.from.id,
          chatId: tgCtx.chat.id,
          organizationId: appCtx.organizationId!,
          userId: appCtx.userId,
          workflow: 'REGISTER_WORKER',
          step: 'ASK_WAGE',
          state: state as Record<string, unknown>,
        });
        await tgCtx.reply('Enter daily wage amount (e.g. `800`):', { parse_mode: 'Markdown' });
        return;
      }
      if (session.step === 'ASK_WAGE') {
        const cats = await prisma.workerCategory.findMany({
          where: { organizationId: appCtx.organizationId!, isActive: true },
          take: 1,
        });
        const worker = await workersService.createWorker(appCtx, {
          fullName: state.workerDraft.fullName,
          categoryId: cats[0].id,
          dailyWageMajor: text,
        });
        await showMainMenu(
          tgCtx,
          appCtx,
          `✅ Worker registered: *${worker.fullName}* (\`${worker.workerCode}\`, ${worker.category.name}).\n\n`
        );
      }
    }
  });

  return bot;
}

export function createTelegramRouter(bot: Bot | null): Router {
  const router = Router();
  router.post('/webhook', async (req, res) => {
    const secret = req.headers['x-telegram-bot-api-secret-token'];
    if (secret !== env.TELEGRAM_WEBHOOK_SECRET) {
      res.status(401).json({ error: 'Invalid Telegram webhook secret' });
      return;
    }
    if (!bot) {
      res.status(200).json({ ok: true, mode: 'disabled' });
      return;
    }
    await bot.handleUpdate(req.body);
    res.status(200).json({ ok: true });
  });
  return router;
}
