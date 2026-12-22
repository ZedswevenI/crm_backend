import MockExamLiveSession from '../models/mockExamLiveSession.model.js';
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
    if (req.body?.remainingSeconds != null) existing.remainingSeconds = Number(req.body.remainingSeconds);
    if (req.body?.answeredCount != null) existing.answeredCount = Number(req.body.answeredCount);
    if (req.body?.totalQuestions != null) existing.totalQuestions = Number(req.body.totalQuestions);
    if (req.body?.malpracticeCount != null) {
      existing.malpracticeCount = Math.max(existing.malpracticeCount, Number(req.body.malpracticeCount));
    }
    if (req.body?.completed === true) {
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

    const summary = {
      total: sessions.length,
      writing: sessions.filter((s) => s.status === 'writing').length,
      paused: sessions.filter((s) => s.status === 'paused').length,
      forceSubmit: sessions.filter((s) => s.status === 'force_submit').length,
      completed: sessions.filter((s) => s.status === 'completed').length,
    };

    return res.status(200).json({ status: true, data: { sessions, summary } });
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
    const update = { lastHeartbeatAt: now };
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

    const doc = await MockExamLiveSession.findOneAndUpdate(
      { tenantId, examId, admissionNo },
      { $set: update },
      { new: true }
    ).lean();

    if (!doc) {
      return res.status(404).json({ status: false, message: 'Live session not found for this student' });
    }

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
