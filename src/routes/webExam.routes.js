import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import s3Client from '../middlewares/s3config.js';
import mongoose from 'mongoose';
import mockExam from '../controller/mockExam.controller.js';
import questions from '../controller/mockExamQns.controller.js';
import results, { evalWebAnswer } from '../controller/mockExamResult.controller.js';
import live from '../controller/mockExamLive.controller.js';
import bookmarks from '../controller/mockExamQnsReport.controller.js';
import studentCtrl from '../controller/student.controller.js';
import MockExam from '../models/mockExam.model.js';
import MockExamBatchAssign from '../models/mockExambatchmapping.model.js';
import MockExamLiveSession from '../models/mockExamLiveSession.model.js';
import MockExamQns from '../models/mockExamQns.model.js';
import MockExamResult from '../models/mockExamResult.model.js';
import ExamPassage from '../models/passage.model.js';
import Assignment from '../models/assignment.model.js';
import AssignmentQns from '../models/assingmentQns.model.js';
import AssignmentResult from '../models/assignmentResult.model.js';
import BatchAssignEnable from '../models/batchenabledAssignment.model.js';
import Subject from '../models/subject.model.js';
import { webResultMetrics } from '../helpers/webResultMetrics.js';
import WebExamAttempt from '../models/webExamAttempt.model.js';
import { resolveBatchId } from '../helpers/batch.helper.js';
import { syncOnAssignmentSubmit } from '../helpers/performanceSync.helper.js';
import logger from '../helpers/logger.js';
import {
  authenticateWebExam, loginToWebExam, requireWebExamConfig, revokeWebExamSession, webExamHash
} from '../middlewares/webExamAuth.js';

const routes = Router();
const error = (res, status, message, code) => res.status(status).json({ status: false, message, ...(code ? { code } : {}) });
const writable = new Set(['published', 'live']);
const hasWritingTime = (attempt, now) => !attempt.finalized && (attempt.deadline > now ||
  (attempt.pauseFreezesTimer && attempt.pauseStartedAt > 0 && attempt.pauseStartedAt < attempt.deadline));
const writingTimeFilter = (now) => ({ $or: [
  { deadline: { $gt: now } },
  { pauseFreezesTimer: true, pauseStartedAt: { $gt: 0 }, $expr: { $lt: ['$pauseStartedAt', '$deadline'] } }
] });
const attemptData = (attempt) => ({
  attemptId: attempt._id,
  shuffleVersion: attempt.shuffleVersion || 0,
  startedAt: attempt.startedAt,
  deadline: attempt.deadline,
  originalDeadline: attempt.originalDeadline ?? attempt.deadline,
  uploadUntil: attempt.uploadUntil,
  timingMode: attempt.timingMode || 'fixed_with_compensation',
  timingRevision: attempt.timingRevision || 0,
  pauseStartedAt: attempt.pauseStartedAt || null,
  pauseFreezesTimer: !!attempt.pauseFreezesTimer,
  pauseReason: attempt.pauseReason || '',
  approvedExtraTime: attempt.approvedExtraTime || 0,
  totalApprovedPausedDuration: attempt.totalApprovedPausedDuration || 0,
  recoveryStatus: attempt.recoveryStatus || 'none',
  finalized: !!attempt.finalized,
  serverTime: Date.now()
});
const maxImageBytes = 5 * 1024 * 1024;
const authoredMediaFields = new Set([
  'questionHtml', 'solutionHtml', 'instructionHtml', 'passageHtml', 'contentHtml', 'textHtml'
]);

routes.use(requireWebExamConfig);
routes.post('/auth/login', loginToWebExam);
routes.use(authenticateWebExam);
routes.post('/auth/session', (req, res) => res.sendStatus(204));
routes.post('/auth/logout', revokeWebExamSession);
routes.post('/student-list', mockExam.listExamsForStudent);

async function requireAssignedExam(req, res, next) {
  const { tenantId, admissionNo, examId } = req.body;
  if (typeof examId !== 'string' || !examId.trim() || examId.length > 100) {
    return error(res, 400, 'Exam ID is required.');
  }
  const batchId = await resolveBatchId(tenantId, req.body.batchId);
  const query = { tenantId, examId, isdeleted: false };
  const [exam, assigned] = await Promise.all([
    MockExam.findOne({ ...query, status: { $nin: ['draft', 'disabled'] } }).lean(),
    batchId ? MockExamBatchAssign.exists({
      ...query, batchId, status: 'enabled', 'students.admissionNo': admissionNo
    }) : null
  ]);
  if (!exam || !assigned) return error(res, 404, 'This exam is unavailable for your account.');
  req.webExam = exam;
  req.body.batchId = batchId;
  req.webResultQuery = { ...query, admissionNo };
  req.webAttemptId = createHash('sha256').update(JSON.stringify([tenantId, examId, admissionNo])).digest('hex');
  return next();
}

async function requireOpenWindow(req, res, next) {
  const exam = req.webExam;
  const now = Date.now();
  if (writable.has(exam.status) && exam.startTime > 0 && exam.endTime > exam.startTime && now >= exam.startTime) {
    if (now < exam.endTime) return next();
    const attempt = await WebExamAttempt.findById(req.webAttemptId).lean();
    if (attempt && hasWritingTime(attempt, now)) {
      req.webResumingAttempt = attempt;
      return next();
    }
    const lateAssign = await MockExamBatchAssign.findOne({
      tenantId: req.webResultQuery.tenantId,
      examId: req.webResultQuery.examId,
      isdeleted: false,
      status: 'enabled',
      students: { $elemMatch: { admissionNo: req.webResultQuery.admissionNo, lateAccessUntil: { $gt: now } } }
    }, { _id: 1 }).lean();
    if (lateAssign) return next();
  }
  return error(res, 403, 'This exam is outside its writing window.');
}

async function requireUnsubmitted(req, res, next) {
  if (await MockExamResult.exists(req.webResultQuery)) {
    return error(res, 409, 'A result already exists for this exam.', 'RESULT_EXISTS');
  }
  return next();
}

function requireReleasedPaper(req, res, next) {
  const exam = req.webExam;
  if (exam.status !== 'result_published' || !(exam.endTime > 0) || Date.now() < exam.endTime) {
    return error(res, 403, 'Results and solutions have not been released.');
  }
  return next();
}

async function requireOwnReleasedResult(req, res, next) {
  if (!await MockExamResult.exists({ ...req.webResultQuery, isResultVisible: true })) {
    return error(res, 403, 'Your result has not been released.');
  }
  // One exam is one cohort across batches and devices. Exclude absentees and hidden results.
  const { tenantId, examId } = req.webResultQuery;
  const distribution = await MockExamResult.aggregate([
    { $match: { tenantId, examId, isdeleted: false, isResultVisible: true, obtainedMarks: { $type: 'number' } } },
    { $group: { _id: '$obtainedMarks', count: { $sum: 1 } } }
  ]);
  const send = res.json.bind(res);
  res.json = body => send(body?.status === true && body.data
    ? { ...body, data: webResultMetrics(body.data, distribution) } : body);
  return next();
}

// Grant image access only for references returned in an authorized API response.
// Tickets are stateless so load balancing does not require a sticky session.
function keyForImage(reference) {
  const bucket = process.env.AWS_S3_QUESTION_BUCKET;
  if (!bucket || typeof reference !== 'string') return null;
  try {
    if (!/^https?:\/\//i.test(reference)) {
      return /^\/?(?:mockexam|exampassage|examinstruction)\//i.test(reference) ? reference.replace(/^\//, '') : null;
    }
    const url = new URL(reference);
    if (url.hostname === `${bucket}.s3.amazonaws.com` ||
        (url.hostname.startsWith(`${bucket}.s3.`) && url.hostname.endsWith('.amazonaws.com'))) {
      return decodeURIComponent(url.pathname.slice(1));
    }
    if (/^s3(?:\.[a-z0-9-]+)?\.amazonaws\.com$/i.test(url.hostname) && url.pathname.startsWith(`/${bucket}/`)) {
      return decodeURIComponent(url.pathname.slice(bucket.length + 2));
    }
  } catch {
    return null;
  }
  return null;
}

function grantMedia(req, res, next) {
  const send = res.json.bind(res);
  res.json = (body) => {
    if (body?.status === true && body.data) {
      const mediaAccess = Object.create(null);
      const expires = Date.now() + 15 * 60_000;
      function visit(value, field, parent) {
        if (typeof value === 'string') {
          if (!authoredMediaFields.has(field) && !(field === 'url' && parent === 'images')
              && !(field === 'text' && ['leftColumn', 'rightColumn'].includes(parent))) return;
          const matches = value.matchAll(/\bsrc\s*=\s*(['"])([^'"]+)\1/gi);
          const refs = [value, ...Array.from(matches, (match) => match[2])];
          for (const item of refs) {
            const reference = item.replace(/&amp;/g, '&');
            const key = keyForImage(reference);
            if (key && reference.length <= 2048) {
              mediaAccess[reference] = `${expires}.${webExamHash('media', JSON.stringify([req.webExamSessionHash, key, expires]))}`;
            }
          }
        } else if (Array.isArray(value)) {
          for (const item of value) visit(item, field, parent);
        } else if (value && typeof value === 'object') {
          for (const [name, child] of Object.entries(value)) visit(child, name, field);
        }
      }
      visit(JSON.parse(JSON.stringify(body.data)));
      if (req.webMediaTicketsOnly) return send({ status: true, mediaAccess });
      if (Object.keys(mediaAccess).length) return send({ ...body, mediaAccess });
    }
    return send(body);
  };
  return next();
}

function grantPaper(req, res, next) {
  const send = res.json.bind(res);
  res.json = (body) => send(body?.status === true ? {
    ...body,
    data: { ...body.data, sections: body.data.sections.map(section => ({
      ...section, questions: section.questions.map(({ numericMin, numericMax, ...safe }) => safe)
    })), paperAccess: webExamHash('paper', req.webAttemptId) }
  } : body);
  return next();
}

routes.post('/questions/image/download', async (req, res) => {
  const { url, ticket } = req.body;
  const key = typeof url === 'string' && url.length <= 2048 ? keyForImage(url) : null;
  const parts = typeof ticket === 'string' && ticket.match(/^(\d{13})\.([a-f0-9]{64})$/);
  if (!key || !parts || Number(parts[1]) < Date.now()) return error(res, 403, 'This exam image is unavailable.');
  const expected = webExamHash('media', JSON.stringify([req.webExamSessionHash, key, Number(parts[1])]));
  if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(parts[2], 'hex'))) {
    return error(res, 403, 'This exam image is unavailable.');
  }
  const obj = await s3Client.send(new GetObjectCommand({
    Bucket: process.env.AWS_S3_QUESTION_BUCKET, Key: key
  }), { abortSignal: AbortSignal.timeout(10_000) });
  if (!(obj.ContentLength > 0 && obj.ContentLength <= maxImageBytes) ||
      !/^image\/(?:png|jpe?g|webp|gif|svg\+xml|bmp|avif)$/i.test(obj.ContentType || '')) {
    obj.Body?.destroy?.();
    return error(res, 415, 'Unsupported exam image.');
  }
  const bytes = await obj.Body.transformToByteArray();
  return res.json({ status: true, data: `data:${obj.ContentType};base64,${Buffer.from(bytes).toString('base64')}` });
});

routes.post('/questions/get-questions', requireAssignedExam, requireOpenWindow, requireUnsubmitted,
  grantMedia, grantPaper, questions.getQuestionsByCode);
routes.post('/questions/get-questions/absent', requireAssignedExam, requireReleasedPaper,
  grantMedia, questions.getExamQuestionsWithAnswers);
routes.post('/result/my-result/analysis', requireAssignedExam, requireReleasedPaper, requireOwnReleasedResult,
  grantMedia, results.getStudentResultAdmin);
routes.post('/result/my-result/with/questions', requireAssignedExam, requireReleasedPaper, requireOwnReleasedResult,
  grantMedia, results.getMyResultWithAnswers);

// Strictly returns the authenticated student's OWN submitted responses BEFORE result publication.
// NEVER exposes correctAnswer, solutionHtml, isCorrect, partialMark, marksAwarded, obtainedMarks, or rank.
routes.post('/result/my-responses', requireAssignedExam, grantMedia, async (req, res, next) => {
  try {
    const exam = req.webExam;
    const tenantId = req.webExamStudent.tenantId;
    const admissionNo = req.webExamStudent.admissionNo;
    const result = await MockExamResult.findOne(
      { tenantId, examId: exam.examId, admissionNo, isdeleted: false },
      { _id: 1, completedAt: 1, totalQuestions: 1, answeredCount: 1, skippedCount: 1, isResultVisible: 1, answers: 1 }
    ).lean();
    if (!result) {
      return error(res, 404, 'No submission found for this exam.');
    }

    const qDocs = await MockExamQns.find(
      { tenantId, examId: exam.examId, isdeleted: false, status: 'active' },
      {
        _id: 0, questionId: 1, sectionId: 1, subjectId: 1, questionType: 1, questionHtml: 1,
        images: 1, 'questionOptions.key': 1, 'questionOptions.textHtml': 1, 'questionOptions.images': 1,
        leftColumn: 1, rightColumn: 1, passageId: 1, passageHtml: 1, enablePassage: 1, sortOrder: 1
      }
    ).sort({ sectionId: 1, sortOrder: 1 }).lean();

    const passageIds = [...new Set(qDocs.filter((q) => q.passageId).map((q) => String(q.passageId)))];
    let passageMap = new Map();
    if (passageIds.length) {
      const passages = await ExamPassage.find({ _id: { $in: passageIds }, isdeleted: false }, { title: 1, passageHtml: 1 }).lean();
      passageMap = new Map(passages.map((p) => [String(p._id), p]));
    }

    const secSubjectIds = [...new Set((exam.sections || [])
      .map((s) => s?.subjectId)
      .filter((id) => /^[0-9a-fA-F]{24}$/.test(String(id || '')))
      .map((id) => String(id)))];
    let subjectNameMap = new Map();
    if (secSubjectIds.length) {
      const subs = await Subject.find({ _id: { $in: secSubjectIds } }, { subjectName: 1 }).lean();
      subjectNameMap = new Map(subs.map((s) => [String(s._id), s.subjectName]));
    }

    const sections = [...(exam.sections || [])]
      .sort((a, b) => Number(a?.sortOrder ?? 0) - Number(b?.sortOrder ?? 0))
      .map((s) => ({
        sectionId: String(s.sectionId || ''),
        sectionName: s.sectionName || (s.subjectId ? subjectNameMap.get(String(s.subjectId)) : '') || s.sectionCode || String(s.sectionId || ''),
        subjectName: (s.subjectId ? subjectNameMap.get(String(s.subjectId)) : '') || s.sectionName || '',
        sortOrder: Number(s?.sortOrder ?? 0)
      }));

    const answerMap = new Map((result.answers || []).map((a) => [String(a.questionId || '').trim(), a]));
    const secOrderMap = new Map(sections.map((s) => [s.sectionId, s.sortOrder]));

    const responses = qDocs
      .map((q) => {
        const ans = answerMap.get(String(q.questionId || '').trim());
        const passage = q.passageId ? passageMap.get(String(q.passageId)) || null : null;
        const safeOptions = (Array.isArray(q.questionOptions) ? q.questionOptions : []).map((o) => ({
          key: o?.key ?? null,
          textHtml: o?.textHtml || '',
          images: Array.isArray(o?.images) ? o.images : []
        }));
        const answerRaw = ans && !ans.isSkipped ? (ans.answerRaw ?? '') : '';
        const isSkipped = ans ? (ans.isSkipped === true || String(answerRaw).trim() === '') : true;
        return {
          questionId: q.questionId,
          sectionId: String(q.sectionId || ''),
          questionType: q.questionType,
          questionHtml: q.questionHtml || '',
          images: Array.isArray(q.images) ? q.images : [],
          questionOptions: safeOptions,
          leftColumn: Array.isArray(q.leftColumn) ? q.leftColumn : [],
          rightColumn: Array.isArray(q.rightColumn) ? q.rightColumn : [],
          passageData: passage
            ? { title: passage.title || null, passageHtml: passage.passageHtml || null }
            : (q.enablePassage && q.passageHtml ? { title: null, passageHtml: q.passageHtml } : null),
          answerRaw: Array.isArray(answerRaw) ? answerRaw.join(';') : String(answerRaw),
          isSkipped,
          sortOrder: Number(q.sortOrder ?? 0)
        };
      })
      .sort((a, b) => (secOrderMap.get(a.sectionId) ?? 0) - (secOrderMap.get(b.sectionId) ?? 0) || a.sortOrder - b.sortOrder);

    const now = Date.now();
    const published = exam.status === 'result_published'
      && (!!exam.resultPublishedAt || (!!exam.autoPublishAt && now >= exam.autoPublishAt))
      && !!result.isResultVisible;

    return res.json({
      status: true,
      data: {
        examId: exam.examId,
        examCode: exam.examCode,
        examName: exam.examName,
        completedAt: result.completedAt,
        totalQuestions: responses.length,
        answeredCount: responses.filter((r) => !r.isSkipped).length,
        skippedCount: responses.filter((r) => r.isSkipped).length,
        isResultVisible: published,
        sections,
        responses
      }
    });
  } catch (err) {
    return next(err);
  }
});

routes.post('/attempt/start', requireAssignedExam, requireOpenWindow, requireUnsubmitted, async (req, res) => {
  const grant = req.body.paperAccess;
  if (typeof grant !== 'string' || !/^[a-f0-9]{64}$/.test(grant) ||
      !timingSafeEqual(Buffer.from(grant, 'hex'), Buffer.from(webExamHash('paper', req.webAttemptId), 'hex'))) {
    return error(res, 403, 'Download this exam with the invigilator’s password before starting.');
  }
  if (req.webResumingAttempt) return res.json({ status: true, data: attemptData(req.webResumingAttempt) });
  const duration = Number(req.webExam.duration) * 60_000;
  if (!Number.isFinite(duration) || duration <= 0) return error(res, 409, 'This exam has no valid duration.');
  const startedAt = Date.now();
  const deadline = startedAt + duration;
  const grace = Number(process.env.WEB_EXAM_UPLOAD_GRACE_SECONDS ?? 300);
  const uploadUntil = deadline + (Number.isInteger(grace) && grace >= 0 && grace <= 1800 ? grace : 300) * 1000;
  const filter = { _id: req.webAttemptId };
  let attempt;
  try {
    attempt = await WebExamAttempt.findOneAndUpdate(filter, {
      $set: { tenantId: req.webResultQuery.tenantId, examId: req.webResultQuery.examId },
      $setOnInsert: {
        startedAt,
        deadline,
        originalDeadline: deadline,
        originalDuration: duration,
        uploadUntil,
        timingMode: 'fixed_with_compensation',
        timingRevision: 0,
        draftVersion: 0,
        lastConfirmedActiveAt: startedAt,
        shuffleVersion: process.env.WEB_EXAM_SHUFFLE === '1' ? 1 : 0
      }
    }, { upsert: true, new: true }).lean();
  } catch (err) {
    if (err?.code !== 11000) throw err;
    attempt = await WebExamAttempt.findById(req.webAttemptId).lean();
  }
  return res.json({ status: true, data: attemptData(attempt) });
});

async function requireAttempt(req, res, next) {
  if (req.body.attemptId !== req.webAttemptId) return error(res, 403, 'Start this exam from the exam list.');
  req.webExamAttempt = await WebExamAttempt.findById(req.webAttemptId).lean();
  if (!req.webExamAttempt) return error(res, 403, 'Your exam attempt could not be found.');
  return next();
}

routes.post('/attempt/timing', requireAssignedExam, requireAttempt, (req, res) =>
  res.json({ status: true, data: attemptData(req.webExamAttempt) }));

// Checkpoints are separate from grades. Only the authenticated attempt can read them.
routes.post('/attempt/draft', requireAssignedExam, requireAttempt, requireUnsubmitted, async (req, res) => {
  const { snapshot, version } = req.body;
  const filter = { _id: req.webAttemptId, finalized: { $ne: true } };
  if (snapshot === undefined) {
    const row = await WebExamAttempt.findOne(filter).select('+draft').lean();
    if (!row) return error(res, 409, 'Attempt already closed.');
    return res.json({ status: true, version: row.draftVersion || 0, snapshot: row.draft || null, timing: attemptData(row) });
  }
  if (!writable.has(req.webExam.status) || !hasWritingTime(req.webExamAttempt, Date.now()))
    return error(res, 422, 'Writing time has ended.');
  if (!Number.isSafeInteger(version) || version < 0 || typeof snapshot !== 'string'
      || Buffer.byteLength(snapshot) > 1024 * 1024) return error(res, 400, 'Invalid checkpoint.');
  let items;
  try { items = JSON.parse(snapshot); } catch { return error(res, 400, 'Invalid checkpoint.'); }
  if (!Array.isArray(items) || !items.length || items.length > 1000 ||
      items.some(q => !q || typeof q.questionId !== 'string' || !q.questionId ||
        (q.selectedAnswer != null && typeof q.selectedAnswer !== 'string') ||
        (q.textAnswer != null && typeof q.textAnswer !== 'string') ||
        (q.numericalAnswer != null && !Number.isFinite(q.numericalAnswer)) ||
        (q.matchAnswers != null && (typeof q.matchAnswers !== 'object' ||
          Object.values(q.matchAnswers).some(list => !Array.isArray(list) || list.some(key => typeof key !== 'string')))) ||
        (q.selectedAnswers != null && (!Array.isArray(q.selectedAnswers) ||
          q.selectedAnswers.some(key => typeof key !== 'string')))) ||
      new Set(items.map(q => q.questionId)).size !== items.length)
    return error(res, 400, 'Invalid question list.');
  const updated = await WebExamAttempt.updateOne({
    ...filter, ...writingTimeFilter(Date.now()), draftVersion: version || { $in: [0, null] }
  }, { $inc: { draftVersion: 1 }, $set: { draft: snapshot, lastServerSaveAt: Date.now(), lastConfirmedActiveAt: Date.now() } });
  if (!updated.matchedCount) return error(res, 409, 'A newer checkpoint exists.', 'DRAFT_CONFLICT');
  return res.json({ status: true, version: version + 1, savedAt: Date.now() });
});

// Renew temporary media authorization tickets for an active web attempt without exposing answer keys.
routes.post('/attempt/media-refresh', requireAssignedExam, requireAttempt, requireUnsubmitted, grantMedia, async (req, res) => {
  const { tenantId, examId } = req.webResultQuery;
  if (!writable.has(req.webExam.status) || !hasWritingTime(req.webExamAttempt, Date.now())) {
    return error(res, 403, 'Exam access window has ended.');
  }
  const qDocs = await MockExamQns.find(
    { tenantId, examId, isdeleted: false, status: 'active' },
    { _id: 0, questionHtml: 1, instructionHtml: 1, images: 1, 'questionOptions.textHtml': 1, 'questionOptions.images': 1, leftColumn: 1, rightColumn: 1, passageHtml: 1, passageId: 1 }
  ).lean();
  const passageIds = [...new Set(qDocs.filter((q) => q.passageId).map((q) => String(q.passageId)))];
  const passages = passageIds.length
    ? await ExamPassage.find({ _id: { $in: passageIds }, isdeleted: false }, { _id: 0, passageHtml: 1 }).lean()
    : [];
  const paper = await MockExam.findOne({ tenantId, examId, isdeleted: false }, { instructionId: 1 })
    .populate('instructionId', 'contentHtml').lean();
  req.webMediaTicketsOnly = true;
  return res.json({ status: true, data: { questions: qDocs, passages, instructions: paper?.instructionId } });
});

function liveTiming(req, res, next) {
  const send = res.json.bind(res);
  const { startedAt, deadline, pauseFreezesTimer, pauseStartedAt } = req.webExamAttempt;
  req.body.startedAt = startedAt;
  req.body.deviceType = 'web';
  req.body.completed = undefined;
  const effectiveNow = pauseFreezesTimer && pauseStartedAt ? pauseStartedAt : Date.now();
  req.body.remainingSeconds = Math.max(0, Math.ceil((deadline - effectiveNow) / 1000));
  req.body._webEffectiveDeadline = deadline;
  req.body._webOriginalDeadline = req.webExamAttempt.originalDeadline ?? deadline;
  req.body._webApprovedExtraTime = req.webExamAttempt.approvedExtraTime || 0;
  req.body._webTotalPaused = req.webExamAttempt.totalApprovedPausedDuration || 0;
  req.body._webTimingRevision = req.webExamAttempt.timingRevision || 0;
  req.body._webRecoveryStatus = req.webExamAttempt.recoveryStatus || 'none';
  req.body._webConfirmedDraftVersion = req.webExamAttempt.draftVersion || 0;
  req.body._webLastServerSaveAt = req.webExamAttempt.lastServerSaveAt || null;
  res.json = (body) => send(body?.status === true ? { ...body, timing: attemptData(req.webExamAttempt) } : body);
  return next();
}

routes.post('/live/heartbeat', requireAssignedExam, requireAttempt, liveTiming, live.heartbeat);
routes.post('/live/pause', requireAssignedExam, requireAttempt, liveTiming, live.pauseFromClient);

routes.post('/result/submit', requireAssignedExam, requireAttempt, async (req, res, next) => {
  const { startedAt, deadline, uploadUntil } = req.webExamAttempt;
  if (!Array.isArray(req.body.answers) || !req.body.answers.length || req.body.answers.length > 1000
      || Buffer.byteLength(JSON.stringify(req.body.answers)) > 1024 * 1024) {
    return error(res, 400, 'The answer set is missing or exceeds the submission limit.');
  }
  const answers = [];
  const sectionTimings = Object.create(null);
  for (const answer of req.body.answers) {
    if (typeof answer?.questionId !== 'string' || typeof answer.sectionId !== 'string'
        || typeof answer.answerRaw !== 'string' || answer.answerRaw.length > 20_000) {
      return error(res, 400, 'One or more answers have an invalid format.');
    }
    const timeTaken = Math.max(0, Math.min(Number(answer.timeTaken) || 0, deadline - startedAt));
    answers.push({
      questionId: answer.questionId, sectionId: answer.sectionId, answerRaw: answer.answerRaw,
      isSkipped: !answer.answerRaw.trim(), timeTaken
    });
    sectionTimings[answer.sectionId] = (sectionTimings[answer.sectionId] || 0) + timeTaken;
  }
  req.webSubmissionHash = createHash('sha256').update(JSON.stringify(answers)).digest('hex');
  req.webExamReceipt = async (result) => {
    if (result.webAttemptId !== req.webAttemptId || result.webSubmissionHash !== req.webSubmissionHash) {
      return error(res, 409, 'A different answer set is already recorded. Your local copy has been kept.', 'DIFFERENT_RESULT');
    }
    const [attendance] = await Promise.all([
      MockExamBatchAssign.updateOne({
        tenantId: result.tenantId, examId: result.examId, batchId: result.batchId, isdeleted: false,
        'students.admissionNo': result.admissionNo
      }, { $set: {
        'students.$.status': 'completed', 'students.$.completedAt': result.completedAt,
        'students.$.startedAt': result.startedAt, 'students.$.obtainedMarks': result.obtainedMarks,
        'students.$.isLate': result.isLate
      } }),
      MockExamLiveSession.updateOne({
        tenantId: result.tenantId, examId: result.examId, admissionNo: result.admissionNo
      }, {
        $set: { status: 'completed', lastHeartbeatAt: Date.now() },
        $setOnInsert: { deviceType: 'web', studentId: result.studentId, startedAt: result.startedAt }
      }, { upsert: true })
    ]);
    await WebExamAttempt.updateOne(
      { _id: req.webAttemptId },
      { $set: { finalized: true, finalizedAt: Date.now(), recoveryStatus: 'submitted' }, $unset: { draft: 1 } }
    );
    if (!attendance.matchedCount) {
      return error(res, 503, 'Your result was received. Attendance confirmation is still pending.');
    }
    return res.json({ status: true, data: {
      attemptId: req.webAttemptId, resultId: String(result._id), completedAt: result.completedAt
    } });
  };
  const findResult = () => MockExamResult.findOne(req.webResultQuery).select('+webAttemptId +webSubmissionHash').lean();
  req.webExamFindReceipt = async () => {
    const result = await findResult();
    return result ? req.webExamReceipt(result) : error(res, 503, 'Submission confirmation is pending. Retry shortly.');
  };
  const saved = await findResult();
  if (saved) return req.webExamReceipt(saved);
  const now = Date.now();
  if (!writable.has(req.webExam.status) && req.webExam.status !== 'ended') {
    return error(res, 403, 'This exam is no longer accepting new submissions.');
  }
  const frozen = req.webExamAttempt.pauseFreezesTimer && req.webExamAttempt.pauseStartedAt > 0
    && req.webExamAttempt.pauseStartedAt < deadline;
  const { timeoutDeadline } = req.body;
  if (timeoutDeadline !== undefined) {
    if (!Number.isSafeInteger(timeoutDeadline) || timeoutDeadline <= 0) {
      return error(res, 400, 'Invalid auto-submission deadline.');
    }
    // Both the student tab and the background queue can retry an offline timeout.
    // An older timeout must never finish an attempt that was given extra time.
    const latest = await WebExamAttempt.findById(req.webAttemptId).lean();
    if (!latest) return error(res, 409, 'This exam attempt could not be found.');
    const timing = attemptData(latest);
    if (latest.deadline !== timeoutDeadline ||
        (latest.pauseFreezesTimer && latest.pauseStartedAt > 0 && latest.pauseStartedAt < latest.deadline)) {
      return res.status(409).json({
        status: false, code: 'WRITING_TIME_RESTORED', message: 'Your exam timing has changed.', timing
      });
    }
    if (timing.serverTime < latest.deadline) {
      return res.status(409).json({
        status: false, code: 'TIMER_NOT_EXPIRED', message: 'The server timer is still running.', timing
      });
    }
  }
  if (frozen && now > uploadUntil) {
    const { tenantId, examId, admissionNo } = req.webResultQuery;
    const forced = await MockExamLiveSession.exists({ tenantId, examId, admissionNo, deviceType: 'web', status: 'force_submit' });
    if (!forced) return error(res, 409, 'The invigilator must resume or submit this paused exam.', 'ATTEMPT_PAUSED');
  } else if (now > uploadUntil) {
    return error(res, 422, 'The upload window closed. Ask the invigilator to help recover your saved answers.', 'UPLOAD_WINDOW_CLOSED');
  }
  req.body = { ...req.body, answers, sectionTimings, startedAt, completedAt: Math.min(now, deadline) };
  return results.submitResult(req, res, next);
});

async function requireExamQuestion(req, res, next) {
  const { tenantId, examId, questionId } = req.body;
  if (typeof questionId !== 'string' || !await MockExamQns.exists({ tenantId, examId, questionId, isdeleted: false, status: 'active' })) {
    return error(res, 404, 'Question not found for this exam.');
  }
  req.body.sourceType = 'mockexam';
  return next();
}

routes.post('/bookmarkqns/create', requireAssignedExam, requireExamQuestion, bookmarks.createBookmark);
routes.post('/bookmarkqns/list', grantMedia, bookmarks.listBookmarks);
routes.post('/bookmarkqns/delete', (req, res, next) => {
  req.body.bookmarkId = undefined;
  return bookmarks.deleteBookmark(req, res, next);
});
routes.post('/reportqns/create', requireAssignedExam, requireExamQuestion, bookmarks.createReport);

// ── Web-specific Assignment Endpoints (leaves tablet /student & /assignment unchanged) ──
const asgError = (res, status, message, code) => error(res, status, message, code);
const isValidObjId = (v) => /^[0-9a-fA-F]{24}$/.test(String(v || '').trim());

routes.post('/assignments/subjects', (req, res, next) => {
  req.body.regNo = req.webExamStudent.admissionNo;
  return studentCtrl.getStudentSubjects(req, res, next);
});

routes.post('/assignments/topics', (req, res, next) => {
  req.body.regNo = req.webExamStudent.admissionNo;
  return studentCtrl.getAllClassSubjectTopics(req, res, next);
});

routes.post('/assignments/download', async (req, res, next) => {
  try {
    const tenantId = req.webExamStudent.tenantId;
    const subjectRaw = String(req.body?.subjectId || req.body?.subjectName || '').trim();
    const classNo = Number(req.body?.classNo || req.webExamStudent.classNo || 0);
    const testIdRaw = String(req.body?.testId || '').trim();
    if (!tenantId || !subjectRaw || !classNo || !testIdRaw) {
      return asgError(res, 400, 'subjectId, classNo, and testId are required.');
    }
    const subjectDoc = isValidObjId(subjectRaw)
      ? await Subject.findOne({ _id: subjectRaw }, { _id: 1, subjectName: 1 }).lean()
      : await Subject.findOne({ subjectName: subjectRaw.toUpperCase() }, { _id: 1, subjectName: 1 }).lean();
    if (!subjectDoc) return asgError(res, 404, 'Subject not found.');
    const assignment = await Assignment.findOne({
      tenantId, isdeleted: false, status: { $in: ['active', 'ACTIVE'] },
      classNo, subjectId: subjectDoc._id, testId: testIdRaw
    }).lean();
    if (!assignment) return asgError(res, 404, 'Assignment not found.');
    const batchId = await resolveBatchId(tenantId, req.body.batchId);
    if (!batchId || !await BatchAssignEnable.exists({
      tenantId, batchId, subjectId: String(subjectDoc._id), testId: testIdRaw, isdeleted: false, status: 'enabled'
    })) return asgError(res, 403, 'This assignment is not enabled for your batch.');
    const qDocs = await AssignmentQns.find({ tenantId, isdeleted: false, testId: assignment.testId }).sort({ sortOrder: 1 }).lean();
    const priorAttempts = await AssignmentResult.countDocuments({
      tenantId, admissionNo: req.webExamStudent.admissionNo, testId: assignment.testId, isdeleted: false
    });
    return res.json({
      status: true,
      data: {
        testId: assignment.testId,
        testNo: assignment.testNo ?? null,
        testName: assignment.testName || assignment.testCode || assignment.testId,
        assignmentId: String(assignment._id),
        subjectId: String(subjectDoc._id),
        subjectName: subjectDoc.subjectName,
        classNo: assignment.classNo,
        duration: assignment.duration || 30,
        nextAttemptNo: priorAttempts + 1,
        questions: qDocs
      }
    });
  } catch (err) {
    return next(err);
  }
});

routes.post('/assignments/result/submit', async (req, res, next) => {
  try {
    const tenantId = req.webExamStudent.tenantId;
    const admissionNo = req.webExamStudent.admissionNo;
    const studentId = req.webExamStudent.studentId || null;
    const batchId = req.body.batchId ? await resolveBatchId(tenantId, req.body.batchId) : null;
    const testId = String(req.body?.testId || '').trim();
    const rawSubjectId = String(req.body?.subjectId || '').trim();
    const classNo = Number(req.body?.classNo || req.webExamStudent.classNo || 0);
    const numberOfReattempts = Math.max(1, Math.trunc(Number(req.body?.numberOfReattempts || 1)));

    if (!testId || !classNo || !isValidObjId(rawSubjectId)) {
      return asgError(res, 400, 'testId, classNo, and a valid subjectId are required.');
    }
    const subjectObjId = new mongoose.Types.ObjectId(rawSubjectId);
    const assignment = await Assignment.findOne({
      tenantId, isdeleted: false, classNo, subjectId: subjectObjId, testId
    }).lean();
    if (!assignment) return asgError(res, 404, 'Assignment not found.');

    const incomingAnswers = Array.isArray(req.body?.answers) ? req.body.answers : [];
    if (!incomingAnswers.length || incomingAnswers.length > 500) {
      return asgError(res, 400, 'answers[] is missing or exceeds limit.');
    }

    const answerList = [];
    const seen = new Set();
    for (const a of incomingAnswers) {
      const qid = String(a?.questionId || '').trim();
      if (!qid || seen.has(qid)) continue;
      seen.add(qid);
      const raw = a?.answerRaw;
      const normalizedRaw = Array.isArray(raw) ? raw.map((x) => String(x).trim()).filter(Boolean).join(';') : (raw == null ? '' : String(raw));
      if (normalizedRaw.length > 20_000) return asgError(res, 400, 'An answer exceeds the allowed length.');
      answerList.push({ questionId: qid, answerRaw: normalizedRaw });
    }
    if (!answerList.length) return asgError(res, 400, 'No valid answers supplied.');

    const submissionHash = createHash('sha256').update(JSON.stringify(answerList)).digest('hex');
    const existing = await AssignmentResult.findOne({
      tenantId, admissionNo, testId, numberOfReattempts, isdeleted: false
    }).lean();

    const toReceipt = (doc) => ({
      assignmentResultId: String(doc._id),
      testId: doc.testId,
      numberOfReattempts: doc.numberOfReattempts,
      obtainedMarks: doc.obtainedMarks,
      totalMarks: doc.totalMarks,
      correctCount: doc.correctCount,
      wrongCount: doc.wrongCount,
      skippedCount: doc.skippedCount,
      cgpa: doc.cgpa,
      completedAt: doc.completedAt
    });

    if (existing) {
      const existingHash = createHash('sha256').update(JSON.stringify(
        (existing.answers || []).map((a) => ({
          questionId: String(a.questionId || '').trim(),
          answerRaw: a.isSkipped || a.answerRaw == null ? '' : (Array.isArray(a.answerRaw) ? a.answerRaw.join(';') : String(a.answerRaw))
        }))
      )).digest('hex');
      if (existingHash === submissionHash) {
        return res.json({ status: true, message: 'Test result already recorded', data: toReceipt(existing) });
      }
      return asgError(res, 409, 'A different submission already exists for this attempt.', 'DIFFERENT_RESULT');
    }

    if (!batchId || String(assignment.status).toLowerCase() !== 'active' || !await BatchAssignEnable.exists({
      tenantId, batchId, subjectId: String(subjectObjId), testId, isdeleted: false, status: 'enabled'
    })) return asgError(res, 403, 'This assignment is no longer enabled. Your saved copy has been kept.');
    const previous = await AssignmentResult.countDocuments({ tenantId, admissionNo, testId, isdeleted: false });
    if (numberOfReattempts !== previous + 1)
      return asgError(res, 409, 'Assignment attempt number changed. Check your previous results.');
    const questions = await AssignmentQns.find(
      { tenantId, testId, isdeleted: false },
      { _id: 0, questionId: 1, questionType: 1, positiveMarks: 1, negativeMarks: 1, questionOptions: 1, hasPartialMarking: 1, numericMin: 1, numericMax: 1, correctAnswer: 1 }
    ).lean();
    const qById = new Map(questions.map((q) => [String(q.questionId || '').trim(), q]));
    if (answerList.length !== incomingAnswers.length || answerList.length !== qById.size ||
        answerList.some(a => !qById.has(a.questionId)))
      return asgError(res, 422, 'Saved answers do not match the assigned question paper.');
    const totalPossible = questions.reduce((s, q) => s + (Number(q.positiveMarks) || 0), 0);

    const evaluated = [];
    for (const a of answerList) {
      const q = qById.get(a.questionId);
      const isSkipped = a.answerRaw.trim() === '';
      const pos = Number(q?.positiveMarks) || 0;
      const neg = Number(q?.negativeMarks) || 0;
      let isCorrect = null;
      let correctAnswerRaw = null;
      let marksAwarded = 0;
      if (q && !isSkipped) {
        const qt = String(q.questionType || '').toLowerCase();
        const hasCorrect = q.correctAnswer != null && String(q.correctAnswer).trim() !== ''
          || (Array.isArray(q.questionOptions) && q.questionOptions.some((o) => o?.isCorrect));
        if ((qt === 'short_answer' || qt === 'subjective') && !hasCorrect) {
          isCorrect = null;
          marksAwarded = 0;
        } else {
          const ev = evalWebAnswer(q, a.answerRaw);
          isCorrect = ev.isCorrect;
          correctAnswerRaw = ev.correctAnswerRaw ?? null;
          marksAwarded = ev.marksAwarded;
        }
      }
      evaluated.push({
        questionId: a.questionId,
        answerRaw: isSkipped ? null : a.answerRaw,
        isCorrect,
        isSkipped,
        positiveMarks: pos,
        negativeMarks: neg,
        marksAwarded,
        correctAnswerRaw
      });
    }

    const completedAt = Date.now();
    const startedAt = Number(req.body?.startedAt) || completedAt;
    let doc;
    try {
      doc = await AssignmentResult.create({
        tenantId,
        admissionNo,
        studentId,
        batchId: batchId || null,
        classNo,
        subjectId: subjectObjId,
        topicId: String(assignment.topicId || '').trim(),
        subTopicId: String(assignment.subTopicId || '').trim(),
        categoryId: String(assignment.categoryId || '').trim(),
        subCategoryId: String(assignment.subCategoryId || '').trim(),
        testId: String(assignment.testId || '').trim(),
        testNo: String(assignment.testNo || ''),
        testCode: String(assignment.testCode || ''),
        assignmentId: assignment._id,
        numberOfReattempts,
        startedAt,
        completedAt,
        totalQuestions: evaluated.length,
        totalMarks: totalPossible,
        answers: evaluated,
        status: 'completed',
        createdBy: studentId,
        updatedBy: studentId
      });
    } catch (err) {
      if (err?.code === 11000) {
        const dupe = await AssignmentResult.findOne({ tenantId, admissionNo, testId, numberOfReattempts, isdeleted: false }).lean();
        if (dupe) {
          const dupeHash = createHash('sha256').update(JSON.stringify(
            (dupe.answers || []).map((a) => ({
              questionId: String(a.questionId || '').trim(),
              answerRaw: a.isSkipped || a.answerRaw == null ? '' : (Array.isArray(a.answerRaw) ? a.answerRaw.join(';') : String(a.answerRaw))
            }))
          )).digest('hex');
          if (dupeHash === submissionHash) {
            return res.json({ status: true, message: 'Test result already recorded', data: toReceipt(dupe) });
          }
          return asgError(res, 409, 'A different submission already exists for this attempt.', 'DIFFERENT_RESULT');
        }
      }
      throw err;
    }

    if (batchId) {
      const cgpa = doc.cgpa;
      await BatchAssignEnable.updateOne(
        { tenantId, batchId, subjectId: subjectObjId, testId, isdeleted: false, students: { $exists: false } },
        { $set: { students: [] } }
      );
      const upd = await BatchAssignEnable.updateOne(
        { tenantId, batchId, subjectId: subjectObjId, testId, isdeleted: false },
        {
          $set: {
            'students.$[st].status': 'COMPLETED',
            'students.$[st].completedAt': completedAt,
            'students.$[st].startedAt': startedAt,
            'students.$[st].cgpa': cgpa,
            'students.$[st].numberOfAttempts': numberOfReattempts
          }
        },
        { arrayFilters: [{ 'st.admissionNo': admissionNo }] }
      );
      if (!upd?.modifiedCount) {
        const bt = await BatchAssignEnable.findOne({ tenantId, batchId, subjectId: subjectObjId, testId, isdeleted: false }, { enabledAt: 1 }).lean();
        await BatchAssignEnable.updateOne(
          { tenantId, batchId, subjectId: subjectObjId, testId, isdeleted: false, 'students.admissionNo': { $ne: admissionNo } },
          {
            $push: {
              students: {
                admissionNo, studentId, status: 'COMPLETED',
                assignedAt: Number(bt?.enabledAt) || Date.now(),
                startedAt, completedAt, numberOfAttempts: numberOfReattempts, cgpa
              }
            }
          }
        );
      }
    }

    syncOnAssignmentSubmit({ webSubmission: true, tenantId, admissionNo, studentId, batchId, subjectId: String(subjectObjId) }).catch((e) => {
      logger.error('[WebAssignment] PerfSync error', { error: e?.message });
    });

    return res.json({ status: true, message: 'Test result submitted', data: toReceipt(doc) });
  } catch (err) {
    return next(err);
  }
});

routes.post('/assignments/result/list', async (req, res, next) => {
  try {
    const query = {
      tenantId: req.webExamStudent.tenantId,
      admissionNo: req.webExamStudent.admissionNo,
      isdeleted: false,
      ...(req.body?.testId ? { testId: String(req.body.testId).trim() } : {})
    };
    const rows = await AssignmentResult.find(query).sort({ completedAt: -1 }).limit(100).lean();
    return res.json({ status: true, data: rows, count: rows.length });
  } catch (err) {
    return next(err);
  }
});

routes.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  logger.error('Web exam request failed', { path: req.path, name: err?.name, code: err?.code });
  return error(res, 503, 'The web exam server could not complete this request. Please retry.');
});

export default routes;
