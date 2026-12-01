import express from 'express';
import { visualTripPlanner, ragSearch, ragGuides } from '../controllers/ai.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';

const router = express.Router();

// Multimodal Vision Trip Planner (Image + Prompt -> Structured Trip)
router.post('/visual-trip-planner', authenticate, visualTripPlanner);

// Grounded Vietnamese travel guide lookup via Bedrock Knowledge Base / local RAG
router.post('/rag-search', authenticate, ragSearch);
router.get('/rag-guides', authenticate, ragGuides);

export default router;
