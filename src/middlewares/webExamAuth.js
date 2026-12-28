import { createHmac, randomBytes } from 'node:crypto';
import StudentProfile from '../models/studentProfile.model.js';
import WebExamSession from '../models/webExamSession.model.js';

const SESSION_TTL = 12 * 60 * 60_000;
const STUDENT_FIELDS = 'tenantId studentId admissionNo registrationNumber portalStudentId student.name batchId batchCode centerId classNo programId academicYear currentAcademicYear yearNo ayHistory';
const secret = () => process.env.WEB_EXAM_AUTH_SECRET || process.env.JWT_ACCESS_SECRET || '';

export const webExamHash = (purpose, value) =>
  createHmac('sha256', secret()).update(`web-exam:${purpose}`).update('\0').update(value).digest('hex');

export function requireWebExamConfig(req, res, next) {
  if (secret().length < 32) {
    return res.status(503).json({ status: false, message: 'Web exam sign-in is temporarily unavailable.' });
  }
  res.set('Cache-Control', 'no-store');
  return next();
}

export async function loginToWebExam(req, res) {
  const regNo = typeof req.body?.regNo === 'string' ? req.body.regNo.trim() : '';
  if (!regNo || regNo.length > 100) {
    return res.status(400).json({ status: false, message: 'Enter a valid enrolment number.' });
  }
  const students = await StudentProfile.find({
    status: 'ACTIVE',
    isdeleted: false,
    $or: [{ admissionNo: regNo }, { registrationNumber: regNo }, { portalStudentId: regNo }]
  }).select(STUDENT_FIELDS).limit(2).lean();
  const student = students.length === 1 ? students[0] : null;
  if (!student?.tenantId || !student.admissionNo) {
    return res.status(401).json({ status: false, message: 'This enrolment number could not be signed in. Contact the invigilator.' });
  }
  const sessionToken = randomBytes(32).toString('hex');
  const filter = { _id: student._id };
  const changes = {
    $set: { sessionHash: webExamHash('session', sessionToken), sessionExpiresAt: new Date(Date.now() + SESSION_TTL) }
  };
  try {
    await WebExamSession.updateOne(filter, changes, { upsert: true });
  } catch (err) {
    if (err?.code !== 11000) throw err;
    await WebExamSession.updateOne(filter, changes);
  }
  const { _id, student: profile, ...data } = student;
  return res.json({ status: true, data: { ...data, name: profile?.name, sessionToken } });
}

export async function authenticateWebExam(req, res, next) {
  const token = req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
  const invalid = () => res.status(401).json({ status: false, code: 'SESSION_EXPIRED', message: 'Your browser session ended. Sign in again to continue your web exam.' });
  if (!token) return invalid();
  const sessionHash = webExamHash('session', token);
  const session = await WebExamSession.findOne({ sessionHash, sessionExpiresAt: { $gt: new Date() } }).lean();
  if (!session) return invalid();
  const student = await StudentProfile.findOne({ _id: session._id, status: 'ACTIVE', isdeleted: false }).select(STUDENT_FIELDS).lean();
  if (!student?.tenantId || !student.admissionNo) return invalid();
  req.webExamStudent = student;
  req.webExamSessionHash = sessionHash;
  req.body = {
    ...req.body,
    tenantId: student.tenantId,
    entiId: student.tenantId,
    studentId: student.studentId,
    studentName: String(student.student?.name ?? '').trim() || student.admissionNo,
    admissionNo: student.admissionNo,
    batchId: student.batchId || student.batchCode,
    batchCode: student.batchCode,
    centerId: student.centerId,
    classNo: student.classNo,
    userId: undefined
  };
  return next();
}

export async function revokeWebExamSession(req, res) {
  await WebExamSession.updateOne({ _id: req.webExamStudent._id, sessionHash: req.webExamSessionHash }, {
    $unset: { sessionHash: 1, sessionExpiresAt: 1 }
  });
  return res.sendStatus(204);
}
