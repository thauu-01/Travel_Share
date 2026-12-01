import express from 'express';
import {
  getPresignedUrl,
  handleMockS3Upload,
  serveMockUploadedFile,
  analyzeUploadedImage
} from '../controllers/upload.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';

const router = express.Router();

// Generate presigned URL for direct upload (S3 or local mock)
router.post('/presign', authenticate, getPresignedUrl);

// Analyze uploaded image via Rekognition (or local mock)
router.post('/analyze', authenticate, analyzeUploadedImage);

// Local mock S3 PUT target (accepts raw binary image payload from browser/client)
router.put(
  '/mock-s3',
  express.raw({ type: ['image/*', 'application/octet-stream'], limit: '10mb' }),
  handleMockS3Upload
);

// Serve local mock-uploaded images
router.get('/mock-files/:filename', serveMockUploadedFile);

export default router;
