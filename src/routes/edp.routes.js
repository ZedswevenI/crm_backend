import express from 'express';
import multer from 'multer';
import validatetoken from '../middlewares/auth.js';
import { requirePermission } from '../middlewares/permission.js';
import edpController from '../controller/edp.controller.js';

const routes = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

routes.post('/nodes/list', validatetoken, requirePermission('edp:list'), edpController.listNodes);
routes.post('/folders/list', validatetoken, requirePermission('edp:list'), edpController.listFolders);
routes.post('/front-pages/list', validatetoken, requirePermission('edp:list'), edpController.listFrontPages);
routes.post('/folder/create', validatetoken, requirePermission('edp:create'), edpController.createFolder);
routes.post('/document/create', validatetoken, requirePermission('edp:create'), edpController.createDocument);
routes.post('/document/get', validatetoken, requirePermission('edp:view'), edpController.getDocument);
routes.post('/document/update', validatetoken, requirePermission('edp:edit'), edpController.updateDocument);
routes.post('/document/restore-version', validatetoken, requirePermission('edp:edit'), edpController.restoreVersion);
routes.post('/node/rename', validatetoken, requirePermission('edp:edit'), edpController.renameNode);
routes.post('/node/move', validatetoken, requirePermission('edp:edit'), edpController.moveNode);
routes.post('/node/delete', validatetoken, requirePermission('edp:delete'), edpController.deleteNode);
routes.post('/document/import', validatetoken, requirePermission('edp:create'), upload.single('file'), edpController.importDocument);
routes.post('/pdf/upload', validatetoken, requirePermission('edp:create'), upload.single('file'), edpController.importPdf);
routes.get('/pdf/view/:nodeId', validatetoken, requirePermission('edp:view'), edpController.viewPdf);
routes.post('/file/upload', validatetoken, requirePermission('edp:create'), upload.array('files', 20), edpController.uploadFile);
routes.get('/file/view/:nodeId', validatetoken, requirePermission('edp:view'), edpController.downloadOrViewFile);
routes.post('/document/export-docx', validatetoken, requirePermission('edp:export'), edpController.exportDocx);
routes.get('/document/backup/:nodeId', validatetoken, requirePermission('edp:export'), edpController.downloadBackup);

export default routes;
