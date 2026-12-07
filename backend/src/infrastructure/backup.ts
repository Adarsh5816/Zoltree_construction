import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { prisma } from './prisma.js';
import { sha256Hex } from './crypto.js';
import { storageService } from './s3.js';
import { env } from '../config/env.js';

const execFileAsync = promisify(execFile);

import { existsSync } from 'node:fs';

export async function runEncryptedDatabaseBackup(): Promise<{
  fileName: string;
  storageKey: string;
  sizeBytes: number;
  sha256: string;
}> {
  const scriptCandidates = [
    path.resolve(process.cwd(), 'scripts/backup-db.sh'),
    path.resolve(process.cwd(), '../scripts/backup-db.sh'),
  ];
  const backupScript = scriptCandidates.find((p) => existsSync(p)) ?? scriptCandidates[0];
  const rawUrl = new URL(process.env.DIRECT_URL || env.DATABASE_URL);
  rawUrl.searchParams.delete('schema');
  rawUrl.searchParams.delete('pgbouncer');
  rawUrl.searchParams.delete('connection_limit');

  await execFileAsync('bash', [backupScript], {
    env: {
      ...process.env,
      DATABASE_URL: rawUrl.toString(),
      BACKUP_ENCRYPTION_KEY: env.BACKUP_ENCRYPTION_KEY,
      BACKUP_DIR: env.BACKUP_DIR,
      BACKUP_RETENTION_DAYS: String(env.BACKUP_RETENTION_DAYS),
    },
  });

  const files = (await fs.readdir(env.BACKUP_DIR))
    .filter((f) => f.endsWith('.dump.enc'))
    .sort()
    .reverse();
  if (files.length === 0) {
    throw new Error('Backup script did not produce an encrypted dump file');
  }

  const latestFile = files[0];
  const fullPath = path.join(env.BACKUP_DIR, latestFile);
  const bytes = await fs.readFile(fullPath);
  const hash = sha256Hex(bytes);
  const datePrefix = new Date().toISOString().slice(0, 10);
  const storageKey = `backups/${datePrefix}/${latestFile}`;

  await storageService.putObject(storageKey, bytes, 'application/octet-stream');

  await prisma.backupRecord.create({
    data: {
      fileName: latestFile,
      storageKey,
      sizeBytes: BigInt(bytes.length),
      sha256: hash,
      status: 'VERIFIED',
      notes: 'Encrypted pg_dump uploaded to private storage',
    },
  });

  return {
    fileName: latestFile,
    storageKey,
    sizeBytes: bytes.length,
    sha256: hash,
  };
}
