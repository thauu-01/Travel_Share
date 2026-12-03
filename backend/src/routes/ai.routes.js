import express from 'express';
import {
  visualTripPlanner,
  ragSearch,
  ragGuides,
  routeMatrix,
  calculateTripRoutes,
  translateContent
} from '../controllers/ai.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { routeLimiter, aiLimiter } from '../middlewares/rateLimiter.middleware.js';

const router = express.Router();

// Multimodal Vision Trip Planner (Image + Prompt -> Structured Trip)
router.post('/visual-trip-planner', authenticate, visualTripPlanner);

// Grounded Vietnamese travel guide lookup via Bedrock Knowledge Base / local RAG
router.post('/rag-search', authenticate, ragSearch);
router.get('/rag-guides', authenticate, ragGuides);

// Amazon Location Service Routes v2 (rate-limited to control AWS costs)
router.post('/route-matrix', authenticate, routeLimiter, routeMatrix);
router.post('/routes', authenticate, routeLimiter, calculateTripRoutes);

// Amazon Translate (rate-limited)
router.post('/translate', authenticate, aiLimiter, translateContent);

export default router;
