import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  _id: mongoose.Schema.Types.ObjectId,
  sessionHash: String,
  sessionExpiresAt: Date
}, { versionKey: false });

schema.index({ sessionHash: 1 }, { sparse: true });

export default mongoose.model('webexamsession', schema);
