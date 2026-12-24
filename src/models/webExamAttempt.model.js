import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  _id: String,
  startedAt: { type: Number, required: true },
  deadline: { type: Number, required: true },
  uploadUntil: { type: Number, required: true }
}, { versionKey: false });

export default mongoose.model('webexamattempt', schema);
