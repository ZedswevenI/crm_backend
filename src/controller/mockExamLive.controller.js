import { createHash } from 'node:crypto';
import MockExamLiveSession from '../models/mockExamLiveSession.model.js';
import MockExam from '../models/mockExam.model.js';
import Batch from '../models/batch.model.js';
import WebExamAttempt from '../models/webExamAttempt.model.js';
import { validateWebSession } from '../helpers/webSession.helper.js';

const pickTid = (req) =>
  String(req.user?.tenantId || req.body?.tenantId || req.body?.entiId || '').trim();

const safeTrim = (v) => (v == null ? '' : String(v).trim());

const webAttemptIdFor = (tenantId, examId, admissionNo) =>
  createHash('sha256').update(JSON.stringify([tenantId, examId, admissionNo])).digest('hex');

const TIMER_FREEZE_CATEGORIES = new Set([
  'technical', 'computer_shutdown', 'electricity', 'network', 'administrative'
]);

const applyWebTelemetry = (target, body, includeTiming = false) => {
  if (!body || body.deviceType !== 'web') return;
  if (body.localDraftVersion != null && Number.isFinite(Number(body.localDraftVersion))) {
    target.localDraftVersion = Number(body.localDraftVersion);
  }
  if (body._webConfirmedDraftVersion != null && Number.isFinite(Number(body._webConfirmedDraftVersion))) {
    target.confirmedDraftVersion = Number(body._webConfirmedDraftVersion);
  } else if (body.confirmedDraftVersion != null && Number.isFinite(Number(body.confirmedDraftVersion))) {
    target.confirmedDraftVersion = Number(body.confirmedDraftVersion);
  }
  if (body.pendingChanges != null && Number.isFinite(Number(body.pendingChanges))) {
    target.pendingChanges = Math.max(0, Number(body.pendingChanges));
  }
  if (typeof body.draftConflict === 'boolean') target.draftConflict = body.draftConflict;
  if (typeof body.localSaveError === 'boolean') target.localSaveError = body.localSaveError;
  if (typeof body.storageErrorType === 'string') target.storageErrorType = body.storageErrorType.slice(0, 80);
  if (body.lastLocalSaveAt != null && Number.isFinite(Number(body.lastLocalSaveAt))) {
    target.lastLocalSaveAt = Number(body.lastLocalSaveAt);
  }
  if (body._webLastServerSaveAt != null && Number.isFinite(Number(body._webLastServerSaveAt))) {
    target.lastServerSaveAt = Number(body._webLastServerSaveAt);
  }
  if (typeof body.pendingSubmission === 'boolean') target.pendingSubmission = body.pendingSubmission;
  if (typeof body.submissionStatus === 'string') target.submissionStatus = body.submissionStatus.slice(0, 40);
  if (!includeTiming) return;
  if (body._webEffectiveDeadline != null) target.effectiveDeadline = Number(body._webEffectiveDeadline);
  if (body._webOriginalDeadline != null) target.originalDeadline = Number(body._webOriginalDeadline);
  if (body._webApprovedExtraTime != null) target.approvedExtraTime = Number(body._webApprovedExtraTime);
  if (body._webTotalPaused != null) target.totalApprovedPausedDuration = Number(body._webTotalPaused);
  if (body._webTimingRevision != null) target.timingRevision = Number(body._webTimingRevision);
  if (typeof body._webRecoveryStatus === 'string') target.recoveryStatus = body._webRecoveryStatus;
};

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
      const payload = {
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
      };
      if (req.webExamAttempt) applyWebTelemetry(payload, req.body, true);
      const created = await MockExamLiveSession.create(payload);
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
    if (req.webExamAttempt) {
      applyWebTelemetry(existing, req.body);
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
          ...(req.webExamAttempt ? { effectiveDeadline: req.webExamAttempt.deadline } : {}),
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

    const webSessions = sessions.filter((s) => s.deviceType === 'web');
    const attemptIds = webSessions.map((s) => webAttemptIdFor(tenantId, s.examId, s.admissionNo));
    const attempts = attemptIds.length ? await WebExamAttempt.find({ _id: { $in: attemptIds } }, {
      deadline: 1, originalDeadline: 1, approvedExtraTime: 1, totalApprovedPausedDuration: 1,
      pauseStartedAt: 1, pauseFreezesTimer: 1, timingRevision: 1, lastServerSaveAt: 1, finalized: 1, recoveryStatus: 1,
    }).lean() : [];
    const attemptsById = new Map(attempts.map((a) => [String(a._id), a]));
    const enrichedSessions = sessions.map((s) => {
      const att = s.deviceType === 'web' ? attemptsById.get(webAttemptIdFor(tenantId, s.examId, s.admissionNo)) : null;
      const ex = examMap.get(safeTrim(s.examId));
      const bt = batchMap.get(safeTrim(s.batchCode));
      return {
        ...s,
        examName: ex?.examName || s.examName || null,
        examCode: ex?.examCode || s.examCode || null,
        batchName: bt?.batchName || s.batchName || null,
        ...(att ? {
          effectiveDeadline: att.deadline, originalDeadline: att.originalDeadline ?? att.deadline,
          approvedExtraTime: att.approvedExtraTime || 0, totalApprovedPausedDuration: att.totalApprovedPausedDuration || 0,
          pauseStartedAt: att.pauseStartedAt || null, pauseFreezesTimer: !!att.pauseFreezesTimer,
          timingRevision: att.timingRevision || 0, lastServerSaveAt: att.lastServerSaveAt || null,
          finalized: !!att.finalized, recoveryStatus: att.recoveryStatus || 'none',
        } : {}),
      };
    });

    const summary = {
      total: enrichedSessions.length,
      writing: enrichedSessions.filter((s) => s.status === 'writing').length,
      offline: enrichedSessions.filter((s) => ['writing', 'paused'].includes(s.status) && Date.now() - s.lastHeartbeatAt > 90_000).length,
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

    if (existing.deviceType === 'web' && req.authorizeWebControl) {
      let authorized = false;
      await req.authorizeWebControl(req, res, (err) => {
        if (err) throw err;
        authorized = true;
      });
      if (!authorized) return;
    }
    const identity = { tenantId, examId, admissionNo };
    let doc;
    if (existing.deviceType === 'web' && (action === 'pause' || action === 'resume')) {
      doc = await WebExamAttempt.db.transaction(async (session) => {
        const liveFilter = { ...identity, deviceType: 'web', status: { $nin: ['completed', 'force_submit'] } };
        const live = await MockExamLiveSession.findOne(liveFilter).session(session).lean();
        const attemptId = webAttemptIdFor(tenantId, examId, admissionNo);
        const attempt = await WebExamAttempt.findOne({ _id: attemptId, finalized: { $ne: true } }).session(session).lean();
        if (!live || !attempt) return null;
        const at = Date.now();
        const category = safeTrim(req.body?.pauseCategory) || 'technical';
        const freezesTimer = typeof req.body?.freezeTimer === 'boolean'
          ? req.body.freezeTimer
          : TIMER_FREEZE_CATEGORIES.has(category);
        const isPausing = action === 'pause';
        if (isPausing && !attempt.pauseStartedAt && at >= attempt.deadline) return null;
        // Repeated commands leave both the timing ledger and the live state unchanged.
        if ((isPausing && attempt.pauseStartedAt) ||
            (!isPausing && !attempt.pauseStartedAt && live.status !== 'paused')) return live;

        const pausedMs = !isPausing && attempt.pauseStartedAt && attempt.pauseFreezesTimer
          ? Math.max(0, at - attempt.pauseStartedAt) : 0;
        const deadline = attempt.deadline + pausedMs;
        const timingRevision = (attempt.timingRevision || 0) + 1;
        const pauseStartedAt = isPausing ? at : null;
        await WebExamAttempt.updateOne({ _id: attemptId }, {
          $set: {
            pauseStartedAt, pauseFreezesTimer: isPausing && freezesTimer,
            pauseReason: isPausing ? update.pauseReason : '', deadline,
            uploadUntil: (attempt.uploadUntil ?? attempt.deadline) + pausedMs, timingRevision,
          },
          $inc: { totalApprovedPausedDuration: pausedMs },
          $push: { interruptionHistory: {
            type: action, reason: isPausing ? update.pauseReason : 'Resumed by invigilator',
            pauseCategory: isPausing ? category : '', freezesTimer: isPausing ? freezesTimer : !!attempt.pauseFreezesTimer,
            previousDeadline: attempt.deadline, newDeadline: deadline, msAdded: pausedMs,
            minutesAdded: pausedMs / 60_000,
            actorId: safeTrim(req.user?._id || req.user?.userId) || null, at,
          } },
        }, { session });
        return MockExamLiveSession.findOneAndUpdate(liveFilter, { $set: {
          ...update, ...(isPausing ? { pausedAt: at } : { resumedAt: at }),
          effectiveDeadline: deadline, remainingSeconds: Math.max(0, Math.ceil((deadline - at) / 1000)),
          timingRevision,
        } }, { session, new: true }).lean();
      });
      if (!doc) return res.status(409).json({ status: false, message: 'This web attempt is no longer available for that action.' });
    } else {
      doc = await MockExamLiveSession.findOneAndUpdate(identity, { $set: update }, { new: true }).lean();
    }

    return res.status(200).json({ status: true, message: `Session updated (${action})`, data: doc });
  } catch (err) {
    return next(err);
  }
};

const extendWebTime = async (req, res, next) => {
  try {
    const tenantId = pickTid(req);
    const examId = safeTrim(req.body?.examId);
    const minutes = Number(req.body?.minutes);
    const reason = safeTrim(req.body?.reason);
    const operationId = safeTrim(req.body?.operationId);
    const isRecovery = req.body?.technicalRecovery === true;
    const scope = safeTrim(req.body?.scope) || 'selected'; // 'single' | 'selected' | 'all_active_web'
    const admissionNos = Array.isArray(req.body?.admissionNos)
      ? req.body.admissionNos.map((x) => safeTrim(x)).filter(Boolean)
      : (safeTrim(req.body?.admissionNo) ? [safeTrim(req.body.admissionNo)] : []);

    if (!tenantId || !examId) {
      return res.status(400).json({ status: false, message: 'tenantId and examId are required' });
    }
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 180) {
      return res.status(400).json({ status: false, message: 'minutes must be between 1 and 180' });
    }
    if (!reason) {
      return res.status(400).json({ status: false, message: 'Reason is required for time extensions' });
    }
    if (isRecovery && (scope !== 'single' || admissionNos.length !== 1)) {
      return res.status(400).json({ status: false, message: 'Approve recovery for one student at a time' });
    }
    if (!operationId || operationId.length > 120) {
      return res.status(400).json({ status: false, message: 'Unique operationId is required' });
    }

    const sessionFilter = {
      tenantId,
      examId,
      deviceType: 'web',
      status: { $in: ['writing', 'paused'] },
      ...(scope === 'all_active_web' ? {} : { admissionNo: { $in: admissionNos } }),
    };

    const sessions = await MockExamLiveSession.find(sessionFilter, { admissionNo: 1, studentName: 1 }).lean();
    if (!sessions.length) {
      return res.status(404).json({ status: false, message: 'No eligible active web sessions found' });
    }

    const msAdded = Math.round(minutes * 60_000);
    const actorId = String(req.user?._id || req.user?.userId || '').trim() || null;

    let updated = 0;
    let skippedDuplicate = 0;
    let skippedFinalized = 0;
    const results = [];

    for (const s of sessions) {
      const attemptId = webAttemptIdFor(tenantId, examId, s.admissionNo);
      const outcome = await WebExamAttempt.db.transaction(async (session) => {
        const attempt = await WebExamAttempt.findById(attemptId).session(session).lean();
        if ((attempt?.timingOperationIds || []).includes(operationId)) return 'duplicate';
        const at = Date.now();
        const frozen = attempt?.pauseFreezesTimer && attempt.pauseStartedAt > 0 && attempt.pauseStartedAt < attempt.deadline;
        if (!attempt || attempt.finalized || (!frozen && at > (attempt.uploadUntil ?? attempt.deadline)) || (isRecovery && frozen)) return null;
        if (!await MockExam.exists({ tenantId, examId, isdeleted: false, status: { $in: ['published', 'live'] } }).session(session)) return null;
        const liveFilter = { ...sessionFilter, admissionNo: s.admissionNo };
        if (!await MockExamLiveSession.exists(liveFilter).session(session)) return null;

        const recoveryBase = isRecovery ? Math.max(at, attempt.deadline) : attempt.deadline;
        const newDeadline = recoveryBase + msAdded;
        const appliedMs = newDeadline - attempt.deadline;
        const newUploadUntil = (attempt.uploadUntil ?? attempt.deadline) + appliedMs;
        const timingRevision = (attempt.timingRevision || 0) + 1;
        const approvedExtraTime = (attempt.approvedExtraTime || 0) + appliedMs;
        await WebExamAttempt.updateOne({ _id: attemptId }, {
          $set: { deadline: newDeadline, uploadUntil: newUploadUntil, approvedExtraTime, timingRevision,
            ...(isRecovery ? { recoveryStatus: 'approved' } : {}) },
          $addToSet: { timingOperationIds: operationId },
          $push: { interruptionHistory: {
            type: isRecovery ? 'recovery' : 'extend', reason, minutesAdded: minutes, msAdded: appliedMs,
            previousDeadline: attempt.deadline, newDeadline, actorId, operationId, at,
          } },
        }, { session });
        await MockExamLiveSession.updateOne(liveFilter, { $set: {
          effectiveDeadline: newDeadline,
          remainingSeconds: Math.max(0, Math.ceil((newDeadline - (frozen ? attempt.pauseStartedAt : at)) / 1000)),
          approvedExtraTime, timingRevision,
        } }, { session });
        return { admissionNo: s.admissionNo, previousDeadline: attempt.deadline, newDeadline };
      });
      if (outcome === 'duplicate') skippedDuplicate++;
      else if (!outcome) skippedFinalized++;
      else {
        updated++;
        results.push(outcome);
      }
    }

    return res.status(200).json({
      status: true,
      message: `Extended ${updated} active web attempt(s) by ${minutes} minute(s)`,
      data: {
        examId,
        operationId,
        minutes,
        updated,
        skippedDuplicate,
        skippedFinalized,
        results,
      },
    });
  } catch (err) {
    return next(err);
  }
};

const getWebTimingHistory = async (req, res, next) => {
  try {
    const tenantId = pickTid(req);
    const examId = safeTrim(req.body?.examId);
    const admissionNo = safeTrim(req.body?.admissionNo);
    if (!tenantId || !examId || !admissionNo) {
      return res.status(400).json({ status: false, message: 'tenantId, examId and admissionNo are required' });
    }
    const attemptId = webAttemptIdFor(tenantId, examId, admissionNo);
    const attempt = await WebExamAttempt.findById(attemptId, {
      _id: 1, startedAt: 1, deadline: 1, originalDeadline: 1, uploadUntil: 1,
      approvedExtraTime: 1, totalApprovedPausedDuration: 1, timingRevision: 1,
      pauseStartedAt: 1, pauseFreezesTimer: 1, pauseReason: 1, interruptionHistory: 1
    }).lean();
    if (!attempt) {
      return res.status(404).json({ status: false, message: 'Web attempt not found' });
    }
    return res.status(200).json({ status: true, data: attempt });
  } catch (err) {
    return next(err);
  }
};

export default {
  heartbeat,
  pauseFromClient,
  listLiveSessions,
  controlLiveSession,
  extendWebTime,
  getWebTimingHistory,
};
