import axios from 'axios';
import ScholarshipTest from '../models/scholarship.model.js';
import logger from '../helpers/logger.js';
import { mapRegistrationRecord, mapScholarshipRecord, hasScholarshipRecordChanged } from '../helpers/scholarship.helper.js';

const toDateParam = (d) => d.toISOString().slice(0, 10); // YYYY-MM-DD
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

// Result-side fields — the registrations API never sends these; they come from the bulk results API.
const RESULT_FIELDS = ['testName', 'paper1Total', 'paper2Total', 'gtotal', 'normalizedScore', 'normalizedPercentage', 'normalizedRank', 'resultCategory', 'testResultStatus', 'selection', 'selectionStatus', 'programOffered1', 'programOffered2', 'waiverPerInTf', 'studyCentre'];

// Second pass of the nightly job: pull every result from the portal's bulk results API in one call
// and store the result fields on the registrations we already hold. No date range is sent on
// purpose — the portal's from/to filter drops results whose testDate is stored as text
// (e.g. "September 2026"), which is most of them. Registration fields are never touched here.
const syncBulkResults = async ({ host, apiKey, tenantId }) => {
  let resp;
  try {
    resp = await axios.get(`${host}/api/v1/external/crm/results/bulk`, { headers: { 'X-Z7i-CRM-Key': apiKey }, timeout: 60000 });
  } catch (err) {
    logger.error(`[scholarshipSync] bulk results fetch failed: ${err?.response?.status || ''} ${err?.message || err}`);
    return { skipped: true, reason: 'fetch failed', error: err?.message };
  }

  const rows = Array.isArray(resp.data?.data) ? resp.data.data : [];
  const projection = { _id: 0, registrationNumber: 1 };
  for (const f of RESULT_FIELDS) projection[f] = 1;
  const existing = await ScholarshipTest.find({ tenantId, isdeleted: false }, projection).lean();
  const byRegNo = new Map(existing.map((e) => [e.registrationNumber, e]));

  const stats = { fetched: rows.length, updated: 0, unchanged: 0, noRegistration: 0, errors: 0 };
  const ops = [];
  for (const d of rows) {
    const mapped = mapScholarshipRecord(tenantId, d);
    const current = byRegNo.get(mapped.registrationNumber);
    if (!current) {
      stats.noRegistration++;
      continue;
    }
    if (RESULT_FIELDS.every((f) => String(current[f] ?? '') === String(mapped[f] ?? ''))) {
      stats.unchanged++;
      continue;
    }
    const set = { lastSyncAt: Date.now(), lastSyncStatus: 'SUCCESS', lastSyncMessage: 'Result synced via nightly bulk job' };
    for (const f of RESULT_FIELDS) set[f] = mapped[f];
    ops.push({ updateOne: { filter: { tenantId, registrationNumber: mapped.registrationNumber, isdeleted: false }, update: { $set: set } } });
  }

  if (ops.length) {
    try {
      await ScholarshipTest.bulkWrite(ops, { ordered: false });
      stats.updated = ops.length;
    } catch (err) {
      stats.errors = ops.length;
      logger.error(`[scholarshipSync] bulk results write failed: ${err?.message || err}`);
    }
  }

  logger.info(`[scholarshipSync] results: fetched=${stats.fetched} updated=${stats.updated} unchanged=${stats.unchanged} noRegistration=${stats.noRegistration} errors=${stats.errors}`);
  return stats;
};

// Diffs the external portal's exam-registration list (filtered by registration createdAt) against what's already cached locally and
// upserts only the rows that are new or actually changed — matches the operator's nightly
// expectation of "500 known, 520 came in tonight, update anything different, leave the rest".
export const syncScholarshipResultsBulk = async () => {
  const host = process.env.EXTERNAL_PORTAL_HOST;
  const apiKey = process.env.EXTERNAL_PORTAL_API_KEY;
  const tenantId = process.env.EXTERNAL_PORTAL_TENANT_ID;

  if (!host || !apiKey || !tenantId) {
    logger.error('[scholarshipSync] missing EXTERNAL_PORTAL_HOST / EXTERNAL_PORTAL_API_KEY / EXTERNAL_PORTAL_TENANT_ID');
    return { skipped: true, reason: 'config missing' };
  }

  const endDate = new Date();
  const startDate = new Date(endDate.getTime() - YEAR_MS);
  const url = `${host}/api/exam-registrations/by-date-range?from=${toDateParam(startDate)}&to=${toDateParam(endDate)}`;

  let resp;
  try {
    resp = await axios.get(url, { headers: { 'X-Z7i-CRM-Key': apiKey }, timeout: 60000 });
  } catch (err) {
    logger.error(`[scholarshipSync] bulk fetch failed: ${err?.response?.status || ''} ${err?.message || err}`);
    return { skipped: true, reason: 'fetch failed', error: err?.message };
  }

  const rows = Array.isArray(resp.data?.data) ? resp.data.data : [];
  const stats = { fetched: rows.length, inserted: 0, updated: 0, unchanged: 0, skipped: 0, errors: 0 };

  for (const d of rows) {
    try {
      const mapped = mapRegistrationRecord(tenantId, d);
      if (!mapped.registrationNumber) {
        stats.skipped++;
        continue;
      }
      const existing = await ScholarshipTest.findOne({ tenantId, registrationNumber: mapped.registrationNumber, isdeleted: false }).lean();
      if (existing && !hasScholarshipRecordChanged(existing, mapped)) {
        stats.unchanged++;
        continue;
      }
      await ScholarshipTest.updateOne(
        { tenantId, registrationNumber: mapped.registrationNumber, isdeleted: false },
        {
          $set: { ...mapped, lastSyncAt: Date.now(), lastSyncStatus: 'SUCCESS', lastSyncMessage: 'Synced via nightly bulk job', raw: { data: d } },
          $setOnInsert: { status: 'Active', isdeleted: false }
        },
        { upsert: true }
      );
      if (existing) stats.updated++;
      else stats.inserted++;
    } catch (err) {
      stats.errors++;
      logger.error(`[scholarshipSync] row failed for registrationNumber=${d?.registrationNumber}: ${err?.message || err}`);
    }
  }

  logger.info(`[scholarshipSync] done: fetched=${stats.fetched} inserted=${stats.inserted} updated=${stats.updated} unchanged=${stats.unchanged} skipped=${stats.skipped} errors=${stats.errors}`);
  const resultStats = await syncBulkResults({ host, apiKey, tenantId });
  return { skipped: false, stats, resultStats };
};
