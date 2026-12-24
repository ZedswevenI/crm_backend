import mongoose from 'mongoose';
import dotenv from 'dotenv';
import logger from '../helpers/logger.js';

dotenv.config();

const MONGO_URI =
  process.env.MONGODB_URI ||
  `mongodb+srv://${process.env.DBUSER}:${process.env.PASSWORD}@${process.env.HOST}/${process.env.DATABASE}`;
const connectDB = async () => {
  try {
    await mongoose.connect(MONGO_URI, {
      maxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE) || 50,
      minPoolSize: Number(process.env.MONGO_MIN_POOL_SIZE) || 5,
      serverSelectionTimeoutMS: 10_000,
      socketTimeoutMS: 45_000,
      connectTimeoutMS: 10_000
    });
    logger.info('Database Connected Successfully!!');
  } catch (err) {
    logger.error(`Database connection error: ${err?.message || err}`);
    throw err;
  }
};

export default connectDB;
