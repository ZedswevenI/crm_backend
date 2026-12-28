import mongoose from 'mongoose';

const MockExamLiveSessionSchema = new mongoose.Schema(
  {
    tenantId: { type: String, required: true, trim: true },
    examId: { type: String, required: true, trim: true },
    admissionNo: { type: String, required: true, trim: true },
    studentId: { type: String, default: null, trim: true },
    studentName: { type: String, default: '', trim: true },
    batchCode: { type: String, default: '', trim: true },
    deviceType: { type: String, enum: ['web', 'tab'], default: 'web' },
    status: {
      type: String,
      enum: ['writing', 'paused', 'force_submit', 'completed'],
      default: 'writing',
    },
    malpracticeCount: { type: Number, default: 0 },
    pauseReason: { type: String, default: '' },
    remainingSeconds: { type: Number, default: 0 },
    answeredCount: { type: Number, default: 0 },
    totalQuestions: { type: Number, default: 0 },
    startedAt: { type: Number, default: null },
    pausedAt: { type: Number, default: null },
    resumedAt: { type: Number, default: null },
    lastHeartbeatAt: { type: Number, default: () => Date.now() },
    // Web-only monitoring telemetry (optional; never populated/required by tablet)
    localDraftVersion: { type: Number, default: null },
    confirmedDraftVersion: { type: Number, default: null },
    pendingChanges: { type: Number, default: 0 },
    draftConflict: { type: Boolean, default: false },
    localSaveError: { type: Boolean, default: false },
    storageErrorType: { type: String, default: '' },
    lastLocalSaveAt: { type: Number, default: null },
    lastServerSaveAt: { type: Number, default: null },
    pendingSubmission: { type: Boolean, default: false },
    submissionStatus: { type: String, default: 'idle' },
    effectiveDeadline: { type: Number, default: null },
    originalDeadline: { type: Number, default: null },
    approvedExtraTime: { type: Number, default: 0 },
    totalApprovedPausedDuration: { type: Number, default: 0 },
    timingRevision: { type: Number, default: 0 },
    recoveryStatus: { type: String, default: 'none' },
  },
  { timestamps: true }
);

MockExamLiveSessionSchema.index(
  { tenantId: 1, examId: 1, admissionNo: 1 },
  { unique: true, name: 'uniq_live_session_student_exam' }
);

const MockExamLiveSession = mongoose.model('mockexamlivesession', MockExamLiveSessionSchema);
export default MockExamLiveSession;
