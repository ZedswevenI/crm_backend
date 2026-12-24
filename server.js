import 'dotenv/config';
import express from 'express';
import { json, urlencoded } from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import routerIndex from './src/routes/index.routes.js';
import connectDB from './src/config/connect.js';
import errorHandler from './src/middlewares/errorHandler.js';
import { startCommunicationScheduler } from './src/helpers/communicationScheduler.helper.js';
import { startScholarshipSyncScheduler } from './src/helpers/scholarshipSyncScheduler.helper.js';
import logger from './src/helpers/logger.js';
import cookieParser from 'cookie-parser';

const app = express();

const parsed = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const devDefaults = ['http://localhost:4200', 'http://127.0.0.1:4200'];
const baseOrigins = parsed.length ? parsed : process.env.NODE_ENV === 'production' ? [] : devDefaults;
const allowedOrigins = Array.from(new Set([...baseOrigins, 'https://exam.z7i.in']));
const corsOptionsDelegate = (req, callback) => {
  const origin = req.header('Origin');
  if (!origin) return callback(null, { origin: false });
  const isAllowed = allowedOrigins.some((o) => o === origin);
  if (isAllowed) {
    return callback(null, {
      origin: origin,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']
    });
  }
  return callback(null, { origin: false });
};
app.use(cors(corsOptionsDelegate));
app.use(cookieParser());
// app.use(json());
// app.use(urlencoded({ extended: true }));
app.use(json({ limit: '50mb' }));
app.use(urlencoded({ limit: '50mb', extended: true }));
app.use((req, res, next) => {
  if (req.method === 'OPTIONS') {
    return cors(corsOptionsDelegate)(req, res, () => res.sendStatus(204));
  }
  next();
});
app.use('/uploads', express.static('uploads'));
app.use('/api/crm', routerIndex);
app.use(errorHandler);
const PORT = process.env.PORT || 3012;
  let server;

  process.on('unhandledRejection', (reason) => {
    logger.error(`Unhandled promise rejection: ${reason?.stack || reason}`);
  });

  const shutdown = (signal) => {
    logger.info(`${signal} received, shutting down gracefully`);
    const forceTimer = setTimeout(() => process.exit(1), 15_000);
    forceTimer.unref();
    const closeDb = () => mongoose.connection.close(false).then(() => process.exit(0), () => process.exit(1));
    if (server) {
      server.close(() => {
        closeDb();
      });
    } else {
      closeDb();
    }
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  const startServer = async () => {
    try {
      await connectDB();
      server = app.listen(PORT, '0.0.0.0', () => {
        logger.info(`Server started , running on ${PORT}`);
        if (process.env.DISABLE_SCHEDULERS !== 'true') {
          startCommunicationScheduler();
          startScholarshipSyncScheduler();
        }
      });
      server.keepAliveTimeout = 65_000;
      server.headersTimeout = 66_000;
    } catch (err) {
      logger.error(`Failed to start server: ${err?.message || err}`);
      process.exit(1);
    }
  };

  startServer();

  export default app;
