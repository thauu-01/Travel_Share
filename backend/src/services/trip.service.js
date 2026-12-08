import tripRepository from '../repositories/trip.repository.js';
import userRepository from '../repositories/user.repository.js';
import placeRepository from '../repositories/place.repository.js';
import { getGeminiClient, getGroqClient } from '../config/ai.config.js';
import { invokeBedrockText, invokeBedrockMultimodal } from '../aws/bedrock.service.js';
import { retrieveAndGenerate } from '../aws/bedrock.rag.service.js';
import { calculateDaysBetween } from '../utils/date.util.js';
import ApiError from '../utils/apiError.js';

function cleanAndParseAIJson(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('Empty AI response');
  }
  const cleaned = rawText.replace(/```json/gi, '').replace(/```/g, '').trim();
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  return JSON.parse(jsonMatch ? jsonMatch[0] : cleaned);
}

class TripService {
  async getAllUserTrips(userId) {
    return await tripRepository.getUserTrips(userId);
  }

  async getMyTripsBrief(userId) {
    return await tripRepository.getUserTripsBrief(userId);
  }

  async getTripById(tripId, currentUser = null) {
    const trip = await tripRepository.getTripByIdWithDetails(tripId);
    if (!trip) throw ApiError.notFound('Không tìm thấy lịch trình');

    if (trip.start_date && trip.end_date) {
      const calculatedDays = calculateDaysBetween(trip.start_date, trip.end_date);
      if (trip.total_days !== calculatedDays) {
        trip.total_days = calculatedDays;
        await trip.save();
      }
    }

    const isOwner = currentUser && String(trip.user_id) === String(currentUser.id);
    const isAttachedToPost = await tripRepository.isAttachedToPublicPost(trip.id || trip._id);

    if (!isOwner && !trip.is_public && !isAttachedToPost) {
      throw ApiError.forbidden('Lịch trình này ở chế độ riêng tư và chưa được đính kèm bài viết nào');
    }

    return trip;
  }

  async createTrip(userId, { title, description, start_date, end_date, is_public }) {
    const totalDays = (start_date && end_date) ? calculateDaysBetween(start_date, end_date) : 1;

    const trip = await tripRepository.create({
      title: title.trim(),
      description: description ? description.trim() : '',
      start_date: start_date || null,
      end_date: end_date || null,
      total_days: totalDays,
      is_public: Boolean(is_public),
      user_id: userId
    });

    for (let i = 1; i <= totalDays; i++) {
      await tripRepository.createTripDay({
        trip_id: trip.id || trip._id,
        day_number: i,
        note: `Ngày ${i}`
      });
    }

    return await tripRepository.getTripByIdWithDetails(trip.id || trip._id);
  }

  async updateTrip(tripId, userId, { title, description, start_date, end_date, is_public }) {
    const trip = await tripRepository.findById(tripId);
    if (!trip) throw ApiError.notFound('Không tìm thấy lịch trình');

    if (String(trip.user_id) !== String(userId)) {
      throw ApiError.forbidden('Bạn không có quyền chỉnh sửa lịch trình này');
    }

    if (title) trip.title = title.trim();
    if (description !== undefined) trip.description = description.trim();
    if (is_public !== undefined) trip.is_public = Boolean(is_public);

    if (start_date) trip.start_date = start_date;
    if (end_date) trip.end_date = end_date;
    if (trip.start_date && trip.end_date) {
      trip.total_days = calculateDaysBetween(trip.start_date, trip.end_date);
    }

    await trip.save();
    return await tripRepository.getTripByIdWithDetails(trip.id || trip._id);
  }

  async deleteTrip(tripId, userId, userRole) {
    const trip = await tripRepository.findById(tripId);
    if (!trip) throw ApiError.notFound('Không tìm thấy lịch trình');

    if (String(trip.user_id) !== String(userId) && userRole !== 'admin') {
      throw ApiError.forbidden('Bạn không có quyền xóa lịch trình này');
    }

    await tripRepository.deleteTripDays(trip.id || trip._id);
    await trip.deleteOne();
    return { message: 'Xóa lịch trình thành công' };
  }

  async addDay(tripId, userId, { title, description, note }) {
    const trip = await tripRepository.findById(tripId);
    if (!trip) throw ApiError.notFound('Không tìm thấy lịch trình');
    if (String(trip.user_id) !== String(userId)) throw ApiError.forbidden('Không có quyền');

    const nextDayNumber = (trip.total_days || 0) + 1;
    const day = await tripRepository.createTripDay({
      trip_id: trip.id || trip._id,
      day_number: nextDayNumber,
      note: note || title || description || `Ngày ${nextDayNumber}`
    });

    trip.total_days = nextDayNumber;
    await trip.save();

    return day;
  }

  async addPlaceToDay(dayId, userId, { place_id, order_index, note }) {
    const day = await tripRepository.findTripDayById(dayId);
    if (!day) throw ApiError.notFound('Không tìm thấy ngày trong lịch trình');

    const trip = await tripRepository.findById(day.trip_id);
    if (!trip || String(trip.user_id) !== String(userId)) {
      throw ApiError.forbidden('Không có quyền chỉnh sửa');
    }

    const place = await placeRepository.findById(place_id);
    if (!place) throw ApiError.badRequest('Địa điểm không tồn tại');

    return await tripRepository.addPlaceToDay({
      trip_day_id: day.id || day._id,
      place_id: parseInt(place_id),
      order_index: order_index || (day.places?.length || 0) + 1,
      note: note || ''
    });
  }

  async removePlaceFromDay(tripPlaceId, userId) {
    const tripPlace = await tripRepository.findTripPlaceById(tripPlaceId);
    if (!tripPlace) throw ApiError.notFound('Không tìm thấy địa điểm trong lịch trình');

    const day = await tripRepository.findTripDayById(tripPlace.trip_day_id);
    if (!day) throw ApiError.notFound('Không tìm thấy ngày tương ứng');

    const trip = await tripRepository.findById(day.trip_id);
    if (!trip || String(trip.user_id) !== String(userId)) {
      throw ApiError.forbidden('Không có quyền xóa');
    }

    await tripPlace.deleteOne();
    return { message: 'Đã xóa địa điểm khỏi lịch trình' };
  }

  /**
   * Persist AI-generated itinerary JSON to Trip, TripDay, and TripPlace collections.
   */
  async persistGeneratedTrip(userId, generatedJson, fallbackProvince) {
    const daysList = Array.isArray(generatedJson?.days) ? generatedJson.days : [];
    const province = generatedJson?.detected_location || fallbackProvince || 'Việt Nam';

    const trip = await tripRepository.create({
      title: (generatedJson?.title || `Khám phá ${province}`).trim(),
      description: (generatedJson?.description || `Lịch trình thông minh tại ${province}`).trim(),
      total_days: daysList.length || 1,
      is_public: true,
      user_id: userId
    });

    const tripId = trip.id || trip._id;

    for (let i = 0; i < daysList.length; i++) {
      const dayItem = daysList[i];
      const dayNumber = dayItem.day_number || (i + 1);
      const dayDoc = await tripRepository.createTripDay({
        trip_id: tripId,
        day_number: dayNumber,
        note: dayItem.title || `Ngày ${dayNumber}`
      });

      const dayId = dayDoc.id || dayDoc._id;
      const activities = Array.isArray(dayItem.activities) ? dayItem.activities : [];

      for (let j = 0; j < activities.length; j++) {
        const act = activities[j];
        const actName = act.name || `Hoạt động ${j + 1}`;
        const timePrefix = act.time ? `[${act.time}] ` : '';
        await tripRepository.addPlaceToDay({
          trip_day_id: dayId,
          place_id: null,
          custom_place_name: actName,
          custom_province: province,
          order_index: j + 1,
          note: `${timePrefix}${act.note || ''}`.trim()
        });
      }
    }

    return await tripRepository.getTripByIdWithDetails(tripId);
  }

  async generateAITrip(userId, payload = {}) {
    const user = await userRepository.findById(userId);
    if (!user) throw ApiError.notFound('Không tìm thấy người dùng');

    if (user.role !== 'admin' && (user.ai_credits ?? 0) <= 0) {
      throw ApiError.forbidden('Bạn đã hết lượt dùng AI. Vui lòng nâng cấp gói VIP để tiếp tục sử dụng tính năng này.');
    }

    const destination = (payload.destination || payload.province || '').trim();
    if (!destination) {
      throw ApiError.badRequest('Vui lòng chọn điểm đến du lịch');
    }

    const duration = parseInt(payload.duration || payload.total_days || 3, 10);
    const prefParts = [];
    if (payload.preferences) prefParts.push(payload.preferences);
    if (payload.style) prefParts.push(`Phong cách: ${payload.style}`);
    if (payload.budget) prefParts.push(`Ngân sách: ${payload.budget}`);
    if (payload.note) prefParts.push(`Ghi chú thêm: ${payload.note}`);
    const preferences = prefParts.join('. ');

    // 1. Retrieve travel guide context from Bedrock Knowledge Base (RAG)
    let ragContext = '';
    try {
      const ragResult = await retrieveAndGenerate(
        `Thông tin địa điểm, giá vé, giờ mở cửa, đặc sản tại ${destination}`
      );
      ragContext = ragResult?.text || '';
    } catch (err) {
      console.warn('[Bedrock RAG] Failed, continuing without RAG context:', err.message);
    }

    const prompt = `Bạn là chuyên gia thiết kế tour du lịch Việt Nam thông minh.
Hãy tạo một lịch trình du lịch chi tiết tại "${destination}" trong ${duration} ngày.
Yêu cầu & sở thích: "${preferences}".
${ragContext ? `\nDữ liệu tham khảo thực tế từ cẩm nang TravelShare:\n"""\n${ragContext}\n"""\nƯu tiên sử dụng giá vé, giờ mở cửa và địa điểm thực tế từ cẩm nang trên.` : ''}

Định dạng trả về là JSON hợp lệ duy nhất, theo cấu trúc:
{
  "title": "Tên chuyến đi hấp dẫn",
  "description": "Mô tả ngắn về hành trình",
  "days": [
    {
      "day_number": 1,
      "title": "Chủ đề ngày 1",
      "activities": [
        { "name": "Tên địa điểm hoặc hoạt động", "time": "08:00 - 10:00", "note": "Chi tiết lưu ý" }
      ]
    }
  ]
}`;

    let replyJson = null;
    let aiProvider = null;

    // Priority 1: Amazon Bedrock (Claude Haiku / Local Mock)
    try {
      const bedrockText = await invokeBedrockText(prompt);
      replyJson = cleanAndParseAIJson(bedrockText);
      aiProvider = 'bedrock';
    } catch (err) {
      console.warn('Bedrock AI failed, trying Gemini fallback:', err.message);
    }

    // Priority 2: Google Gemini fallback
    if (!replyJson) {
      const gemini = getGeminiClient();
      if (gemini) {
        try {
          const model = gemini.getGenerativeModel({ model: 'gemini-1.5-flash' });
          const result = await model.generateContent(prompt);
          replyJson = cleanAndParseAIJson(result.response.text());
          aiProvider = 'gemini';
        } catch (err) {
          console.warn('Gemini AI failed, trying Groq fallback:', err.message);
        }
      }
    }

    // Priority 3: Groq LLaMA fallback
    if (!replyJson) {
      const groq = getGroqClient();
      if (groq) {
        try {
          const chatCompletion = await groq.chat.completions.create({
            messages: [{ role: 'user', content: prompt }],
            model: 'llama-3.3-70b-versatile',
            response_format: { type: 'json_object' }
          });
          replyJson = cleanAndParseAIJson(chatCompletion.choices[0]?.message?.content || '{}');
          aiProvider = 'groq';
        } catch (err) {
          console.error('Groq AI failed:', err.message);
        }
      }
    }

    if (!replyJson || !Array.isArray(replyJson.days) || replyJson.days.length === 0) {
      throw ApiError.internal('Hệ thống AI đang bận hoặc quá tải, vui lòng thử lại sau giây lát.');
    }

    if (user.role !== 'admin') {
      await userRepository.deductAiCredit(userId);
    }

    // Return raw JSON directly if caller explicitly requested raw format (e.g., API preview),
    // otherwise persist Trip/TripDay/TripPlace for seamless navigation to TripPlannerPage.
    if (payload.save_trip === false) {
      return { ...replyJson, ai_provider: aiProvider };
    }

    const savedTrip = await this.persistGeneratedTrip(userId, replyJson, destination);
    return savedTrip;
  }

  /**
   * Multimodal Vision Trip Planner via Amazon Bedrock (Image + Text Prompt -> Structured Trip).
   */
  async generateVisualAITrip(userId, payload = {}) {
    const user = await userRepository.findById(userId);
    if (!user) throw ApiError.notFound('Không tìm thấy người dùng');

    if (user.role !== 'admin' && (user.ai_credits ?? 0) <= 0) {
      throw ApiError.forbidden('Bạn đã hết lượt dùng AI. Vui lòng nâng cấp gói VIP để tiếp tục sử dụng tính năng này.');
    }

    const {
      imageBase64,
      mediaType = 'image/jpeg',
      userPrompt = 'Gợi ý lịch trình tham quan địa điểm này và khu vực lân cận',
      duration = 3,
      total_days,
      style,
      budget,
      save_trip = true
    } = payload;

    if (!imageBase64 || typeof imageBase64 !== 'string') {
      throw ApiError.badRequest('Vui lòng tải lên hình ảnh địa danh (imageBase64)');
    }

    const daysCount = parseInt(total_days || duration || 3, 10);
    let ragContext = '';
    try {
      const ragResult = await retrieveAndGenerate(`Cẩm nang du lịch: ${userPrompt}`);
      ragContext = ragResult?.text || '';
    } catch (err) {
      console.warn('[Bedrock RAG] Vision enrichment skipped:', err.message);
    }

    const prompt = `Bạn là trợ lý du lịch thông minh TravelShare.
Hãy phân tích hình ảnh, nhận diện địa danh tại Việt Nam trong ảnh.
Kết hợp yêu cầu của người dùng: "${userPrompt}"${style ? ` | Phong cách: ${style}` : ''}${budget ? ` | Ngân sách: ${budget}` : ''} để lập lịch trình chi tiết trong ${daysCount} ngày.
${ragContext ? `\nTham khảo cẩm nang thực tế:\n"""\n${ragContext}\n"""` : ''}

Trả về DUY NHẤT JSON hợp lệ theo cấu trúc:
{
  "title": "Tên chuyến đi",
  "description": "Mô tả ngắn",
  "detected_location": "Tên tỉnh thành / địa danh nhận diện từ ảnh",
  "days": [
    {
      "day_number": 1,
      "title": "Chủ đề ngày 1",
      "activities": [
        { "name": "Tên địa điểm", "time": "08:00 - 10:00", "note": "Lưu ý" }
      ]
    }
  ]
}`;

    let replyJson = null;
    try {
      const rawText = await invokeBedrockMultimodal(imageBase64, mediaType, prompt);
      replyJson = cleanAndParseAIJson(rawText);
    } catch (err) {
      console.error('Bedrock Visual Trip Planner error:', err.message);
      throw ApiError.internal('Không thể phân tích ảnh để tạo lịch trình lúc này.');
    }

    if (!replyJson || !Array.isArray(replyJson.days) || replyJson.days.length === 0) {
      throw ApiError.internal('Phản hồi AI không đúng định dạng lịch trình.');
    }

    if (user.role !== 'admin') {
      await userRepository.deductAiCredit(userId);
    }

    if (!save_trip) {
      return replyJson;
    }

    return await this.persistGeneratedTrip(userId, replyJson, replyJson.detected_location || 'Việt Nam');
  }
}

const serviceInstance = new TripService();
export { serviceInstance as TripService };
export default serviceInstance;
