import express from 'express';
import {
  generateReport,
  generateReportStream,
  askFollowUp,
  saveReport,
  getReports,
  getHealth,
} from '../controllers/reportController.js';
import { requireAuth } from '../middleware/authMiddleware.js';

const router = express.Router();

router.get('/health', getHealth);
router.post('/reports/generate', generateReport);
router.post('/reports/generate-stream', generateReportStream);
router.post('/reports/ask', askFollowUp);
router.post('/reports/save', requireAuth, saveReport);
router.get('/reports', requireAuth, getReports);

export default router;
