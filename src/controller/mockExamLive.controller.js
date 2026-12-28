import MockExamLiveSession from '../models/mockExamLiveSession.model.js';
import MockExam from '../models/mockExam.model.js';
import Batch from '../models/batch.model.js';
import { validateWebSession } from '../helpers/webSession.helper.js';

const pickTid = (req) =>
  String(req.user?.tenantId || req.body?.tenantId || req.body?.entiId || '').trim();

const safeTrim = (v) => (v == null ? '' : String(v).trim());

const heartbeat = async (req, res, next) => {
  try {
    if (!(await validateWebSession(req, res))) return;
    const tenantId = safeTrim(req.body?.tenantId || req.body?.entiId);
    const examId = safeTrim(req.body?.examId);
    const admissionNo = safeTrim(req.body?.admissionNo);
    if (!tenantId || !examId || !admissionNo) {
      return res.status(400).json({ status: false, message: 'tenantId, examId, admissionNo are required' });
    }

    const now = Date.now();
    const existing = await MockExamLiveSession.findOne({ tenantId, examId, admissionNo });

    if (!existing) {
      const created = await MockExamLiveSession.create({
        tenantId,
        examId,
        admissionNo,
        studentId: safeTrim(req.body?.studentId) || null,
        studentName: safeTrim(req.body?.studentName),
        batchCode: safeTrim(req.body?.batchCode),
        deviceType: req.body?.deviceType === 'tab' ? 'tab' : 'web',
        status: 'writing',
        malpracticeCount: Number(req.body?.malpracticeCount || 0),
        remainingSeconds: Number(req.body?.remainingSeconds || 0),
        answeredCount: Number(req.body?.answeredCount || 0),
        totalQuestions: Number(req.body?.totalQuestions || 0),
        startedAt: Number(req.body?.startedAt || now),
        lastHeartbeatAt: now,
      });
      return res.status(200).json({ status: true, data: created });
    }

    // Do not overwrite 'paused', 'force_submit', or 'completed' from a normal heartbeat
    existing.lastHeartbeatAt = now;
    const isTerminal = existing.status === 'force_submit' || existing.status === 'completed';
    if (!isTerminal && existing.status !== 'paused') {
      if (req.body?.remainingSeconds != null) existing.remainingSeconds = Number(req.body.remainingSeconds);
      if (req.body?.answeredCount != null) existing.answeredCount = Number(req.body.answeredCount);
      if (req.body?.totalQuestions != null) existing.totalQuestions = Number(req.body.totalQuestions);
    }
    if (req.body?.malpracticeCount != null) {
      existing.malpracticeCount = Math.max(existing.malpracticeCount, Number(req.body.malpracticeCount));
    }
    if (req.body?.completed === true && existing.status !== 'paused') {
      existing.status = 'completed';
    }
    await existing.save();

    return res.status(200).json({ status: true, data: existing });
  } catch (err) {
    return next(err);
  }
};

const pauseFromClient = async (req, res, next) => {
  try {
    if (!(await validateWebSession(req, res))) return;
    const tenantId = safeTrim(req.body?.tenantId || req.body?.entiId);
    const examId = safeTrim(req.body?.examId);
    const admissionNo = safeTrim(req.body?.admissionNo);
    if (!tenantId || !examId || !admissionNo) {
      return res.status(400).json({ status: false, message: 'tenantId, examId, admissionNo are required' });
    }

    const existing = await MockExamLiveSession.findOne({ tenantId, examId, admissionNo });
    if (existing && (existing.status === 'force_submit' || existing.status === 'completed')) {
      return res.status(200).json({ status: true, data: existing });
    }
    const clientPausedAt = req.webExamAttempt ? Number(req.body?.pausedAt || 0) : 0;
    if (existing && clientPausedAt > 0 && existing.resumedAt && clientPausedAt < Number(existing.resumedAt)) {
      return res.status(200).json({ status: true, data: existing });
    }
    const now = Date.now();
    const doc = await MockExamLiveSession.findOneAndUpdate(
      { tenantId, examId, admissionNo },
      {
        $set: {
          studentId: safeTrim(req.body?.studentId) || null,
          studentName: safeTrim(req.body?.studentName),
          batchCode: safeTrim(req.body?.batchCode),
          deviceType: 'web',
          status: 'paused',
          pauseReason: safeTrim(req.body?.reason) || 'Malpractice: left exam screen twice',
          malpracticeCount: Number(req.body?.malpracticeCount || 2),
          remainingSeconds: Number(req.body?.remainingSeconds || 0),
          answeredCount: Number(req.body?.answeredCount || 0),
          totalQuestions: Number(req.body?.totalQuestions || 0),
          pausedAt: now,
          lastHeartbeatAt: now,
        },
      },
      { upsert: true, new: true }
    );

    return res.status(200).json({ status: true, data: doc });
  } catch (err) {
    return next(err);
  }
};

const listLiveSessions = async (req, res, next) => {
  try {
    const tenantId = pickTid(req);
    const examId = safeTrim(req.body?.examId);
    if (!tenantId) {
      return res.status(400).json({ status: false, message: 'tenantId is required' });
    }

    const filter = { tenantId, ...(examId ? { examId } : {}) };
    const sessions = await MockExamLiveSession.find(filter)
      .sort({ status: 1, lastHeartbeatAt: -1 })
      .lean();

    const examIds = [...new Set(sessions.map((s) => safeTrim(s.examId)).filter(Boolean))];
    const batchCodes = [...new Set(sessions.map((s) => safeTrim(s.batchCode)).filter(Boolean))];

    const [exams, batches] = await Promise.all([
      examIds.length
        ? MockExam.find({ tenantId, examId: { $in: examIds } }, { examId: 1, examCode: 1, examName: 1 }).lean()
        : [],
      batchCodes.length
        ? Batch.find(
            { tenantId, $or: [{ batchCode: { $in: batchCodes } }, { batchId: { $in: batchCodes } }] },
            { batchId: 1, batchCode: 1, batchName: 1 }
          ).lean()
        : [],
    ]);

    const examMap = new Map(exams.map((e) => [safeTrim(e.examId), e]));
    const batchMap = new Map();
    for (const b of batches) {
      if (b.batchCode) batchMap.set(safeTrim(b.batchCode), b);
      if (b.batchId) batchMap.set(safeTrim(b.batchId), b);
    }

    const enrichedSessions = sessions.map((s) => {
      const ex = examMap.get(safeTrim(s.examId));
      const bt = batchMap.get(safeTrim(s.batchCode));
      return {
        ...s,
        examName: ex?.examName || s.examName || null,
        examCode: ex?.examCode || s.examCode || null,
        batchName: bt?.batchName || s.batchName || null,
      };
    });

    const summary = {
      total: enrichedSessions.length,
      writing: enrichedSessions.filter((s) => s.status === 'writing').length,
      paused: enrichedSessions.filter((s) => s.status === 'paused').length,
      forceSubmit: enrichedSessions.filter((s) => s.status === 'force_submit').length,
      completed: enrichedSessions.filter((s) => s.status === 'completed').length,
    };

    return res.status(200).json({ status: true, data: { sessions: enrichedSessions, summary } });
  } catch (err) {
    return next(err);
  }
};

const controlLiveSession = async (req, res, next) => {
  try {
    const tenantId = pickTid(req);
    const examId = safeTrim(req.body?.examId);
    const admissionNo = safeTrim(req.body?.admissionNo);
    const action = safeTrim(req.body?.action); // 'pause' | 'resume' | 'force_submit'

    if (!tenantId || !examId || !admissionNo || !['pause', 'resume', 'force_submit'].includes(action)) {
      return res.status(400).json({
        status: false,
        message: 'tenantId, examId, admissionNo and valid action (pause, resume, force_submit) are required',
      });
    }

    const now = Date.now();
    const update = {};
    if (action === 'pause') {
      update.status = 'paused';
      update.pauseReason = safeTrim(req.body?.reason) || 'Paused by invigilator';
      update.pausedAt = now;
    } else if (action === 'resume') {
      update.status = 'writing';
      update.pauseReason = '';
      update.resumedAt = now;
    } else if (action === 'force_submit') {
      update.status = 'force_submit';
    }

    const existing = await MockExamLiveSession.findOne({ tenantId, examId, admissionNo }).lean();
    if (!existing) {
      return res.status(404).json({ status: false, message: 'Live session not found for this student' });
    }
    if (existing.status === 'completed') {
      return res.status(409).json({ status: false, message: 'Cannot modify a completed exam session' });
    }

    const doc = await MockExamLiveSession.findOneAndUpdate(
      { tenantId, examId, admissionNo },
      { $set: update },
      { new: true }
    ).lean();

    return res.status(200).json({ status: true, message: `Session updated (${action})`, data: doc });
  } catch (err) {
    return next(err);
  }
};

export default {
  heartbeat,
  pauseFromClient,
  listLiveSessions,
  controlLiveSession,
};
