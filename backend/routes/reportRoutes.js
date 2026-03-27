import express from 'express';
import { generateReport, saveReport, getReports } from '../controllers/reportController.js';

const router = express.Router();

router.post('/reports/generate', generateReport);
router.post('/reports/save', saveReport);
router.get('/reports', getReports);

export default router;
