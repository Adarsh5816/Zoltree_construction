import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import {
  decryptSensitive,
  encryptSensitive,
  hashPassword,
  maskSensitiveTail,
  sha256Hex,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
} from '../infrastructure/crypto.js';
import { validateUploadBuffer } from '../infrastructure/s3.js';

describe('Security & Crypto primitives', () => {
  it('encrypts and decrypts bank/UPI fields with random IV per encryption', () => {
    const secret = '123456789012';
    const enc1 = encryptSensitive(secret);
    const enc2 = encryptSensitive(secret);
    expect(enc1).toBeTruthy();
    expect(enc1).not.toBe(enc2);
    expect(decryptSensitive(enc1)).toBe(secret);
    expect(maskSensitiveTail(secret, 4)).toBe('********9012');
  });

  it('hashes and verifies passwords with bcrypt', async () => {
    const hash = await hashPassword('StrongPass@123');
    expect(hash).not.toBe('StrongPass@123');
    expect(await verifyPassword('StrongPass@123', hash)).toBe(true);
    expect(await verifyPassword('WrongPass', hash)).toBe(false);
  });

  it('signs and verifies JWT access tokens', () => {
    const token = signAccessToken({
      sub: 'user-1',
      orgId: 'org-1',
      isPlatformAdmin: false,
      sessionId: 'sess-1',
    });
    const decoded = verifyAccessToken(token);
    expect(decoded.sub).toBe('user-1');
    expect(decoded.orgId).toBe('org-1');
  });

  it('validates upload magic bytes and rejects mismatched MIME spoofing', () => {
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(() => validateUploadBuffer('image/png', pngMagic)).not.toThrow();
    expect(() => validateUploadBuffer('application/pdf', pngMagic)).toThrow(/signature/i);
    expect(() => validateUploadBuffer('text/html', Buffer.from('<script>'))).toThrow(/unsupported/i);
  });

  it('produces deterministic SHA-256 checksums for pairing codes and backups', () => {
    expect(sha256Hex('ABCD1234')).toBe(sha256Hex('ABCD1234'));
    expect(sha256Hex('ABCD1234')).not.toBe(sha256Hex('ABCD1235'));
  });
});

describe('ExcelJS workbook generation', () => {
  it('creates valid XLSX buffer readable back by ExcelJS', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Test Report');
    ws.addRow(['Worker', 'Wage']);
    ws.addRow(['Ramesh', '₹950.00']);
    const arrayBuf = await wb.xlsx.writeBuffer();
    const readWb = new ExcelJS.Workbook();
    await readWb.xlsx.load(arrayBuf);
    const readSheet = readWb.getWorksheet('Test Report');
    expect(readSheet?.getRow(2).getCell(1).value).toBe('Ramesh');
  });
});
