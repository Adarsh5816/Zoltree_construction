import fs from 'node:fs/promises';
import path from 'node:path';
import { S3Client, PutObjectCommand, GetObjectCommand, HeadBucketCommand, CreateBucketCommand } from '@aws-sdk/client-s3';
import { env } from '../config/env.js';

const ALLOWED_MIME_SIGNATURES: Record<string, (buf: Buffer) => boolean> = {
  'image/jpeg': (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) =>
    b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'image/webp': (b) =>
    b.length >= 12 &&
    b.subarray(0, 4).toString('ascii') === 'RIFF' &&
    b.subarray(8, 12).toString('ascii') === 'WEBP',
  'application/pdf': (b) => b.length >= 4 && b.subarray(0, 4).toString('ascii') === '%PDF',
};

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export function validateUploadBuffer(mimeType: string, buffer: Buffer): void {
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error(`File size must be between 1 byte and ${MAX_UPLOAD_BYTES} bytes`);
  }
  const checker = ALLOWED_MIME_SIGNATURES[mimeType];
  if (!checker) {
    throw new Error(`Unsupported file type: ${mimeType}`);
  }
  if (!checker(buffer)) {
    throw new Error(`File signature does not match declared MIME type (${mimeType})`);
  }
}

export class PrivateStorageService {
  private s3: S3Client | null = null;
  private bucketReady = false;

  constructor() {
    if (env.S3_ENDPOINT && env.S3_ACCESS_KEY && env.S3_SECRET_KEY) {
      this.s3 = new S3Client({
        endpoint: env.S3_ENDPOINT,
        region: env.S3_REGION,
        forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
        credentials: {
          accessKeyId: env.S3_ACCESS_KEY,
          secretAccessKey: env.S3_SECRET_KEY,
        },
      });
    }
  }

  private async ensureBucket(): Promise<void> {
    if (!this.s3 || this.bucketReady) return;
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET }));
      this.bucketReady = true;
    } catch {
      try {
        await this.s3.send(new CreateBucketCommand({ Bucket: env.S3_BUCKET }));
        this.bucketReady = true;
      } catch {
        // Ignore if bucket already created concurrently
      }
    }
  }

  async putObject(storageKey: string, buffer: Buffer, mimeType: string): Promise<void> {
    if (this.s3) {
      try {
        await this.ensureBucket();
        await this.s3.send(
          new PutObjectCommand({
            Bucket: env.S3_BUCKET,
            Key: storageKey,
            Body: buffer,
            ContentType: mimeType,
          })
        );
        return;
      } catch (err) {
        if (env.NODE_ENV === 'production') throw err;
      }
    }
    const target = path.resolve(env.LOCAL_STORAGE_DIR, storageKey);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, buffer);
  }

  async getObject(storageKey: string): Promise<Buffer> {
    if (this.s3) {
      try {
        const res = await this.s3.send(
          new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: storageKey })
        );
        const bytes = await res.Body?.transformToByteArray();
        if (bytes) return Buffer.from(bytes);
      } catch (err) {
        if (env.NODE_ENV === 'production') throw err;
      }
    }
    const target = path.resolve(env.LOCAL_STORAGE_DIR, storageKey);
    return fs.readFile(target);
  }
}

export const storageService = new PrivateStorageService();
