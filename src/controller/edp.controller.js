import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import mammoth from 'mammoth';
import constants from '../helpers/constants.js';
import EdpNode from '../models/edpNode.model.js';
import { encryptContent, decryptContent, mirrorEncryptedBackup } from '../helpers/edpStorage.helper.js';
import { preprocessDocxOmml, hydrateEdpMathMarkers, convertWmfEmfImagesToPng } from '../helpers/ommlToLatex.helper.js';

const execFileAsync = promisify(execFile);

const safeTrim = (v) => (v == null ? '' : String(v)).trim();
const pickTid = (req) => safeTrim(req.body?.entiId || req.body?.tenantId || req.query?.tenantId || req.user?.tenantId || req.user?.entiId);
const pickUid = (req) => safeTrim(req.body?.userId || req.user?.userId);
const pickUname = (req) => safeTrim(req.user?.userName || req.user?.name || req.user?.email || pickUid(req));
const newId = () => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex'));

const VALID_CATEGORIES = new Set(['question_paper', 'assignment', 'books', 'front_page']);

async function buildBreadcrumbs(tenantId, category, parentId) {
  const crumbs = [];
  let curId = parentId || null;
  const guard = new Set();
  while (curId && !guard.has(curId)) {
    guard.add(curId);
    const node = await EdpNode.findOne(
      { nodeId: curId, tenantId, category, isdeleted: false },
      { nodeId: 1, name: 1, parentId: 1 }
    ).lean();
    if (!node) break;
    crumbs.unshift({ nodeId: node.nodeId, name: node.name });
    curId = node.parentId || null;
  }
  return crumbs;
}

export const listFolders = async (req, res) => {
  try {
    const tenantId = pickTid(req);
    const category = safeTrim(req.body?.category);
    if (!VALID_CATEGORIES.has(category)) {
      return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'Invalid EDP category.' });
    }

    const rawFolders = await EdpNode.find(
      { tenantId, category, type: 'folder', isdeleted: false },
      { nodeId: 1, name: 1, parentId: 1 }
    ).lean();

    const byId = new Map(rawFolders.map((f) => [f.nodeId, f]));
    const buildPath = (f) => {
      const parts = [];
      let cur = f;
      const seen = new Set();
      while (cur && !seen.has(cur.nodeId)) {
        seen.add(cur.nodeId);
        parts.unshift(cur.name);
        cur = cur.parentId ? byId.get(cur.parentId) : null;
      }
      return parts.join(' / ');
    };

    const folders = rawFolders
      .map((f) => ({ nodeId: f.nodeId, name: f.name, parentId: f.parentId || null, path: buildPath(f) }))
      .sort((a, b) => a.path.localeCompare(b.path));

    return res.status(constants.HTTPS_SUCCESS).json({ status: true, data: { folders } });
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to list folders.' });
  }
};

export const listNodes = async (req, res) => {
  try {
    const tenantId = pickTid(req);
    const category = safeTrim(req.body?.category);
    const parentId = req.body?.parentId ? safeTrim(req.body.parentId) : null;
    const search = safeTrim(req.body?.search);

    if (!VALID_CATEGORIES.has(category)) {
      return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'Invalid EDP category.' });
    }

    const filter = { tenantId, category, isdeleted: false };
    if (search) {
      filter.name = { $regex: search, $options: 'i' };
    } else {
      filter.parentId = parentId;
    }

    const nodes = await EdpNode.find(filter, {
      encryptedContent: 0,
      iv: 0,
      authTag: 0,
      versions: 0,
      auditLogs: 0,
    })
      .sort({ type: -1, name: 1 }) // folders first ('folder' > 'document' alphabetically? wait: 'f' > 'd', yes!)
      .lean();

    const breadcrumbs = parentId ? await buildBreadcrumbs(tenantId, category, parentId) : [];

    return res.status(constants.HTTPS_SUCCESS).json({
      status: true,
      data: { nodes, breadcrumbs },
    });
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to list EDP items.' });
  }
};

export const createFolder = async (req, res) => {
  try {
    const tenantId = pickTid(req);
    const category = safeTrim(req.body?.category);
    const parentId = req.body?.parentId ? safeTrim(req.body.parentId) : null;
    const name = safeTrim(req.body?.name);

    if (!VALID_CATEGORIES.has(category) || !name) {
      return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'Category and folder name are required.' });
    }

    const dup = await EdpNode.findOne({ tenantId, category, parentId, type: 'folder', name, isdeleted: false }).lean();
    if (dup) {
      return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'A folder with this name already exists here.' });
    }

    const uid = pickUid(req);
    const doc = await EdpNode.create({
      nodeId: newId(),
      tenantId,
      category,
      type: 'folder',
      name,
      parentId,
      createdBy: uid,
      updatedBy: uid,
      auditLogs: [{ action: 'create_folder', userId: uid, userName: pickUname(req), detail: `Created folder "${name}"` }],
    });

    return res.status(constants.HTTPS_SUCCESS).json({ status: true, message: 'Folder created.', data: doc });
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to create folder.' });
  }
};

export const createDocument = async (req, res) => {
  try {
    const tenantId = pickTid(req);
    const category = safeTrim(req.body?.category);
    const parentId = req.body?.parentId ? safeTrim(req.body.parentId) : null;
    const name = safeTrim(req.body?.name);
    const frontPageId = safeTrim(req.body?.frontPageId);
    const headerText = String(req.body?.headerText ?? '');
    const footerText = String(req.body?.footerText ?? '');
    const contentHtml = String(req.body?.contentHtml || '');

    if (!VALID_CATEGORIES.has(category) || !name) {
      return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'Category and document name are required.' });
    }

    const nodeId = newId();
    const uid = pickUid(req);
    const uname = pickUname(req);
    const enc = encryptContent(contentHtml);
    const crumbs = parentId ? await buildBreadcrumbs(tenantId, category, parentId) : [];

    const backupStatus = await mirrorEncryptedBackup({
      tenantId,
      category,
      folderSegments: crumbs.map((c) => c.name),
      nodeId,
      name,
      version: 1,
      encryptedPayload: enc,
      updatedBy: uid,
    });

    const doc = await EdpNode.create({
      nodeId,
      tenantId,
      category,
      type: 'document',
      name,
      parentId,
      frontPageId,
      headerText,
      footerText,
      ...enc,
      version: 1,
      versions: [],
      auditLogs: [{ action: 'create', userId: uid, userName: uname, detail: `Created "${name}"` }],
      backupStatus,
      createdBy: uid,
      updatedBy: uid,
    });

    return res.status(constants.HTTPS_SUCCESS).json({
      status: true,
      message: 'Document saved & encrypted.',
      data: {
        nodeId: doc.nodeId,
        name: doc.name,
        version: doc.version,
        backupStatus: doc.backupStatus,
      },
    });
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to create document.' });
  }
};

export const getDocument = async (req, res) => {
  try {
    const tenantId = pickTid(req);
    const nodeId = safeTrim(req.body?.nodeId);
    const doc = await EdpNode.findOne({ nodeId, tenantId, type: 'document', isdeleted: false }).lean();
    if (!doc) {
      return res.status(404).json({ status: false, message: 'Document not found.' });
    }

    const contentHtml = decryptContent({
      encryptedContent: doc.encryptedContent,
      iv: doc.iv,
      authTag: doc.authTag,
    });

    const uid = pickUid(req);
    // Atomic audit append — never races with updateDocument
    await EdpNode.updateOne(
      { nodeId, tenantId },
      {
        $push: {
          auditLogs: {
            $each: [{ action: 'view', userId: uid, userName: pickUname(req), detail: `Opened v${doc.version}` }],
            $slice: -200,
          },
        },
      }
    );

    const breadcrumbs = doc.parentId ? await buildBreadcrumbs(tenantId, doc.category, doc.parentId) : [];

    let frontPageHtml = '';
    let frontPageName = '';
    if (doc.frontPageId) {
      const fp = await EdpNode.findOne({ nodeId: doc.frontPageId, tenantId, category: 'front_page', isdeleted: false }).lean();
      if (fp) {
        frontPageName = fp.name;
        frontPageHtml = decryptContent({ encryptedContent: fp.encryptedContent, iv: fp.iv, authTag: fp.authTag });
      }
    }

    return res.status(constants.HTTPS_SUCCESS).json({
      status: true,
      data: {
        nodeId: doc.nodeId,
        category: doc.category,
        name: doc.name,
        parentId: doc.parentId,
        frontPageId: doc.frontPageId || '',
        frontPageName,
        frontPageHtml,
        headerText: doc.headerText || '',
        footerText: doc.footerText || '',
        version: doc.version,
        contentHtml,
        breadcrumbs,
        backupStatus: doc.backupStatus,
        versions: (doc.versions || []).map((v) => ({
          version: v.version,
          savedBy: v.savedBy,
          savedAt: v.savedAt,
          note: v.note,
        })),
        auditLogs: (doc.auditLogs || []).slice(-50).reverse(),
        updatedAt: doc.updatedAt,
      },
    });
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to open document.' });
  }
};

export const updateDocument = async (req, res) => {
  try {
    const tenantId = pickTid(req);
    const nodeId = safeTrim(req.body?.nodeId);
    const name = safeTrim(req.body?.name);
    const note = safeTrim(req.body?.note) || 'Updated document';
    const contentHtml = String(req.body?.contentHtml ?? '');
    const hasFrontPageId = Object.prototype.hasOwnProperty.call(req.body || {}, 'frontPageId');
    const frontPageId = hasFrontPageId ? safeTrim(req.body?.frontPageId) : undefined;
    const hasHeader = Object.prototype.hasOwnProperty.call(req.body || {}, 'headerText');
    const headerText = hasHeader ? String(req.body?.headerText ?? '') : undefined;
    const hasFooter = Object.prototype.hasOwnProperty.call(req.body || {}, 'footerText');
    const footerText = hasFooter ? String(req.body?.footerText ?? '') : undefined;
    const expectedVersion = req.body?.expectedVersion !== undefined ? Number(req.body.expectedVersion) : null;

    const existing = await EdpNode.findOne(
      { nodeId, tenantId, type: 'document', isdeleted: false },
      { version: 1, parentId: 1, category: 1, name: 1, updatedBy: 1 }
    ).lean();
    if (!existing) {
      return res.status(404).json({ status: false, message: 'Document not found.' });
    }

    if (expectedVersion !== null && Number.isFinite(expectedVersion) && existing.version !== expectedVersion) {
      return res.status(409).json({
        status: false,
        code: 'VERSION_CONFLICT',
        message: `Another user already saved version v${existing.version}. Please reload or save as a copy to avoid overwriting their changes.`,
        currentVersion: existing.version,
        updatedBy: existing.updatedBy || '',
      });
    }

    const uid = pickUid(req);
    const uname = pickUname(req);
    const nextVersion = (existing.version || 1) + 1;
    const enc = encryptContent(contentHtml);
    const finalName = name || existing.name;

    const crumbs = existing.parentId ? await buildBreadcrumbs(tenantId, existing.category, existing.parentId) : [];
    const backupStatus = await mirrorEncryptedBackup({
      tenantId,
      category: existing.category,
      folderSegments: crumbs.map((c) => c.name),
      nodeId,
      name: finalName,
      version: nextVersion,
      encryptedPayload: enc,
      updatedBy: uid,
    });

    const setFields = {
      name: finalName,
      encryptedContent: enc.encryptedContent,
      iv: enc.iv,
      authTag: enc.authTag,
      version: nextVersion,
      updatedBy: uid,
      backupStatus,
    };
    if (frontPageId !== undefined) setFields.frontPageId = frontPageId;
    if (headerText !== undefined) setFields.headerText = headerText;
    if (footerText !== undefined) setFields.footerText = footerText;

    // Atomic conditional update prevents race-condition overwrites between concurrent editors
    const updateFilter = { nodeId, tenantId, type: 'document', isdeleted: false };
    if (expectedVersion !== null && Number.isFinite(expectedVersion)) {
      updateFilter.version = expectedVersion;
    }

    const updated = await EdpNode.findOneAndUpdate(
      updateFilter,
      {
        $set: { ...setFields, versions: [] },
        $push: {
          auditLogs: {
            $each: [{ action: 'edit', userId: uid, userName: uname, detail: `Updated: ${note}` }],
            $slice: -200,
          },
        },
      },
      { new: true }
    ).lean();

    if (!updated) {
      return res.status(409).json({
        status: false,
        code: 'VERSION_CONFLICT',
        message: 'Document was modified by another user at the same moment. Please reload or save as a copy.',
      });
    }

    return res.status(constants.HTTPS_SUCCESS).json({
      status: true,
      message: `Saved v${nextVersion} & backed up.`,
      data: {
        nodeId: updated.nodeId,
        name: updated.name,
        version: updated.version,
        backupStatus: updated.backupStatus,
      },
    });
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to update document.' });
  }
};

export const restoreVersion = async (req, res) => {
  try {
    const tenantId = pickTid(req);
    const nodeId = safeTrim(req.body?.nodeId);
    const targetVersion = Number(req.body?.version);

    const doc = await EdpNode.findOne({ nodeId, tenantId, type: 'document', isdeleted: false });
    if (!doc) return res.status(404).json({ status: false, message: 'Document not found.' });

    const ver = (doc.versions || []).find((v) => v.version === targetVersion);
    if (!ver) return res.status(404).json({ status: false, message: 'Version not found.' });

    const uid = pickUid(req);
    const nextVersion = (doc.version || 1) + 1;
    doc.encryptedContent = ver.encryptedContent;
    doc.iv = ver.iv;
    doc.authTag = ver.authTag;
    doc.version = nextVersion;
    doc.updatedBy = uid;
    doc.versions.push({
      version: nextVersion,
      encryptedContent: ver.encryptedContent,
      iv: ver.iv,
      authTag: ver.authTag,
      savedBy: uid,
      note: `Restored from v${targetVersion}`,
    });
    doc.auditLogs.push({
      action: 'restore',
      userId: uid,
      userName: pickUname(req),
      detail: `Restored v${targetVersion} as v${nextVersion}`,
    });
    await doc.save();

    const contentHtml = decryptContent({ encryptedContent: doc.encryptedContent, iv: doc.iv, authTag: doc.authTag });
    return res.status(constants.HTTPS_SUCCESS).json({
      status: true,
      message: `Restored v${targetVersion} as v${nextVersion}.`,
      data: { version: doc.version, contentHtml },
    });
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to restore version.' });
  }
};

export const renameNode = async (req, res) => {
  try {
    const tenantId = pickTid(req);
    const nodeId = safeTrim(req.body?.nodeId);
    const name = safeTrim(req.body?.name);
    if (!nodeId || !name) return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'nodeId and name are required.' });

    const doc = await EdpNode.findOne({ nodeId, tenantId, isdeleted: false });
    if (!doc) return res.status(404).json({ status: false, message: 'Item not found.' });

    const oldName = doc.name;
    doc.name = name;
    doc.updatedBy = pickUid(req);
    doc.auditLogs.push({ action: 'rename', userId: pickUid(req), userName: pickUname(req), detail: `"${oldName}" → "${name}"` });
    await doc.save();

    return res.status(constants.HTTPS_SUCCESS).json({ status: true, message: 'Renamed successfully.' });
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to rename.' });
  }
};

export const moveNode = async (req, res) => {
  try {
    const tenantId = pickTid(req);
    const nodeId = safeTrim(req.body?.nodeId);
    const targetParentId = req.body?.targetParentId ? safeTrim(req.body.targetParentId) : null;
    if (nodeId === targetParentId) {
      return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'Cannot move a folder into itself.' });
    }

    const doc = await EdpNode.findOne({ nodeId, tenantId, isdeleted: false });
    if (!doc) return res.status(404).json({ status: false, message: 'Item not found.' });

    if (targetParentId) {
      const targetFolder = await EdpNode.findOne({ nodeId: targetParentId, tenantId, category: doc.category, type: 'folder', isdeleted: false }).lean();
      if (!targetFolder) {
        return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'Target folder not found.' });
      }
      if (doc.type === 'folder') {
        // Prevent moving a folder into one of its own descendants
        let cur = targetFolder;
        const seen = new Set();
        while (cur?.parentId && !seen.has(cur.parentId)) {
          if (cur.parentId === nodeId) {
            return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'Cannot move a folder into its own subfolder.' });
          }
          seen.add(cur.parentId);
          cur = await EdpNode.findOne({ nodeId: cur.parentId, tenantId, isdeleted: false }, { parentId: 1 }).lean();
        }
      }
    }

    doc.parentId = targetParentId;
    doc.updatedBy = pickUid(req);
    doc.auditLogs.push({ action: 'move', userId: pickUid(req), userName: pickUname(req), detail: `Moved to ${targetParentId || 'root'}` });
    await doc.save();

    return res.status(constants.HTTPS_SUCCESS).json({
      status: true,
      message: 'Moved successfully.',
      data: { nodeId: doc.nodeId, parentId: doc.parentId || null },
    });
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to move item.' });
  }
};

export const deleteNode = async (req, res) => {
  try {
    const tenantId = pickTid(req);
    const nodeId = safeTrim(req.body?.nodeId);
    const doc = await EdpNode.findOne({ nodeId, tenantId, isdeleted: false });
    if (!doc) return res.status(404).json({ status: false, message: 'Item not found.' });

    const uid = pickUid(req);
    const toDelete = [nodeId];
    if (doc.type === 'folder') {
      const queue = [nodeId];
      while (queue.length) {
        const pid = queue.shift();
        const children = await EdpNode.find({ tenantId, parentId: pid, isdeleted: false }, { nodeId: 1, type: 1 }).lean();
        for (const c of children) {
          toDelete.push(c.nodeId);
          if (c.type === 'folder') queue.push(c.nodeId);
        }
      }
    }

    await EdpNode.updateMany(
      { nodeId: { $in: toDelete }, tenantId },
      {
        $set: { isdeleted: true, updatedBy: uid },
        $push: { auditLogs: { action: 'delete', userId: uid, userName: pickUname(req), detail: 'Soft deleted' } },
      }
    );

    return res.status(constants.HTTPS_SUCCESS).json({ status: true, message: 'Deleted successfully.' });
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to delete.' });
  }
};

export const importDocument = async (req, res) => {
  try {
    const file = req.file;
    if (!file) {
      return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'No file uploaded.' });
    }
    const ext = path.extname(file.originalname || '').toLowerCase();
    let html = '';

    if (ext === '.docx') {
      const preppedBuffer = preprocessDocxOmml(file.buffer);
      const result = await mammoth.convertToHtml(
        { buffer: preppedBuffer },
        { styleMap: ['u => u', 'strike => s'] }
      );
      html = hydrateEdpMathMarkers(result.value || '');
      html = await convertWmfEmfImagesToPng(html);
    } else if (ext === '.html' || ext === '.htm') {
      html = file.buffer.toString('utf8');
    } else if (ext === '.txt') {
      const lines = file.buffer.toString('utf8').split(/\r?\n/);
      html = lines.map((l) => `<p>${l.replace(/</g, '&lt;').replace(/>/g, '&gt;') || '<br>'}</p>`).join('');
    } else {
      return res.status(constants.HTTPS_BAD_REQUEST).json({
        status: false,
        message: 'Supported import formats: .docx, .html, .txt',
      });
    }

    const baseName = path.basename(file.originalname || 'Imported Document', ext);
    return res.status(constants.HTTPS_SUCCESS).json({
      status: true,
      data: { name: baseName, contentHtml: html },
    });
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to import document.' });
  }
};

export const importPdf = async (req, res) => {
  try {
    const file = req.file;
    if (!file) {
      return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'No PDF file uploaded.' });
    }
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext !== '.pdf' && file.mimetype !== 'application/pdf') {
      return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'Please upload a valid .pdf file.' });
    }

    const tenantId = pickTid(req);
    const category = safeTrim(req.body?.category);
    const parentId = req.body?.parentId ? safeTrim(req.body.parentId) : null;
    if (!VALID_CATEGORIES.has(category)) {
      return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'Invalid EDP category.' });
    }

    const name = safeTrim(req.body?.name) || path.basename(file.originalname || 'Document.pdf', ext);
    const uid = pickUid(req);
    const uname = pickUname(req);
    const nodeId = newId();
    const base64Pdf = file.buffer.toString('base64');
    const enc = encryptContent(base64Pdf);

    const backup = await mirrorEncryptedBackup({
      tenantId,
      category,
      nodeId,
      name,
      version: 1,
      encryptedPayload: enc,
    });

    const doc = await EdpNode.create({
      nodeId,
      tenantId,
      category,
      type: 'pdf',
      mimeType: 'application/pdf',
      fileSize: file.size || file.buffer.length,
      name,
      parentId,
      encryptedContent: enc.encryptedContent,
      iv: enc.iv,
      authTag: enc.authTag,
      version: 1,
      versions: [
        {
          version: 1,
          encryptedContent: enc.encryptedContent,
          iv: enc.iv,
          authTag: enc.authTag,
          savedBy: uid,
          note: 'Imported PDF',
        },
      ],
      backupStatus: backup,
      auditLogs: [{ action: 'import_pdf', userId: uid, userName: uname, detail: `Uploaded PDF (${file.size} bytes)` }],
      createdBy: uid,
      updatedBy: uid,
    });

    return res.status(constants.HTTPS_SUCCESS).json({
      status: true,
      message: 'PDF uploaded, encrypted & backed up.',
      data: { nodeId: doc.nodeId, name: doc.name, version: doc.version, backupStatus: doc.backupStatus },
    });
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to upload PDF.' });
  }
};

export const viewPdf = async (req, res) => {
  try {
    const tenantId = pickTid(req);
    const nodeId = safeTrim(req.params?.nodeId);
    const doc = await EdpNode.findOne({ nodeId, tenantId, type: 'pdf', isdeleted: false });
    if (!doc) return res.status(404).json({ status: false, message: 'PDF not found.' });

    const base64Pdf = decryptContent({
      encryptedContent: doc.encryptedContent,
      iv: doc.iv,
      authTag: doc.authTag,
    });
    const pdfBuf = Buffer.from(base64Pdf, 'base64');
    const safeName = doc.name.replace(/[^a-z0-9_\-\s.]/gi, '_');
    const disp = req.query?.download === '1' ? 'attachment' : 'inline';

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disp}; filename="${safeName}.pdf"`);
    return res.send(pdfBuf);
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to read PDF.' });
  }
};

const FILE_TYPE_META = {
  '.pdf': { type: 'pdf', mime: 'application/pdf' },
  '.docx': { type: 'word', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  '.doc': { type: 'word', mime: 'application/msword' },
  '.png': { type: 'image', mime: 'image/png' },
  '.jpg': { type: 'image', mime: 'image/jpeg' },
  '.jpeg': { type: 'image', mime: 'image/jpeg' },
  '.webp': { type: 'image', mime: 'image/webp' },
  '.gif': { type: 'image', mime: 'image/gif' },
  '.bmp': { type: 'image', mime: 'image/bmp' },
};

export const uploadFile = async (req, res) => {
  try {
    const files = Array.isArray(req.files) && req.files.length ? req.files : req.file ? [req.file] : [];
    if (!files.length) {
      return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'No file uploaded.' });
    }

    const tenantId = pickTid(req);
    const category = safeTrim(req.body?.category);
    const parentId = req.body?.parentId ? safeTrim(req.body.parentId) : null;
    if (!VALID_CATEGORIES.has(category)) {
      return res.status(constants.HTTPS_BAD_REQUEST).json({ status: false, message: 'Invalid EDP category.' });
    }

    const uid = pickUid(req);
    const uname = pickUname(req);
    const created = [];

    for (const file of files) {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const meta = FILE_TYPE_META[ext];
      if (!meta) {
        return res.status(constants.HTTPS_BAD_REQUEST).json({
          status: false,
          message: `Unsupported file "${file.originalname}". Allowed: Word (.doc/.docx), PDF (.pdf), Image (.png/.jpg/.jpeg/.webp/.gif/.bmp).`,
        });
      }

      const name = path.basename(file.originalname || `File${ext}`, ext);
      const nodeId = newId();
      const enc = encryptContent(file.buffer.toString('base64'));
      const backup = await mirrorEncryptedBackup({
        tenantId,
        category,
        nodeId,
        name,
        version: 1,
        encryptedPayload: enc,
      });

      const doc = await EdpNode.create({
        nodeId,
        tenantId,
        category,
        type: meta.type,
        mimeType: file.mimetype || meta.mime,
        originalExt: ext,
        fileSize: file.size || file.buffer.length,
        name,
        parentId,
        encryptedContent: enc.encryptedContent,
        iv: enc.iv,
        authTag: enc.authTag,
        version: 1,
        versions: [
          {
            version: 1,
            encryptedContent: enc.encryptedContent,
            iv: enc.iv,
            authTag: enc.authTag,
            savedBy: uid,
            note: `Uploaded ${meta.type.toUpperCase()} (${ext})`,
          },
        ],
        backupStatus: backup,
        auditLogs: [
          {
            action: 'upload_file',
            userId: uid,
            userName: uname,
            detail: `Uploaded ${file.originalname} (${file.size} bytes)`,
          },
        ],
        createdBy: uid,
        updatedBy: uid,
      });

      created.push({
        nodeId: doc.nodeId,
        name: doc.name,
        type: doc.type,
        originalExt: doc.originalExt,
        fileSize: doc.fileSize,
        backupStatus: doc.backupStatus,
      });
    }

    return res.status(constants.HTTPS_SUCCESS).json({
      status: true,
      message: `${created.length} file(s) uploaded, encrypted & backed up.`,
      data: created,
    });
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to upload file.' });
  }
};

export const downloadOrViewFile = async (req, res) => {
  try {
    const tenantId = pickTid(req);
    const nodeId = safeTrim(req.params?.nodeId);
    const doc = await EdpNode.findOne({
      nodeId,
      tenantId,
      type: { $in: ['pdf', 'word', 'image'] },
      isdeleted: false,
    });
    if (!doc) return res.status(404).json({ status: false, message: 'File not found.' });

    const base64 = decryptContent({
      encryptedContent: doc.encryptedContent,
      iv: doc.iv,
      authTag: doc.authTag,
    });
    const buf = Buffer.from(base64, 'base64');
    const ext = doc.originalExt || (doc.type === 'pdf' ? '.pdf' : doc.type === 'word' ? '.docx' : '.png');
    const safeName = doc.name.replace(/[^a-z0-9_\-\s.]/gi, '_');
    const disp = req.query?.download === '1' || doc.type === 'word' ? 'attachment' : 'inline';

    res.setHeader('Content-Type', doc.mimeType || FILE_TYPE_META[ext]?.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${disp}; filename="${safeName}${ext}"`);
    return res.send(buf);
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to read file.' });
  }
};

export const listFrontPages = async (req, res) => {
  try {
    const tenantId = pickTid(req);
    const docs = await EdpNode.find(
      { tenantId, category: 'front_page', type: 'document', isdeleted: false },
      { nodeId: 1, name: 1, updatedAt: 1 }
    )
      .sort({ name: 1 })
      .lean();
    return res.status(constants.HTTPS_SUCCESS).json({ status: true, data: docs });
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to load front pages.' });
  }
};

export const exportDocx = async (req, res) => {
  try {
    const title = safeTrim(req.body?.title) || 'EDP Document';
    const html = String(req.body?.contentHtml || '');
    const frontPageHtml = String(req.body?.frontPageHtml || '');
    const headerText = String(req.body?.headerText || '');
    const footerText = String(req.body?.footerText || '');
    const nodeId = safeTrim(req.body?.nodeId);

    if (nodeId) {
      await EdpNode.updateOne(
        { nodeId },
        { $push: { auditLogs: { action: 'export_docx', userId: pickUid(req), userName: pickUname(req), detail: 'Exported Word (.docx)' } } }
      );
    }

    // Use python-docx via a short inline python script with UUID temp filenames (safe for concurrent exports)
    const uidTmp = newId();
    const tmpIn = path.join(os.tmpdir(), `edp_in_${uidTmp}.json`);
    const tmpOut = path.join(os.tmpdir(), `edp_out_${uidTmp}.docx`);
    fs.writeFileSync(tmpIn, JSON.stringify({ title, html, frontPageHtml, headerText, footerText }), 'utf8');

    const pyCode = `
import json, re, sys
from docx import Document
from docx.shared import Pt
from docx.enum.text import WD_ALIGN_PARAGRAPH

data = json.load(open(sys.argv[1], encoding='utf-8'))
doc = Document()

sec = doc.sections[0]
if data.get('headerText'):
    hp = sec.header.paragraphs[0]
    hp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    hr = hp.add_run(data.get('headerText'))
    hr.font.size = Pt(9.5)
if data.get('footerText'):
    fp = sec.footer.paragraphs[0]
    fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    fr = fp.add_run(data.get('footerText'))
    fr.font.size = Pt(9.5)

def write_html_blocks(raw_html):
    raw = re.sub(r'<br\\s*/?>', '\\n', raw_html or '', flags=re.I)
    blocks = re.split(r'</(?:p|div|h[1-6]|li|tr)>', raw, flags=re.I)
    for b in blocks:
        txt = re.sub(r'<[^>]+>', ' ', b)
        txt = re.sub(r'\\s+', ' ', txt).strip()
        if txt:
            p = doc.add_paragraph(txt)
            for r in p.runs:
                r.font.size = Pt(11)

if data.get('frontPageHtml'):
    write_html_blocks(data.get('frontPageHtml', ''))
    doc.add_page_break()
else:
    doc.add_heading(data.get('title', 'EDP Document'), level=1)

write_html_blocks(data.get('html', ''))
doc.save(sys.argv[2])
`;
    await execFileAsync(process.env.PYTHON_BIN || 'python', ['-c', pyCode, tmpIn, tmpOut], { timeout: 30000 });
    const buf = fs.readFileSync(tmpOut);
    fs.unlinkSync(tmpIn);
    fs.unlinkSync(tmpOut);

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${title.replace(/[^a-z0-9_\-\s]/gi, '_')}.docx"`);
    return res.send(buf);
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to export DOCX.' });
  }
};

export const downloadBackup = async (req, res) => {
  try {
    const tenantId = pickTid(req);
    const nodeId = safeTrim(req.params?.nodeId || req.body?.nodeId);
    const doc = await EdpNode.findOne({ nodeId, tenantId, type: 'document', isdeleted: false }).lean();
    if (!doc) return res.status(404).json({ status: false, message: 'Document not found.' });

    await EdpNode.updateOne(
      { nodeId, tenantId },
      {
        $push: {
          auditLogs: {
            $each: [{ action: 'download_backup', userId: pickUid(req), userName: pickUname(req), detail: `Downloaded encrypted backup v${doc.version}` }],
            $slice: -200,
          },
        },
      }
    );

    const bundle = JSON.stringify(
      {
        nodeId: doc.nodeId,
        tenantId: doc.tenantId,
        category: doc.category,
        name: doc.name,
        version: doc.version,
        algorithm: 'aes-256-gcm',
        encryptedContent: doc.encryptedContent,
        iv: doc.iv,
        authTag: doc.authTag,
        exportedAt: new Date().toISOString(),
      },
      null,
      2
    );

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${doc.name.replace(/[^a-z0-9_\-\s]/gi, '_')}_v${doc.version}.enc.json"`);
    return res.send(bundle);
  } catch (err) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).json({ status: false, message: err?.message || 'Failed to download backup.' });
  }
};

export default {
  listNodes,
  listFolders,
  listFrontPages,
  createFolder,
  createDocument,
  getDocument,
  updateDocument,
  restoreVersion,
  renameNode,
  moveNode,
  deleteNode,
  importDocument,
  importPdf,
  viewPdf,
  uploadFile,
  downloadOrViewFile,
  exportDocx,
  downloadBackup,
};
