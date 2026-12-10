#!/usr/bin/env node
/**
 * Offline EDP Disaster Recovery Tool
 * Decrypts any .enc.json backup file from D:\edp_secure_backups (or S3) into an .html file
 * even when the website and MongoDB are completely down.
 *
 * Usage:
 *   node src/scripts/edp_recover.js <path_to_file.enc.json> [output.html]
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const inFile = process.argv[2];
if (!inFile) {
  console.error('Usage: node src/scripts/edp_recover.js <backup.enc.json> [output.html]');
  process.exit(1);
}

const bundle = JSON.parse(fs.readFileSync(inFile, 'utf8'));
const secret = process.env.EDP_ENCRYPTION_KEY || process.env.JWT_SECRET || 'edp_default_fallback_key_change_me';
const key = crypto.createHash('sha256').update(String(secret)).digest();

const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(bundle.iv, 'base64'));
decipher.setAuthTag(Buffer.from(bundle.authTag, 'base64'));
const html = Buffer.concat([
  decipher.update(Buffer.from(bundle.encryptedContent, 'base64')),
  decipher.final(),
]).toString('utf8');

const outFile = process.argv[3] || inFile.replace(/\.enc\.json$/i, '.recovered.html');
const wrapped = `<!doctype html><html><head><meta charset="utf-8"><title>${bundle.name} (v${bundle.version})</title></head><body>${html}</body></html>`;
fs.writeFileSync(outFile, wrapped, 'utf8');
console.log('Recovered successfully to:', outFile);
