import express from 'express';
import {
  generateReport,
  generateReportStream,
  askFollowUp,
  saveReport,
  getReports,
  getHealth,
} from '../controllers/reportController.js';

const router = express.Router();

router.get('/health', getHealth);
router.post('/reports/generate', generateReport);
router.post('/reports/generate-stream', generateReportStream);
router.post('/reports/ask', askFollowUp);
router.post('/reports/save', saveReport);
router.get('/reports', getReports);

export default router;
