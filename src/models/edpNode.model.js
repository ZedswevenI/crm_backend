import mongoose from 'mongoose';

const EdpVersionSchema = new mongoose.Schema(
  {
    version: { type: Number, required: true },
    encryptedContent: { type: String, default: '' },
    iv: { type: String, default: '' },
    authTag: { type: String, default: '' },
    savedBy: { type: String, default: '' },
    savedAt: { type: Date, default: Date.now },
    note: { type: String, default: '' },
  },
  { _id: false }
);

const EdpAuditSchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    userId: { type: String, default: '' },
    userName: { type: String, default: '' },
    timestamp: { type: Date, default: Date.now },
    detail: { type: String, default: '' },
  },
  { _id: false }
);

const EdpNodeSchema = new mongoose.Schema(
  {
    nodeId: { type: String, required: true, unique: true, index: true },
    tenantId: { type: String, default: '', index: true },
    category: {
      type: String,
      required: true,
      enum: ['question_paper', 'assignment', 'books', 'front_page'],
      index: true,
    },
    type: {
      type: String,
      required: true,
      enum: ['folder', 'document', 'pdf', 'word', 'image'],
      index: true,
    },
    mimeType: { type: String, default: '' },
    originalExt: { type: String, default: '' },
    fileSize: { type: Number, default: 0 },
    name: { type: String, required: true, trim: true },
    parentId: { type: String, default: null, index: true },
    frontPageId: { type: String, default: '' },
    headerText: { type: String, default: '' },
    footerText: { type: String, default: '' },

    // Encrypted document body (AES-256-GCM)
    encryptedContent: { type: String, default: '' },
    iv: { type: String, default: '' },
    authTag: { type: String, default: '' },

    version: { type: Number, default: 1 },
    versions: { type: [EdpVersionSchema], default: [] },
    auditLogs: { type: [EdpAuditSchema], default: [] },

    backupStatus: {
      localPath: { type: String, default: '' },
      s3Key: { type: String, default: '' },
      lastBackedUpAt: { type: Date, default: null },
    },

    createdBy: { type: String, default: '' },
    updatedBy: { type: String, default: '' },
    isdeleted: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

EdpNodeSchema.index({ tenantId: 1, category: 1, parentId: 1, isdeleted: 1 });

export default mongoose.model('edpNode', EdpNodeSchema);
