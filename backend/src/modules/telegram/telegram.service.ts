import { Prisma } from '@prisma/client';
import { prisma } from '../../infrastructure/prisma.js';
import { sha256Hex } from '../../infrastructure/crypto.js';
import { recordAuditLog } from '../../infrastructure/audit.js';
import { buildRequestContext, RequestContext } from '../../middleware/auth.js';

export const SESSION_TTL_MS = 30 * 60 * 1000;

export const telegramService = {
  /**
   * Idempotently claims a Telegram update_id. Returns true if newly claimed, false if duplicate retry.
   */
  async claimUpdateId(updateId: number | bigint, chatId?: number | bigint): Promise<boolean> {
    try {
      await prisma.processedTelegramUpdate.create({
        data: {
          updateId: BigInt(updateId),
          chatId: chatId !== undefined ? BigInt(chatId) : null,
        },
      });
      return true;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return false;
      }
      throw err;
    }
  },

  async linkAccountWithCode(params: {
    code: string;
    telegramUserId: number | bigint;
    telegramChatId: number | bigint;
    telegramUsername?: string;
    firstName?: string;
  }): Promise<{ ok: boolean; message: string; organizationName?: string; userName?: string }> {
    const cleanCode = params.code.trim().toUpperCase();
    const codeHash = sha256Hex(cleanCode);

    return prisma.$transaction(async (tx) => {
      const pairing = await tx.telegramPairingCode.findUnique({
        where: { codeHash },
        include: {
          organization: true,
          user: true,
        },
      });

      if (!pairing) {
        return { ok: false, message: 'Invalid pairing code. Generate a new code from SiteBooks Settings.' };
      }
      if (pairing.usedAt) {
        return { ok: false, message: 'This pairing code has already been used.' };
      }
      if (pairing.expiresAt < new Date()) {
        return { ok: false, message: 'This pairing code has expired. Please generate a new one.' };
      }

      await tx.telegramPairingCode.update({
        where: { id: pairing.id },
        data: { usedAt: new Date() },
      });

      // Deactivate any previous active org link for this Telegram user so active context is unambiguous
      await tx.telegramAccount.updateMany({
        where: { telegramUserId: BigInt(params.telegramUserId), isActive: true },
        data: { isActive: false, unlinkedAt: new Date() },
      });

      await tx.telegramAccount.upsert({
        where: {
          telegramUserId_organizationId: {
            telegramUserId: BigInt(params.telegramUserId),
            organizationId: pairing.organizationId,
          },
        },
        update: {
          userId: pairing.userId,
          telegramChatId: BigInt(params.telegramChatId),
          telegramUsername: params.telegramUsername ?? null,
          firstName: params.firstName ?? null,
          isActive: true,
          linkedAt: new Date(),
          unlinkedAt: null,
        },
        create: {
          organizationId: pairing.organizationId,
          userId: pairing.userId,
          telegramUserId: BigInt(params.telegramUserId),
          telegramChatId: BigInt(params.telegramChatId),
          telegramUsername: params.telegramUsername ?? null,
          firstName: params.firstName ?? null,
          isActive: true,
        },
      });

      await recordAuditLog(
        {
          organizationId: pairing.organizationId,
          actorUserId: pairing.userId,
          channel: 'TELEGRAM',
          action: 'TELEGRAM_ACCOUNT_LINKED',
          entityType: 'TelegramAccount',
          entityId: String(params.telegramUserId),
          metadata: { telegramUsername: params.telegramUsername ?? null },
        },
        tx
      );

      return {
        ok: true,
        message: `Linked successfully to ${pairing.organization.name} as ${pairing.user.fullName}.`,
        organizationName: pairing.organization.name,
        userName: pairing.user.fullName,
      };
    });
  },

  async resolveContext(telegramUserId: number | bigint): Promise<RequestContext | null> {
    const link = await prisma.telegramAccount.findFirst({
      where: { telegramUserId: BigInt(telegramUserId), isActive: true },
      orderBy: { linkedAt: 'desc' },
    });
    if (!link) return null;

    try {
      return await buildRequestContext({
        userId: link.userId,
        organizationId: link.organizationId,
        channel: 'TELEGRAM',
      });
    } catch {
      return null;
    }
  },

  async getSession(telegramUserId: number | bigint, chatId: number | bigint) {
    const session = await prisma.telegramSession.findUnique({
      where: {
        telegramUserId_chatId: {
          telegramUserId: BigInt(telegramUserId),
          chatId: BigInt(chatId),
        },
      },
    });
    if (!session) return null;
    if (session.expiresAt < new Date()) {
      await prisma.telegramSession.delete({ where: { id: session.id } }).catch(() => undefined);
      return null;
    }
    return session;
  },

  async saveSession(params: {
    telegramUserId: number | bigint;
    chatId: number | bigint;
    organizationId: string;
    userId: string;
    workflow: string;
    step: string;
    state: Record<string, unknown>;
  }) {
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    return prisma.telegramSession.upsert({
      where: {
        telegramUserId_chatId: {
          telegramUserId: BigInt(params.telegramUserId),
          chatId: BigInt(params.chatId),
        },
      },
      update: {
        organizationId: params.organizationId,
        userId: params.userId,
        workflow: params.workflow,
        step: params.step,
        stateJson: params.state as Prisma.InputJsonValue,
        expiresAt,
      },
      create: {
        telegramUserId: BigInt(params.telegramUserId),
        chatId: BigInt(params.chatId),
        organizationId: params.organizationId,
        userId: params.userId,
        workflow: params.workflow,
        step: params.step,
        stateJson: params.state as Prisma.InputJsonValue,
        expiresAt,
      },
    });
  },

  async clearSession(telegramUserId: number | bigint, chatId: number | bigint) {
    await prisma.telegramSession
      .delete({
        where: {
          telegramUserId_chatId: {
            telegramUserId: BigInt(telegramUserId),
            chatId: BigInt(chatId),
          },
        },
      })
      .catch(() => undefined);
  },
};
