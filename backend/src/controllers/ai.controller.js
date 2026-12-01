import tripService from '../services/trip.service.js';
import { retrieveAndGenerate } from '../aws/bedrock.rag.service.js';
import ApiResponse from '../utils/apiResponse.js';
import ApiError from '../utils/apiError.js';

/**
 * POST /api/ai/visual-trip-planner
 * Generates a structured multi-day itinerary from a landmark photo + natural language prompt.
 */
export const visualTripPlanner = async (req, res, next) => {
  try {
    const trip = await tripService.generateVisualAITrip(req.user.id, req.body);
    return ApiResponse.success(res, trip, 'Lịch trình đa phương tiện đã được tạo bởi Bedrock AI');
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/ai/rag-search
 * Retrieves grounded Vietnamese travel guide facts from Bedrock Knowledge Base (or local mock RAG).
 */
export const ragSearch = async (req, res, next) => {
  try {
    const { query } = req.body || {};
    if (!query || !query.trim()) {
      throw ApiError.badRequest('query là bắt buộc');
    }

    const result = await retrieveAndGenerate(query.trim());
    return ApiResponse.success(res, result, 'Tra cứu cẩm nang du lịch hoàn tất');
  } catch (err) {
    next(err);
  }
};

export default {
  visualTripPlanner,
  ragSearch
};
