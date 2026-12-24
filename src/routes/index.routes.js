import { Router } from 'express';
import mongoose from 'mongoose';
import constants from '../helpers/constants.js';

const routes = Router();

import tenantRoute from './tenant.routes.js';
import admissionRoute from './admission.routes.js';
import accountsRoute from './accounts.routes.js';
import batchRoute from './batch.route.js';
import timetableRoute from './timetable.routes.js';
import studentRoute from './student.routes.js';
import assignmentRoute from './assignment.routes.js';
import attendanceRoute from './attendance.routes.js';
import teacherRoute from './teacher.routes.js';
import manageRoute from './manage.routes.js';
import mockexamRoute from './mockExam.routes.js';
import webExamRoute from './webExam.routes.js';
import feedbackRoute from './feedback.routes.js';
import reportRoute from './reports.routes.js';
import dashboardRoute from './dashboard.routes.js';
import performanceRoute from './performance.routes.js';
import communicationRoutes from './communication.routes.js';
import invigiRoutes from './invigilation.routes.js';
import extStudentRoutes from './extStudent.routes.js';
import helpRoutes from './help.routes.js';

routes.get('/health/live', (_req, res) => {
  return res.status(constants.HTTPS_SUCCESS).json({ status: true, uptime: Math.floor(process.uptime()) });
});

routes.get('/health/ready', (_req, res) => {
  const ready = mongoose.connection.readyState === 1;
  return res.status(ready ? constants.HTTPS_SUCCESS : constants.HTTPS_SERVICE_UNAVAILABLE).json({
    status: ready,
    db: ready ? 'connected' : 'disconnected'
  });
});

routes.post('/healthcheck', (req, res) => {
  try {
    return res.status(constants.HTTPS_SUCCESS).send({ status: true, message: `Z7I IMS API works!` });
  } catch (error) {
    return res.status(constants.HTTPS_INTERNAL_ERROR).send({ status: false, message: `Error in Z7I IMS API!`, error: error });
  }
});

routes.use('/ims', tenantRoute);
routes.use('/institue', manageRoute);
routes.use('/admi', admissionRoute);
routes.use('/dashboard', dashboardRoute);
routes.use('/accounts', accountsRoute);
routes.use('/batch', batchRoute);
routes.use('/timetable', timetableRoute);
routes.use('/student', studentRoute);
routes.use('/assignment', assignmentRoute);
routes.use('/attendance', attendanceRoute);
routes.use('/teacher', teacherRoute);
routes.use('/exam', mockexamRoute);
routes.use('/exam-web', webExamRoute);
routes.use('/feedback', feedbackRoute);
routes.use('/reports', reportRoute);
routes.use('/performance', performanceRoute);
routes.use('/communication', communicationRoutes);
routes.use('/invigi', invigiRoutes);
routes.use('/ext/student', extStudentRoutes);
routes.use('/help', helpRoutes);

export default routes;
