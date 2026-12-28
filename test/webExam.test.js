import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { evalWebAnswer } from '../src/controller/mockExamResult.controller.js';
import { webResultMetrics } from '../src/helpers/webResultMetrics.js';
import express from 'express';
import router from '../src/routes/index.routes.js';
import Student from '../src/models/studentProfile.model.js';
import Session from '../src/models/webExamSession.model.js';
import Attempt from '../src/models/webExamAttempt.model.js';
import Exam from '../src/models/mockExam.model.js';
import Batch from '../src/models/batch.model.js';
import Roster from '../src/models/mockExambatchmapping.model.js';
import Question from '../src/models/mockExamQns.model.js';
import Result from '../src/models/mockExamResult.model.js';
import Live from '../src/models/mockExamLiveSession.model.js';
import exams from '../src/controller/mockExam.controller.js';
import Performance from '../src/models/studentperformance.model.js';
import Assignment from '../src/models/assignmentResult.model.js';
import Subject from '../src/models/subject.model.js';
import { syncOnAssignmentSubmit, syncOnMockPublish } from '../src/helpers/performanceSync.helper.js';

test('web paper grading fixtures cover full, partial, negative, blank and zero answers', () => {
  const grade = (questionType, answer, config = {}) =>
    evalWebAnswer({ questionType, positiveMarks: 4, negativeMarks: 1, ...config }, answer).marksAwarded;
  const multi = { hasPartialMarking: true, questionOptions: [
    { key: 'A', isCorrect: true, partialMark: 1 }, { key: 'B', isCorrect: false },
    { key: 'C', isCorrect: true, partialMark: 2 }
  ] };
  assert.equal(grade('mcq_multi', 'C;A', multi), 4);
  assert.equal(grade('mcq_multi', 'C', multi), 2);
  assert.equal(grade('mcq_multi', 'B;C', multi), -1);
  assert.equal(grade('mcq_multi', '', multi), 0);
  const keyless = { ...multi, questionOptions: multi.questionOptions.map(({ key, ...o }) => o) };
  for (const type of ['mcq_multi', 'passage_qns']) {
    assert.equal(grade(type, 'C', keyless), 2);
    assert.equal(grade(type, 'B;C', keyless), -1);
  }
  assert.equal(grade('integer', '0', { correctAnswer: '0' }), 4);
  assert.equal(grade('integer', '-2', { correctAnswer: '-2' }), 4);
  assert.equal(grade('numeric', '1.5', { numericMin: 1, numericMax: 1.5 }), 4);
  assert.equal(grade('numeric', '1.6', { numericMin: 1, numericMax: 1.5 }), -1);
});

test('inclusive web percentiles, tied ranks and section time do not mutate shared data', () => {
  const scores = [{_id:-6,count:1},{_id:9,count:2}];
  const original = { obtainedMarks:9, percentile:33.33, rank:1, sectionResults:[
    {sectionId:'a',timeTaken:0},{sectionId:'b',timeTaken:0},{sectionId:'c',timeTaken:500}
  ], answers:[{sectionId:'a',timeTaken:3000},{sectionId:'b',timeTaken:2000},
    {sectionId:'a',timeTaken:5000,isSkipped:true}] };
  const result = webResultMetrics(original,scores);
  assert.equal(result.percentile,100);
  assert.equal(result.rank,1);
  assert.equal(result.totalStudents,3);
  assert.deepEqual(result.sectionResults.map(s=>s.timeTaken),[8000,2000,500]);
  assert.equal(original.percentile,33.33);
  assert.equal(original.sectionResults[0].timeTaken,0);
  assert.equal(webResultMetrics({obtainedMarks:-6},scores).percentile,33.33);
  assert.equal(webResultMetrics({obtainedMarks:0},[{_id:0,count:1}]).percentile,100);
  assert.equal(webResultMetrics({obtainedMarks:0},[]).percentile,null);
});

const query = (value) => ({
  lean: async () => value,
  select() { return this; },
  limit() { return this; },
  populate() { return this; },
  sort() { return this; }
});

test('web exam sign-in, roster, attempt deadline and receipt use a synthetic student', async (t) => {
  const priorSecret = process.env.WEB_EXAM_AUTH_SECRET;
  const priorBucket = process.env.AWS_S3_QUESTION_BUCKET;
  process.env.WEB_EXAM_AUTH_SECRET = 'synthetic-test-secret-at-least-32-characters';
  process.env.AWS_S3_QUESTION_BUCKET = 'synthetic-paper-fixture';
  t.after(() => {
    if (priorSecret === undefined) delete process.env.WEB_EXAM_AUTH_SECRET;
    else process.env.WEB_EXAM_AUTH_SECRET = priorSecret;
    if (priorBucket === undefined) delete process.env.AWS_S3_QUESTION_BUCKET;
    else process.env.AWS_S3_QUESTION_BUCKET = priorBucket;
  });
  const student = {
    _id: 'synthetic-student', tenantId: 'tenant-a', studentId: 'student-a', admissionNo: '10001',
    batchId: 'batch-a', student: { name: 'Fixture Student' }
  };
  const exam = {
    examId: 'exam-a', password: 'test-paper-password', startTime: Date.now() - 60_000,
    endTime: Date.now() + 60_000, duration: 30, status: 'published', sections: []
  };
  const browserSession = {};
  let attempt;
  let result;
  let resultWrites = 0;
  let attendanceWrites = 0;
  let assigned = true;
  const paper = [{ questionId: 'q1', sectionId: 's1', questionType: 'mcq_single',
    questionOptions: [{ key: 'A', isCorrect: true }], questionHtml: '<img src="/mockexam/fixture.png">', positiveMarks: 4 },
    { questionId: 'q2', sectionId: 's1', questionType: 'mcq_multi', positiveMarks: 4,
      negativeMarks: 1, hasPartialMarking: true, questionOptions: [
        { isCorrect: true, partialMark: 2 }, { isCorrect: false }, { isCorrect: true }
      ] }];
  t.mock.method(Student, 'find', (filter) => query(filter.$or[0].admissionNo === student.admissionNo ? [student] : []));
  t.mock.method(Student, 'findOne', () => query(student));
  t.mock.method(Session, 'updateOne', async (filter, update) => {
    if (update.$set) Object.assign(browserSession, { _id: filter._id }, update.$set);
    return { modifiedCount: 1 };
  });
  t.mock.method(Session, 'findOne', ({ sessionHash }) => query(browserSession.sessionHash === sessionHash ? browserSession : null));
  t.mock.method(Batch, 'findOne', () => query({ batchId: 'batch-a' }));
  t.mock.method(Exam, 'findOne', ({ examId }) => query(exam.examId === examId ? exam : null));
  t.mock.method(Roster, 'exists', async (filter) => assigned && filter['students.admissionNo'] === student.admissionNo);
  t.mock.method(Roster, 'updateOne', async () => { attendanceWrites++; return { matchedCount: 1 }; });
  t.mock.method(Question, 'find', (_filter, projection) => query(
    projection?.correctAnswer === 0
      ? paper.map(q => ({ ...q, questionOptions: q.questionOptions.map(({ key }) => ({ key })) })) : paper
  ));
  t.mock.method(Attempt, 'findOneAndUpdate', ({ _id }, { $setOnInsert }) => query(attempt ||= { _id, ...$setOnInsert }));
  t.mock.method(Attempt, 'findOne', () => query(attempt));
  t.mock.method(Attempt, 'updateOne', async (filter, op) => {
    if (op.$inc) {
      if (attempt.draftVersion !== (typeof filter.draftVersion === 'number' ? filter.draftVersion : 0))
        return { matchedCount: 0 };
      attempt.draftVersion++;
    }
    Object.assign(attempt, op.$set);
    if (op.$unset) delete attempt.draft;
    return { matchedCount: 1 };
  });
  t.mock.method(Attempt, 'findById', (id) => query(attempt?._id === id ? attempt : null));
  t.mock.method(Result, 'exists', async () => result || null);
  t.mock.method(Result, 'findOne', () => query(result || null));
  t.mock.method(Result, 'create', async (doc) => {
    resultWrites++;
    result = { ...doc, _id: 'synthetic-receipt' };
    return result;
  });
  t.mock.method(Live, 'updateOne', async () => ({ matchedCount: 1 }));

  const app = express();
  app.use(express.json());
  app.use('/api/crm', router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  async function post(path, body, token) {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/crm${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body)
    });
    return { status: res.status, json: res.headers.get('content-type')?.includes('application/json') ? await res.json() : null };
  }
  const login = async () => {
    const response = await post('/exam-web/auth/login', { regNo: student.admissionNo });
    assert.equal(response.status, 200);
    return response.json.data.sessionToken;
  };
  const first = await login();
  const token = await login();
  assert.notEqual(token, first);
  assert.equal((await post('/exam-web/auth/session', {}, first)).status, 401);
  assert.equal((await post('/exam-web/auth/session', {}, token)).status, 204);
  assert.equal((await post('/student/login', { regNo: student.admissionNo })).status, 200);
  const paperRequest = { examId: exam.examId, password: exam.password };
  assert.equal((await post('/exam-web/questions/get-questions', paperRequest)).status, 401);
  assigned = false;
  assert.equal((await post('/exam-web/questions/get-questions', paperRequest, token)).status, 404);
  assigned = true;
  const download = await post('/exam-web/questions/get-questions', paperRequest, token);
  assert.equal(download.status, 200);
  assert.equal(download.json.data.sections[0].questions[0].questionOptions[0].isCorrect, undefined);
  const startRequest = { examId: exam.examId, paperAccess: download.json.data.paperAccess };
  const start = await post('/exam-web/attempt/start', startRequest, token);
  assert.equal(start.status, 200);
  assert.equal(start.json.data.deadline, exam.endTime);
  const draftPath = '/exam-web/attempt/draft';
  const identity = { examId: exam.examId, attemptId: start.json.data.attemptId };
  t.mock.method(Live, 'findOne', async () => ({ status: 'active', resumedAt: 200 }));
  const pause = t.mock.method(Live, 'findOneAndUpdate', async (_, op) => op.$set);
  const postPause = pausedAt => post('/exam-web/live/pause', { ...identity, pausedAt }, token);
  assert.equal((await postPause(100)).json.data.status, 'active');
  assert.equal(pause.mock.callCount(), 0);
  assert.equal((await postPause(300)).json.data.status, 'paused');
  assert.equal(pause.mock.callCount(), 1);
  const draft = { ...identity, version: 0, snapshot: JSON.stringify([{ questionId: 'q1', selectedAnswer: 'A' }]) };
  assert.equal((await post(draftPath, draft, first)).status, 401);
  assert.equal((await post(draftPath, { ...draft, attemptId: 'wrong' }, token)).status, 403);
  assert.equal((await post(draftPath, draft, token)).json.version, 1);
  assert.equal((await post(draftPath, draft, token)).status, 409);
  assert.equal((await post(draftPath, identity, token)).json.snapshot, draft.snapshot);
  assert.equal((await post(draftPath, { ...draft, snapshot:'not-json' }, token)).status,400);
  const mediaPath = '/exam-web/attempt/media-refresh';
  const renewal = (await post(mediaPath, identity, token)).json;
  assert.equal(renewal.status, true);
  assert.deepEqual(Object.keys(renewal), ['status', 'mediaAccess']);
  assert.match(renewal.mediaAccess['/mockexam/fixture.png'], /^\d{13}\.[a-f0-9]{64}$/);
  assert.equal((await post('/exam-web/attempt/timing', identity, token)).json.data.deadline, attempt.deadline);
  assert.equal((await post('/exam-web/attempt/timing', { ...identity, attemptId: 'wrong' }, token)).status, 403);
  const originalDeadline = attempt.deadline;
  attempt.deadline = Date.now() - 1;
  assert.equal((await post(draftPath, { ...draft, version:1 }, token)).status,422);
  assert.equal((await post(mediaPath, identity, token)).status, 403);
  attempt.pauseStartedAt = attempt.deadline - 1000;
  attempt.pauseFreezesTimer = true;
  assert.equal((await post(mediaPath, identity, token)).status, 200);
  assert.equal((await post(draftPath, { ...draft, version:1 }, token)).json.version, 2);
  attempt.pauseStartedAt = null;
  attempt.pauseFreezesTimer = false;
  attempt.deadline = originalDeadline;
  assert.equal((await post('/exam/attempt/draft', identity,token)).status,404);
  const openedAgain = await post('/exam-web/attempt/start', startRequest, token);
  assert.equal(openedAgain.json.data.attemptId, start.json.data.attemptId);
  assert.equal(openedAgain.json.data.startedAt, start.json.data.startedAt);
  const originalEnd = exam.endTime;
  exam.endTime = Date.now() - 1000;
  assert.equal((await post('/exam-web/questions/get-questions', paperRequest, token)).status, 200);
  const extended = await post('/exam-web/attempt/start', startRequest, token);
  assert.equal(extended.json.data.deadline, originalDeadline);
  assert.equal(extended.json.data.startedAt, start.json.data.startedAt);
  attempt.deadline = Date.now() - 50;
  assert.equal((await post('/exam-web/attempt/start', startRequest, token)).status, 403);
  attempt.pauseStartedAt = attempt.deadline - 100;
  attempt.pauseFreezesTimer = true;
  assert.equal((await post('/exam-web/attempt/start', startRequest, token)).status, 200);
  attempt.pauseStartedAt = null;
  attempt.pauseFreezesTimer = false;
  attempt.deadline = originalDeadline;
  exam.endTime = originalEnd;
  const submission = {
    examId: exam.examId, attemptId: start.json.data.attemptId,
    answers: [{ questionId: 'q1', sectionId: 's1', answerRaw: 'A', timeTaken: 1000 },
      { questionId: 'q2', sectionId: 's1', answerRaw: 'A', timeTaken: 500 }]
  };
  const uploadUntil = attempt.uploadUntil;
  const firstDeadline = attempt.deadline;
  const offlineTimeout = { ...submission, timeoutDeadline: firstDeadline };
  attempt.deadline += 15 * 60_000;
  attempt.uploadUntil += 15 * 60_000;
  const restored = await post('/exam-web/result/submit', offlineTimeout, token);
  assert.equal(restored.status, 409);
  assert.equal(restored.json.code, 'WRITING_TIME_RESTORED');
  assert.equal(restored.json.timing.deadline, attempt.deadline);
  assert.equal(resultWrites, 0);
  const early = await post('/exam-web/result/submit', { ...offlineTimeout, timeoutDeadline: attempt.deadline }, token);
  assert.equal(early.status, 409);
  assert.equal(early.json.code, 'TIMER_NOT_EXPIRED');
  assert.equal(resultWrites, 0);
  attempt.deadline = firstDeadline;
  attempt.uploadUntil = Date.now() - 1;
  assert.equal((await post('/exam-web/result/submit', submission, token)).json.code, 'UPLOAD_WINDOW_CLOSED');
  assert.equal(resultWrites, 0);
  attempt.uploadUntil = uploadUntil;
  attempt.deadline = Date.now() - 1;
  const revisedSubmission = { ...submission, timeoutDeadline: attempt.deadline };
  const receipt = await post('/exam-web/result/submit', revisedSubmission, token);
  assert.equal(receipt.status, 200);
  assert.equal((await post(mediaPath, identity, token)).status, 409);
  assert.equal(attempt.draft, undefined);
  assert.equal((await post(draftPath, identity, token)).status, 409);
  assert.equal(result.obtainedMarks, 6);
  assert.equal(result.webAttemptId, attempt._id);
  const retry = await post('/exam-web/result/submit', revisedSubmission, token);
  assert.equal(retry.json.data.resultId, receipt.json.data.resultId);
  assert.equal(resultWrites, 1);
  assert.equal(attendanceWrites, 2);
  const different = { ...submission, answers: [{ ...submission.answers[0], answerRaw: 'B' }, submission.answers[1]] };
  assert.equal((await post('/exam-web/result/submit', different, token)).json.code, 'DIFFERENT_RESULT');
  assert.equal((await post('/exam-web/result/my-result/analysis', { examId: exam.examId }, token)).status, 403);
});

test('publication regrades mixed submissions by stored attempt, without exposing the marker', async t => {
  const paper = [{ questionId: 'q', sectionId: 'sec', questionType: 'mcq_multi',
    positiveMarks: 4, negativeMarks: 1, hasPartialMarking: true,
    questionOptions: [{ isCorrect: true, partialMark: 2 }, { isCorrect: false }, { isCorrect: true }] }];
  const answers = [{ questionId: 'q', sectionId: 'sec', answerRaw: 'A' }];
  t.mock.method(Live, 'find', () => query([]));
  t.mock.method(Attempt, 'exists', async () => null);
  t.mock.method(Exam, 'find', async () => [{ examId: 'e', sections: [{ sectionId: 'sec' }] }]);
  t.mock.method(Exam, 'findOneAndUpdate', async () => ({}));
  t.mock.method(Question, 'find', () => query(paper));
  let selection;
  t.mock.method(Result, 'find', () => ({
    select(fields) {
      selection = fields;
      return query([{ admissionNo: 'tab', answers }, { admissionNo: 'web', webAttemptId: 'a', answers }]);
    }
  }));
  const write = t.mock.method(Result, 'bulkWrite', async () => ({}));
  const res = { status() { return this; }, json(body) { return body; } };
  await exams.checkAndAutoPublish({ body: { tenantId: 't' } }, res, err => { throw err; });
  assert.equal(selection, '+webAttemptId');
  assert.equal(Result.schema.path('webAttemptId').options.select, false);
  const updates = write.mock.calls[0].arguments[0].map(op => op.updateOne);
  const marks = Object.fromEntries(updates.map(op => [op.filter.admissionNo, op.update.$set.obtainedMarks]));
  assert.deepEqual(marks, { tab: -1, web: 2 });
});

test('CRM reconstructs only web timings and preserves zero marks for web assignments', async t => {
  const batch = { batchId: 'b', academicYear: '2026' };
  const opts = { tenantId: 't', examId: 'e' };
  t.mock.method(Exam, 'findOne', () => query({ sections: [] }));
  t.mock.method(Batch, 'findOne', () => query(batch));
  t.mock.method(Batch, 'find', () => query([batch]));
  t.mock.method(Student, 'find', () => query([]));
  t.mock.method(Student, 'findOne', () => query({ studentId: 'web' }));
  t.mock.method(Subject, 'find', () => query([]));
  t.mock.method(Assignment, 'find', () => query([{ batchId: 'b', obtainedMarks: 0, totalMarks: 4 }]));
  t.mock.method(Performance, 'find', () => query([]));
  t.mock.method(Performance, 'findOne', () => query(null));
  const writes = t.mock.method(Performance, 'findOneAndUpdate', async () => ({}));
  const row = { batchId: 'b', sectionResults: [{ sectionId: 's', timeTaken: 7777 }],
    answers: [{ sectionId: 's', timeTaken: 1234 }] };
  t.mock.method(Result, 'find', () => query([
    { ...row, admissionNo: '1', studentId: 'tab' },
    { ...row, admissionNo: '2', studentId: 'web', webAttemptId: 'a' }
  ]));
  await syncOnMockPublish(opts);
  await syncOnAssignmentSubmit({ tenantId: 't', batchId: 'b', admissionNo: '2', subjectId: 'science', webSubmission: true });
  const records = writes.mock.calls.map(c => c.arguments);
  const times = records.filter(([f]) => f.performanceType === 'MOCK_EXAM')
    .map(([f, op]) => [f.studentId, op.$set.sectionResults[0].timeTaken]);
  assert.deepEqual(times, [['tab', 7777], ['web', 1234]]);
  assert.equal(records.find(([f]) => f.performanceType === 'ASSIGNMENT')[1].$set.obtainedMarks, 0);
});
