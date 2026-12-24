import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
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

const query = (value) => ({
  lean: async () => value,
  select() { return this; },
  limit() { return this; },
  populate() { return this; },
  sort() { return this; }
});

test('web exam sign-in, roster, attempt deadline and receipt use a synthetic student', async (t) => {
  const priorSecret = process.env.WEB_EXAM_AUTH_SECRET;
  process.env.WEB_EXAM_AUTH_SECRET = 'synthetic-test-secret-at-least-32-characters';
  t.after(() => {
    if (priorSecret === undefined) delete process.env.WEB_EXAM_AUTH_SECRET;
    else process.env.WEB_EXAM_AUTH_SECRET = priorSecret;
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
    questionOptions: [{ key: 'A', isCorrect: true }], positiveMarks: 4 }];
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
      ? paper.map((q) => ({ ...q, questionOptions: [{ key: 'A' }] })) : paper
  ));
  t.mock.method(Attempt, 'findOneAndUpdate', ({ _id }, { $setOnInsert }) => query(attempt ||= { _id, ...$setOnInsert }));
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
    return { status: res.status, json: res.status === 204 ? null : await res.json() };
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
  const openedAgain = await post('/exam-web/attempt/start', startRequest, token);
  assert.equal(openedAgain.json.data.attemptId, start.json.data.attemptId);
  assert.equal(openedAgain.json.data.startedAt, start.json.data.startedAt);
  const submission = {
    examId: exam.examId, attemptId: start.json.data.attemptId,
    answers: [{ questionId: 'q1', sectionId: 's1', answerRaw: 'A', timeTaken: 1000 }]
  };
  const uploadUntil = attempt.uploadUntil;
  attempt.uploadUntil = Date.now() - 1;
  assert.equal((await post('/exam-web/result/submit', submission, token)).json.code, 'UPLOAD_WINDOW_CLOSED');
  assert.equal(resultWrites, 0);
  attempt.uploadUntil = uploadUntil;
  const receipt = await post('/exam-web/result/submit', submission, token);
  assert.equal(receipt.status, 200);
  assert.equal(result.obtainedMarks, 4);
  const retry = await post('/exam-web/result/submit', submission, token);
  assert.equal(retry.json.data.resultId, receipt.json.data.resultId);
  assert.equal(resultWrites, 1);
  assert.equal(attendanceWrites, 2);
  const different = { ...submission, answers: [{ ...submission.answers[0], answerRaw: 'B' }] };
  assert.equal((await post('/exam-web/result/submit', different, token)).json.code, 'DIFFERENT_RESULT');
  assert.equal((await post('/exam-web/result/my-result/analysis', { examId: exam.examId }, token)).status, 403);
});
