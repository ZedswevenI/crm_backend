import StudentProfile from '../models/studentProfile.model.js';

/**
 * Validates single-browser web session if the client sent `sessionToken` or `clientType === 'web'`.
 * Mobile app (`suguna_exam_app`) does not send `sessionToken` and passes through unaffected.
 * Returns `true` if valid/skipped, or `false` after sending HTTP 401.
 */
export async function validateWebSession(req, res, explicitAdmissionNo = '') {
  if (req.webExamStudent) return true;
  const token = req.body?.sessionToken ? String(req.body.sessionToken).trim() : '';
  const isWeb = req.body?.clientType === 'web' || !!token;
  if (!isWeb) return true;

  const tenantId = String(req.body?.tenantId || req.body?.entiId || '').trim();
  const admissionNo = String(explicitAdmissionNo || req.body?.admissionNo || req.body?.regNo || '').trim();
  if (!tenantId || !admissionNo) return true;

  const student = await StudentProfile.findOne(
    {
      tenantId,
      isdeleted: false,
      $or: [{ admissionNo }, { registrationNumber: admissionNo }],
    },
    { webSessionToken: 1 }
  ).lean();

  if (student?.webSessionToken && student.webSessionToken !== token) {
    res.status(401).json({
      status: false,
      code: 'SESSION_EXPIRED',
      message: 'You have been logged out because this account logged in on another browser.',
    });
    return false;
  }
  return true;
}
