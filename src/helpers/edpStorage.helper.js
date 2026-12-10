import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';

const ALGO = 'aes-256-gcm';
const DEFAULT_BACKUP_DIR = process.env.EDP_BACKUP_DIR || 'D:\\edp_secure_backups';

function getAesKey() {
  const secret = process.env.EDP_ENCRYPTION_KEY || process.env.JWT_SECRET || 'edp_default_fallback_key_change_me';
  return crypto.createHash('sha256').update(String(secret)).digest();
}

export function encryptContent(plaintext = '') {
  const key = getAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encryptedContent: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
  };
}

export function decryptContent({ encryptedContent, iv, authTag }) {
  if (!encryptedContent || !iv || !authTag) return '';
  const key = getAesKey();
  const decipher = crypto.createDecipheriv(ALGO, key, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(authTag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedContent, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

const sanitizeSeg = (s) =>
  String(s || 'untitled')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .trim()
    .slice(0, 80) || 'untitled';

/**
 * Mirrors an encrypted backup snapshot to:
 *  1) Local backup folder (EDP_BACKUP_DIR / D:\edp_secure_backups)
 *  2) AWS S3 (if AWS_S3_BUCKET / S3_BUCKET is configured in .env)
 */
export async function mirrorEncryptedBackup({
  tenantId,
  category,
  folderSegments = [],
  nodeId,
  name,
  version,
  encryptedPayload,
  updatedBy,
}) {
  const bundle = JSON.stringify(
    {
      nodeId,
      tenantId: tenantId || 'default',
      category,
      folderPath: folderSegments,
      name,
      version,
      updatedBy: updatedBy || '',
      backedUpAt: new Date().toISOString(),
      algorithm: ALGO,
      ...encryptedPayload,
    },
    null,
    2
  );

  const safeTenant = sanitizeSeg(tenantId || 'default');
  const safeCat = sanitizeSeg(category);
  const safeFolders = folderSegments.map(sanitizeSeg);
  // Single latest backup file (overwrites previous version atomically)
  const fileName = `${sanitizeSeg(name)}_${nodeId.slice(0, 8)}.enc.json`;

  let localPath = '';
  try {
    const dir = path.join(DEFAULT_BACKUP_DIR, safeTenant, safeCat, ...safeFolders);
    fs.mkdirSync(dir, { recursive: true });
    localPath = path.join(dir, fileName);
    const tmpPath = `${localPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, bundle, 'utf8');
    fs.renameSync(tmpPath, localPath);
  } catch (err) {
    // Non-fatal if drive is unavailable, but surface empty path
    localPath = '';
  }

  let s3Key = '';
  const bucket =
    process.env.EDP_S3_BUCKET ||
    process.env.AWS_S3_QUESTION_BUCKET ||
    process.env.AWS_S3_BUCKET_NAME ||
    process.env.AWS_S3_Z7I_BUCKET ||
    process.env.AWS_S3_BUCKET ||
    process.env.S3_BUCKET;
  if (bucket) {
    try {
      const s3 = new S3Client({ region: (process.env.AWS_REGION || 'ap-south-1').trim() });
      s3Key = ['edp-backups', safeTenant, safeCat, ...safeFolders, fileName].join('/');
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: s3Key,
          Body: bundle,
          ContentType: 'application/json',
          ServerSideEncryption: 'AES256',
        })
      );
    } catch {
      s3Key = '';
    }
  }

  return {
    localPath,
    s3Key,
    lastBackedUpAt: new Date(),
  };
}
