// Read-only operator check. No HTTP endpoint, no student names or enrolment numbers in output.
import { webSectionTimes } from '../src/helpers/webResultMetrics.js';
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import Exam from '../src/models/mockExam.model.js';
import Result from '../src/models/mockExamResult.model.js';
import Attempt from '../src/models/webExamAttempt.model.js';
import Roster from '../src/models/mockExambatchmapping.model.js';
import Performance from '../src/models/studentperformance.model.js';

export async function checkWebExam(tenantId, examId) {
  const filter = { tenantId, examId, isdeleted: false };
  const [exam, batches, results] = await Promise.all([
    Exam.findOne(filter).select('status endTime').lean(),
    Roster.find(filter).select('students').lean(),
    Result.find({ ...filter, webAttemptId: { $exists: true, $ne: null } })
      .select('+webAttemptId admissionNo studentId obtainedMarks totalMarks rank isResultVisible sectionResults answers.sectionId answers.timeTaken').lean()
  ]);
  if (!exam || !batches.length) throw Error('Missing exam or batch roster');
  const candidates = new Map();
  for (const batch of batches) for (const student of batch.students || []) {
    const id = createHash('sha256').update(JSON.stringify([tenantId,examId,student.admissionNo])).digest('hex');
    if (!candidates.has(id) || student.status === 'completed') candidates.set(id,student);
  }
  const attempts = await Attempt.find({ _id: { $in: [...candidates.keys()] } }).select('_id').lean();
  const receipts = new Map(results.map(r => [r.webAttemptId,r]));
  const pending = attempts.filter(a => !receipts.has(a._id)).length;
  const attendanceMismatch = results.filter(r => candidates.get(r.webAttemptId)?.status !== 'completed').length;
  const published = exam.status === 'result_published';
  let crmMismatch = 0;
  let crmTimingMismatch = 0;
  if (published) {
    const rows = await Performance.find({ ...filter, performanceType:'MOCK_EXAM' }).lean();
    const summaries = await Performance.find({ tenantId, isdeleted:false, performanceType:'SUMMARY',
      studentId:{ $in:results.map(r=>r.studentId).filter(Boolean) } }).select('studentId academicYear').lean();
    for (const r of results) {
      const matches = rows.filter(p => p.studentId === r.studentId);
      const p = matches[0];
      const expected = webSectionTimes(r);
      const times = new Map((p?.sectionResults || []).map(s => [s.sectionId, s.timeTaken]));
      const invalidTiming = expected.length !== times.size || expected.some(s => times.get(s.sectionId) !== s.timeTaken);
      if (invalidTiming) crmTimingMismatch++;
      if (invalidTiming || !r.isResultVisible || matches.length !== 1 || p.obtainedMarks !== r.obtainedMarks ||
          p.totalMarks !== r.totalMarks || p.rank !== r.rank ||
          !summaries.some(s => s.studentId === p.studentId && s.academicYear === p.academicYear)) crmMismatch++;
    }
  }
  const ok = !!attempts.length && attempts.length === results.length && !pending &&
    !attendanceMismatch && !crmMismatch && Date.now() >= exam.endTime;
  return { ok, published, startedOnRoster: attempts.length, results: results.length, pending,
    attendanceMismatch, crmTimingMismatch: published ? crmTimingMismatch : null, crmMismatch: published ? crmMismatch : null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , tenant, exam] = process.argv;
  if (!tenant || !exam || !process.env.WEB_CHECK_READONLY_URI)
    throw Error('Supply WEB_CHECK_READONLY_URI and arguments tenantId examId');
  try {
    await mongoose.connect(process.env.WEB_CHECK_READONLY_URI, { autoCreate:false, autoIndex:false });
    const report = await checkWebExam(tenant,exam);
    console.log(JSON.stringify(report));
    if (!report.ok) process.exitCode = 1;
  } finally { await mongoose.disconnect(); }
}
