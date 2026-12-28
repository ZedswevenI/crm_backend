import mongoose from 'mongoose';

const interruptionSchema = new mongoose.Schema({
  type: { type: String, required: true }, // 'pause' | 'resume' | 'extend' | 'compensation' | 'recovery'
  reason: { type: String, default: '' },
  pauseCategory: { type: String, default: '' }, // 'technical' | 'computer_shutdown' | 'electricity' | 'network' | 'administrative' | 'malpractice'
  freezesTimer: { type: Boolean, default: false },
  minutesAdded: { type: Number, default: 0 },
  msAdded: { type: Number, default: 0 },
  previousDeadline: { type: Number, default: null },
  newDeadline: { type: Number, default: null },
  actorId: { type: String, default: null },
  operationId: { type: String, default: null },
  at: { type: Number, default: () => Date.now() }
}, { _id: false });

const schema = new mongoose.Schema({
  _id: String,
  tenantId: String,
  examId: String,
  shuffleVersion: Number,
  draftVersion: Number,
  draft: { type: String, select: false },
  finalized: Boolean,
  finalizedAt: { type: Number, default: null },
  startedAt: { type: Number, required: true },
  deadline: { type: Number, required: true },
  originalDeadline: { type: Number, default: null },
  originalDuration: { type: Number, default: null },
  uploadUntil: { type: Number, required: true },
  timingMode: {
    type: String,
    enum: ['fixed', 'individual', 'fixed_with_compensation'],
    default: 'fixed_with_compensation'
  },
  timingRevision: { type: Number, default: 0 },
  pauseStartedAt: { type: Number, default: null },
  pauseFreezesTimer: { type: Boolean, default: false },
  pauseReason: { type: String, default: '' },
  totalApprovedPausedDuration: { type: Number, default: 0 },
  approvedExtraTime: { type: Number, default: 0 },
  lastConfirmedActiveAt: { type: Number, default: null },
  lastServerSaveAt: { type: Number, default: null },
  recoveryStatus: { type: String, default: 'none' },
  interruptionHistory: { type: [interruptionSchema], default: [] },
  timingOperationIds: { type: [String], default: [] }
}, { versionKey: false });

export default mongoose.model('webexamattempt', schema);
