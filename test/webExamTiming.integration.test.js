import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import mongoose from 'mongoose';
import exams from '../src/controller/mockExam.controller.js';
import live from '../src/controller/mockExamLive.controller.js';
import Exam from '../src/models/mockExam.model.js';
import Attempt from '../src/models/webExamAttempt.model.js';
import Live from '../src/models/mockExamLiveSession.model.js';
import { requirePermission } from '../src/middlewares/permission.js';
import { setUserAccess } from '../src/services/permissionCache.service.js';

const port = Number(process.env.Z7I_TEST_MONGO_PORT);

test('web timing and publication use consistent state in MongoDB', { skip: !port }, async t => {
  const uri = `mongodb://127.0.0.1:${port}/z7i_p0_fixture?directConnection=true`;
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  t.after(() => mongoose.disconnect());
  const tenantId = new mongoose.Types.ObjectId().toString();
  const examId = 'timing-fixture';
  const admissionNo = 'web-student';
  const identity = { tenantId, examId, admissionNo };
  const _id = createHash('sha256').update(JSON.stringify([tenantId, examId, admissionNo])).digest('hex');
  const now = Date.now();
  const deadline = now - 1000;
  const collection = Exam.collection;
  await collection.insertOne({ tenantId, examId, isdeleted: false, status: 'published', autoPublishAt: now - 5000 });
  await Attempt.create({
    _id, tenantId, examId, startedAt: now - 120_000, deadline, uploadUntil: deadline - 1,
    pauseStartedAt: now - 10_000, pauseFreezesTimer: true
  });
  await Live.collection.insertMany([
    { ...identity, deviceType: 'web', status: 'paused' },
    { ...identity, admissionNo: 'tablet-student', deviceType: 'tab', status: 'writing' }
  ]);

  async function call(handler, input = {}, staff) {
    const res = {
      code: 200, status(code) { this.code = code; return this; },
      json(body) { this.body = body; return { code: this.code, body }; }
    };
    const response = await handler({
      body: { ...identity, ...input },
      ...(staff ? { user: { userId: staff, tenantId }, authorizeWebControl: requirePermission('exam:edit') } : {})
    }, res, err => { throw err; });
    return response ?? { code: res.code, body: res.body };
  }
  const viewOnly = 'view-only-' + tenantId;
  setUserAccess(viewOnly, { isAdmin: false, permissions: ['exam:view'] });
  assert.equal((await call(live.controlLiveSession, { action: 'resume' }, viewOnly)).code, 403);
  assert.equal((await Live.findOne(identity).lean()).status, 'paused');
  assert.equal((await call(exams.publishResult)).code, 409);
  assert.deepEqual((await call(exams.checkAndAutoPublish)).body.skippedExtended, [examId]);
  assert.equal((await collection.findOne({ tenantId, examId })).status, 'published');

  const change = operationId => call(live.extendWebTime, { operationId, minutes: 1, reason: 'Fixture', scope: 'all_active_web' });
  const outcomes = await Promise.all([
    change('a'), change('b'), change('a'),
    call(live.controlLiveSession, { action: 'resume' }),
    call(live.controlLiveSession, { action: 'resume' })
  ]);
  assert.ok(outcomes.every(response => response.code === 200));
  assert.equal(outcomes.slice(0, 3).reduce((count, response) => count + response.body.data.updated, 0), 2);
  const attempt = await Attempt.findById(_id).lean();
  assert.equal(attempt.approvedExtraTime, 120_000);
  assert.equal(attempt.deadline, deadline + 120_000 + attempt.totalApprovedPausedDuration);
  assert.equal(attempt.interruptionHistory.filter(event => event.type === 'resume').length, 1);
  const web = await Live.findOne(identity).lean();
  assert.equal(web.effectiveDeadline, attempt.deadline);
  assert.equal(web.timingRevision, attempt.timingRevision);
  assert.equal((await Live.findOne({ ...identity, admissionNo: 'tablet-student' }).lean()).effectiveDeadline, undefined);

  await Attempt.updateOne({ _id }, { $set: { deadline: Date.now() - 1, uploadUntil: Date.now() + 30_000 } });
  assert.equal((await call(exams.publishResult)).code, 409);
  assert.deepEqual((await call(exams.checkAndAutoPublish)).body.skippedExtended, [examId]);
  const recovery = { operationId: 'recovery-1', scope: 'single', minutes: 2, reason: 'Power failure verified', technicalRecovery: true };
  assert.equal((await call(live.extendWebTime, recovery)).body.data.updated, 1);
  const recovered = await Attempt.findById(_id).lean();
  assert.equal(recovered.recoveryStatus, 'approved');
  assert.equal(recovered.interruptionHistory.at(-1).type, 'recovery');
  await collection.updateOne({ examId, tenantId }, { $set: { status: 'result_published' } });
  assert.equal((await call(live.extendWebTime, { ...recovery, operationId: 'after-release' })).body.data.updated, 0);
  assert.equal((await Attempt.findById(_id).lean()).deadline, recovered.deadline);
});
