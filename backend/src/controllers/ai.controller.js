import tripService from '../services/trip.service.js';
import { retrieveAndGenerate, listRagGuides } from '../aws/bedrock.rag.service.js';
import { calculateRouteMatrix, calculateRoutes, optimizeWaypointOrder } from '../aws/location.service.js';
import { translateText, translateTexts, translateReviewInsights } from '../aws/translate.service.js';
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

/**
 * GET /api/ai/rag-guides
 * Lists curated travel guides available in the Bedrock Knowledge Base.
 */
export const ragGuides = async (req, res, next) => {
  try {
    const guides = await listRagGuides();
    return ApiResponse.success(res, guides, 'Danh sách cẩm nang RAG');
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/ai/route-matrix
 * Computes N x N travel distance/duration matrix and optimized Nearest-Neighbor order via Amazon Location Routes v2.
 */
export const routeMatrix = async (req, res, next) => {
  try {
    const { waypoints, travelMode = 'Car' } = req.body || {};
    const matrixResult = await calculateRouteMatrix(waypoints, travelMode);
    const optimization = optimizeWaypointOrder(matrixResult.waypoints, matrixResult.routeMatrix);

    return ApiResponse.success(
      res,
      {
        travelMode: matrixResult.travelMode,
        isMock: matrixResult.isMock,
        routeMatrix: matrixResult.routeMatrix,
        ...optimization
      },
      'Tính toán ma trận lộ trình hoàn tất'
    );
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/ai/routes
 * Computes realistic road route geometry and turn-by-turn steps via Amazon Location Routes v2.
 */
export const calculateTripRoutes = async (req, res, next) => {
  try {
    const { origin, destination, waypoints = [], travelMode = 'Car' } = req.body || {};
    const routeData = await calculateRoutes({ origin, destination, waypoints, travelMode });
    return ApiResponse.success(res, routeData, 'Tính đường đi hoàn tất');
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/ai/translate
 * Translates plain text, text arrays, or ReviewInsights payloads via Amazon Translate (or local mock).
 */
export const translateContent = async (req, res, next) => {
  try {
    const { text, texts, insights, targetLanguage = 'en', sourceLanguage = 'vi' } = req.body || {};

    if (insights && typeof insights === 'object') {
      const translated = await translateReviewInsights(insights, targetLanguage, sourceLanguage);
      return ApiResponse.success(res, translated, 'Dịch nội dung đánh giá hoàn tất');
    }

    if (Array.isArray(texts)) {
      const translated = await translateTexts(texts, targetLanguage, sourceLanguage);
      return ApiResponse.success(res, translated, 'Dịch danh sách văn bản hoàn tất');
    }

    const translated = await translateText(text, targetLanguage, sourceLanguage);
    return ApiResponse.success(res, translated, 'Dịch văn bản hoàn tất');
  } catch (err) {
    next(err);
  }
};

export default {
  visualTripPlanner,
  ragSearch,
  ragGuides,
  routeMatrix,
  calculateTripRoutes,
  translateContent
};
