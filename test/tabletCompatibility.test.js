// These contracts also run unchanged against production revision 3c23d45.
import assert from 'node:assert/strict';
import test from 'node:test';
import exams from '../src/controller/mockExam.controller.js';
import results, { evalAnswer } from '../src/controller/mockExamResult.controller.js';
import live from '../src/controller/mockExamLive.controller.js';
import Exam from '../src/models/mockExam.model.js';
import Question from '../src/models/mockExamQns.model.js';
import Result from '../src/models/mockExamResult.model.js';
import Live from '../src/models/mockExamLiveSession.model.js';
import WebAttempt from '../src/models/webExamAttempt.model.js';
import Batch from '../src/models/batch.model.js';
import Student from '../src/models/studentProfile.model.js';
import Performance from '../src/models/studentperformance.model.js';
import Assignment from '../src/models/assignmentResult.model.js';
import { syncOnAssignmentSubmit } from '../src/helpers/performanceSync.helper.js';

const identity = { tenantId: 't', examId: 'e', admissionNo: 's' };
const question = {
  questionType: 'mcq_multi', questionId: 'q', sectionId: 'sec',
  positiveMarks: 4, negativeMarks: 1, hasPartialMarking: true,
  questionOptions: [{ isCorrect: true, partialMark: 2 }, { isCorrect: false }, { isCorrect: true }]
};
const query = value => ({ lean: async () => value, select() { return this; } });
async function call(handler, fields = {}) {
  const res = {
    status(code) { this.code = code; return this; },
    json(body) { return { code: this.code, body }; }
  };
  return handler({ body: { ...identity, ...fields } }, res, err => { throw err; });
}

test('legacy scoring uses only stored keys for partial credit', () => {
  for (const questionType of ['mcq_multi', 'passage_qns']) {
    const q = { ...question, questionType };
    assert.equal(evalAnswer(q, 'A').marksAwarded, -1);
    assert.equal(evalAnswer(q, 'A;C').marksAwarded, 4);
    const keyed = { ...q, questionOptions: q.questionOptions.map((o,i) => ({ ...o, key: 'XYZ'[i] })) };
    assert.equal(evalAnswer(keyed, 'X').marksAwarded, 2);
    assert.equal(evalAnswer(keyed, 'X;Y').marksAwarded, -1);
  }
});

test('tablet submit keeps the original receipt, late flag and duplicate response', async t => {
  t.mock.method(Exam, 'findOne', () => query({ sections: [], endTime: 1 }));
  t.mock.method(Question, 'find', () => query([question]));
  t.mock.method(Live, 'updateOne', async () => ({}));
  let saved;
  t.mock.method(Result, 'create', async doc => {
    if (saved) throw Object.assign(new Error('duplicate'), { code: 11000 });
    saved = doc;
    return { ...doc, _id: 'r' };
  });
  const fields = {
    webExamAttempt: { deadline: Date.now() + 60000 }, webAttemptId: 'client-value',
    answers: [{ questionId: 'q', sectionId: 'sec', answerRaw: 'A' }]
  };
  const response = await call(results.submitResult, fields);
  assert.equal(Object.hasOwn(saved, 'webAttemptId'), false);
  assert.deepEqual(response, { code: 200, body: {
    status: true, message: 'Result submitted successfully', data: {
      _id: 'r', examId: 'e', admissionNo: 's', obtainedMarks: -1, totalMarks: 4,
      isLate: true, sectionResults: saved.sectionResults
    }
  } });
  assert.deepEqual(await call(results.submitResult, fields), { code: 409, body: {
    status: false, message: 'Result already submitted for this student and exam'
  } });
});

test('tablet pause accepts an older timestamp and respects terminal states', async t => {
  const session = { status: 'active', resumedAt: 200 };
  t.mock.method(Live, 'findOne', async () => session);
  const writes = t.mock.method(Live, 'findOneAndUpdate', async (_, update) => update.$set);
  const fields = { pausedAt: 100, webExamAttempt: true };
  assert.equal((await call(live.pauseFromClient, fields)).body.data.status, 'paused');
  for (const status of ['completed', 'force_submit']) {
    session.status = status;
    assert.equal((await call(live.pauseFromClient, fields)).body.data.status, status);
  }
  assert.equal(writes.mock.callCount(), 1);
});

test('automatic publication preserves the production filter, empty and error responses', async t => {
  let pending = [];
  t.mock.method(Exam, 'find', async filter => {
    assert.deepEqual(filter.status, { $nin: ['result_published'] });
    return pending;
  });
  assert.deepEqual(await call(exams.checkAndAutoPublish), { code: 200, body: {
    status: true, message: 'No exams pending auto-publish', count: 0
  } });
  pending = [{ examId: 'e', sections: [] }];
  t.mock.method(Live, 'find', () => query([]));
  t.mock.method(WebAttempt, 'exists', async () => null);
  t.mock.method(Result, 'find', () => query([{ admissionNo: 's', answers: [{ questionId: 'q', answerRaw: 'A' }] }]));
  t.mock.method(Question, 'find', () => query([question]));
  const writes = t.mock.method(Result, 'bulkWrite', async () => ({}));
  let fail = false;
  t.mock.method(Exam, 'findOneAndUpdate', async () => { if (fail) throw new Error('fixture'); });
  const errors = t.mock.method(console, 'error', () => {});
  const expected = { code: 200, body: {
    status: true, message: 'Auto-published results', count: 1, examIds: ['e']
  } };
  assert.deepEqual(await call(exams.checkAndAutoPublish), expected);
  assert.equal(errors.mock.callCount(), 0);
  assert.equal(writes.mock.calls[0].arguments[0][0].updateOne.update.$set.obtainedMarks, -1);
  fail = true;
  assert.deepEqual(await call(exams.checkAndAutoPublish), expected);
  assert.equal(errors.mock.callCount(), 1);
});

test('tablet assignment summary retains null for zero marks', async t => {
  const batch = { academicYear: '2026', batchId: 'b' };
  t.mock.method(Batch, 'findOne', () => query(batch));
  t.mock.method(Batch, 'find', () => query([batch]));
  t.mock.method(Student, 'findOne', () => query({ studentId: 's' }));
  t.mock.method(Assignment, 'find', () => query([{ batchId: 'b', obtainedMarks: 0, totalMarks: 4 }]));
  t.mock.method(Performance, 'find', () => query([]));
  t.mock.method(Performance, 'findOne', () => query(null));
  const writes = t.mock.method(Performance, 'findOneAndUpdate', async () => ({}));
  await syncOnAssignmentSubmit({ ...identity, subjectId: 'science', batchId: 'b' });
  assert.equal(writes.mock.callCount(), 2);
  const row = writes.mock.calls[0].arguments[1].$set;
  assert.equal(row.obtainedMarks, null);
  assert.equal(row.totalMarks, 4);
  assert.equal(row.percentage, 0);
});
