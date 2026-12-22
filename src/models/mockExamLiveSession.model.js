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
  },
  { timestamps: true }
);

MockExamLiveSessionSchema.index(
  { tenantId: 1, examId: 1, admissionNo: 1 },
  { unique: true, name: 'uniq_live_session_student_exam' }
);

const MockExamLiveSession = mongoose.model('mockexamlivesession', MockExamLiveSessionSchema);
export default MockExamLiveSession;
