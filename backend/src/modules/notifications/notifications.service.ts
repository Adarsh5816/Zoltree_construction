import { formatMinorToMajor, getOrgDateString, getOrgTimeParts, parseDateStrToUtcMidnight, sumMinor } from '@zoltree/shared';
import { prisma } from '../../infrastructure/prisma.js';
import { workersService } from '../workers/workers.service.js';
import { dashboardsService } from '../dashboards/dashboards.service.js';
import { buildRequestContext } from '../../middleware/auth.js';

export type TelegramSender = (chatId: bigint, text: string) => Promise<void>;

export const notificationsService = {
  async runScheduledChecks(sendTelegram?: TelegramSender): Promise<{ created: number }> {
    let created = 0;
    const now = new Date();
    const orgs = await prisma.organization.findMany({
      where: { status: 'ACTIVE' },
      include: {
        members: { where: { isActive: true }, include: { user: true } },
      },
    });

    for (const org of orgs) {
      const { dateStr: todayStr, hour } = getOrgTimeParts(now, org.timezone);
      const todayDate = parseDateStrToUtcMidnight(todayStr);

      // 1. Overdue Invoice Scanner
      const overdueCandidates = await prisma.invoice.findMany({
        where: {
          organizationId: org.id,
          status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
          dueDate: { lt: todayDate },
          balanceDueMinor: { gt: 0n },
        },
      });
      for (const inv of overdueCandidates) {
        await prisma.invoice.update({ where: { id: inv.id }, data: { status: 'OVERDUE' } });
        created += await this.createAlertIfNew({
          organizationId: org.id,
          projectId: inv.projectId,
          type: 'INVOICE_OVERDUE',
          title: `Invoice Overdue: ${inv.invoiceNumber}`,
          message: `Invoice ${inv.invoiceNumber} is past due date (${inv.dueDate?.toISOString().slice(0, 10)}).`,
          dedupeKey: `overdue:${inv.id}:${todayStr}`,
        });
      }

      // 2. Daily Attendance & Purchase Pending Reminders (after org reminderHourLocal, skipping HOLIDAY / NO_WORK)
      if (hour >= org.reminderHourLocal) {
        const activeProjects = await prisma.project.findMany({
          where: { organizationId: org.id, status: 'ACTIVE' },
        });
        for (const proj of activeProjects) {
          const log = await prisma.dailySiteLog.findUnique({
            where: {
              organizationId_projectId_logDate: {
                organizationId: org.id,
                projectId: proj.id,
                logDate: todayDate,
              },
            },
          });
          if (log?.dayStatus === 'HOLIDAY' || log?.dayStatus === 'NO_WORK') continue;

          const attCount = await prisma.attendanceRecord.count({
            where: { organizationId: org.id, projectId: proj.id, attendanceDate: todayDate, status: 'APPROVED' },
          });
          if (attCount === 0) {
            created += await this.createAlertIfNew({
              organizationId: org.id,
              projectId: proj.id,
              type: 'DAILY_ATTENDANCE_PENDING',
              title: `Attendance Pending: ${proj.name}`,
              message: `No attendance marked yet for ${proj.name} on ${todayStr}.`,
              dedupeKey: `att-pending:${proj.id}:${todayStr}`,
            });
          }

          const expCount = await prisma.expense.count({
            where: { organizationId: org.id, projectId: proj.id, purchaseDate: todayDate, status: 'ACTIVE' },
          });
          if (expCount === 0) {
            created += await this.createAlertIfNew({
              organizationId: org.id,
              projectId: proj.id,
              type: 'DAILY_PURCHASE_PENDING',
              title: `Purchase Update Pending: ${proj.name}`,
              message: `No purchase update logged for ${proj.name} on ${todayStr}.`,
              dedupeKey: `pur-pending:${proj.id}:${todayStr}`,
            });
          }
        }
      }

      // 3. Budget threshold check
      const ownerMember = org.members.find((m) => m.role === 'OWNER');
      if (ownerMember) {
        const ownerCtx = await buildRequestContext({
          userId: ownerMember.userId,
          organizationId: org.id,
          channel: 'SYSTEM_JOB',
        });
        const dash = await dashboardsService.getCompanyDashboard(ownerCtx, { preset: 'TODAY' });
        for (const b of dash.charts.budgetVsActual) {
          if (b.budgetMinor > 0n) {
            const pct = Number((b.actualMinor * 100n) / b.budgetMinor);
            if (pct >= org.budgetAlertThresholdPct) {
              created += await this.createAlertIfNew({
                organizationId: org.id,
                projectId: b.projectId,
                type: 'BUDGET_THRESHOLD_EXCEEDED',
                title: `Budget Alert: ${b.projectName}`,
                message: `${b.projectName} has reached ${pct}% of estimated budget.`,
                dedupeKey: `budget:${b.projectId}:${org.budgetAlertThresholdPct}:${todayStr.slice(0, 7)}`,
              });
            }
          }
        }

        // 4. Owner Daily Telegram Summary (once per day at/after reminderHourLocal)
        if (sendTelegram && hour >= org.reminderHourLocal) {
          const tgOwner = await prisma.telegramAccount.findFirst({
            where: { organizationId: org.id, userId: ownerMember.userId, isActive: true },
          });
          if (tgOwner) {
            const dedupeKey = `owner-daily-tg:${org.id}:${todayStr}`;
            const exists = await prisma.notification.findUnique({ where: { dedupeKey } });
            if (!exists) {
              const fmt = (v: bigint) => formatMinorToMajor(v, org.currency, org.minorUnitExponent);
              const msg = `📊 *Zoltree SiteBooks Daily Summary* (${todayStr})\nPresent Today: *${dash.pointInTimeMetrics.workersPresentToday}*\nToday Expense: *${fmt(dash.periodMetrics.totalProjectExpensesMinor)}*\nPending Wages: *${fmt(dash.pointInTimeMetrics.outstandingWagesMinor)}*\nVendor Due: *${fmt(dash.pointInTimeMetrics.vendorOutstandingPaymentsMinor)}*`;
              await sendTelegram(tgOwner.telegramChatId, msg).catch(() => undefined);
              await prisma.notification.create({
                data: {
                  organizationId: org.id,
                  userId: ownerMember.userId,
                  type: 'OWNER_DAILY_SUMMARY',
                  title: 'Owner Daily Summary',
                  message: msg,
                  channel: 'TELEGRAM',
                  status: 'SENT',
                  dedupeKey,
                  sentAt: new Date(),
                },
              });
            }
          }
        }
      }

      // 5. Weekly wage settlement due check (Sunday)
      const dayOfWeek = new Date(`${todayStr}T00:00:00Z`).getUTCDay();
      if (dayOfWeek === 0) {
        const workers = await prisma.worker.findMany({
          where: { organizationId: org.id, employmentStatus: 'ACTIVE' },
          select: { id: true },
        });
        const balMap = await workersService.computeWorkerBalances(
          org.id,
          workers.map((w) => w.id)
        );
        const totalDue = sumMinor(
          Array.from(balMap.values())
            .filter((b) => b.outstandingWagesMinor > 0n)
            .map((b) => b.outstandingWagesMinor)
        );
        if (totalDue > 0n) {
          const fmt = (v: bigint) => formatMinorToMajor(v, org.currency, org.minorUnitExponent);
          created += await this.createAlertIfNew({
            organizationId: org.id,
            type: 'WEEKLY_WAGE_SETTLEMENT_DUE',
            title: 'Weekly Wage Settlement Due',
            message: `Total pending worker wages as of ${todayStr}: ${fmt(totalDue)}.`,
            dedupeKey: `weekly-wage:${org.id}:${todayStr}`,
          });
        }
      }
    }

    return { created };
  },

  async createAlertIfNew(input: {
    organizationId: string;
    projectId?: string;
    userId?: string;
    type: string;
    title: string;
    message: string;
    dedupeKey: string;
  }): Promise<number> {
    const existing = await prisma.notification.findUnique({ where: { dedupeKey: input.dedupeKey } });
    if (existing) return 0;
    await prisma.notification.create({
      data: {
        organizationId: input.organizationId,
        projectId: input.projectId ?? null,
        userId: input.userId ?? null,
        type: input.type,
        title: input.title,
        message: input.message,
        channel: 'IN_APP',
        status: 'SENT',
        dedupeKey: input.dedupeKey,
        sentAt: new Date(),
      },
    });
    return 1;
  },
};
