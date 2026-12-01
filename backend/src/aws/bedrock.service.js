import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { isAWSEnabled, awsConfig } from './aws.config.js';

const DESTINATION_MOCK_PRESETS = {
  'đà nẵng': {
    label: 'Đà Nẵng',
    activities: [
      { name: 'Bãi biển Mỹ Khê', time: '07:30 - 09:30', note: 'Tắm biển buổi sáng, gửi xe ~5.000đ' },
      { name: 'Bà Nà Hills & Cầu Vàng', time: '10:00 - 16:00', note: 'Vé cáp treo 900.000đ, mang áo khoác' },
      { name: 'Cầu Rồng & Chợ đêm Sơn Trà', time: '19:30 - 21:30', note: 'Thưởng thức Mì Quảng (~45.000đ) và ngắm cầu phun lửa' }
    ]
  },
  'đà lạt': {
    label: 'Đà Lạt',
    activities: [
      { name: 'Đồi Chè Cầu Đất', time: '06:00 - 08:30', note: 'Săn mây sớm và thưởng thức cà phê đồi chè' },
      { name: 'Thác Datanla', time: '09:30 - 12:00', note: 'Vé vào cổng 50.000đ, trải nghiệm máng trượt Alpine Coaster' },
      { name: 'Hồ Xuân Hương & Chợ đêm Đà Lạt', time: '16:30 - 20:30', note: 'Dạo hồ, ăn lẩu gà lá é & uống sữa đậu nành nóng' }
    ]
  },
  'hà nội': {
    label: 'Hà Nội',
    activities: [
      { name: 'Hoàng thành Thăng Long & Văn Miếu', time: '08:00 - 11:30', note: 'Vé tham quan 30.000đ - 70.000đ' },
      { name: 'Phố Cổ & Cà phê Trứng Giảng', time: '14:00 - 17:00', note: 'Thưởng thức cà phê trứng ~40.000đ, dạo 36 phố phường' },
      { name: 'Hồ Hoàn Kiếm & Phố đi bộ', time: '18:30 - 21:30', note: 'Ăn bún chả & kem Tràng Tiền' }
    ]
  },
  'phú quốc': {
    label: 'Phú Quốc',
    activities: [
      { name: 'VinWonders / Grand World Phú Quốc', time: '09:00 - 15:00', note: 'Khám phá Bắc đảo, tham quan Grand World miễn phí' },
      { name: 'Thị trấn Hoàng Hôn & Cáp treo Hòn Thơm', time: '16:00 - 19:00', note: 'Ngắm hoàng hôn Nam đảo đẹp nhất lúc 17:30' },
      { name: 'Chợ đêm Dương Đông', time: '19:30 - 21:30', note: 'Thử bún quậy Kiến Xây & hải sản tươi sống' }
    ]
  },
  'hội an': {
    label: 'Hội An',
    activities: [
      { name: 'Phố cổ Hội An & Chùa Cầu', time: '08:00 - 11:30', note: 'Vé tham quan 80.000đ (5 điểm di tích)' },
      { name: 'Rừng Dừa Bảy Mẫu Cẩm Thanh', time: '14:00 - 16:30', note: 'Trải nghiệm thuyền thúng 150.000đ - 200.000đ' },
      { name: 'Sông Hoài thả hoa đăng & Cao lầu', time: '18:30 - 21:00', note: 'Thử Cao lầu Bà Bé (~45.000đ) và nước Mót' }
    ]
  },
  'huế': {
    label: 'Huế',
    activities: [
      { name: 'Đại Nội Huế (Hoàng Thành)', time: '07:30 - 11:00', note: 'Vé vào cổng 200.000đ/người lớn' },
      { name: 'Lăng Khải Định & Lăng Tự Đức', time: '14:00 - 16:30', note: 'Vé lẻ 150.000đ/lăng hoặc dùng vé combo' },
      { name: 'Chùa Thiên Mụ & Ca Huế Sông Hương', time: '18:00 - 20:30', note: 'Nghe Ca Huế trên thuyền rồng (~100.000đ) và ăn cơm hến' }
    ]
  },
  'nha trang': {
    label: 'Nha Trang',
    activities: [
      { name: 'Tour 3 Đảo (Hòn Mun - Bãi Tranh)', time: '08:30 - 15:00', note: 'Cano + ăn trưa 550.000đ - 750.000đ/khách' },
      { name: 'Tháp Bà Ponagar & Tắm bùn I-Resort', time: '15:30 - 17:30', note: 'Vé Tháp Bà 30.000đ; Tắm bùn 250.000đ' },
      { name: 'Phố biển Trần Phú & Nem nướng Ninh Hòa', time: '18:30 - 21:00', note: 'Thử nem nướng Đặng Văn Quyên (~60.000đ/phần)' }
    ]
  },
  'sapa': {
    label: 'Sapa',
    activities: [
      { name: 'Đỉnh Fansipan Legend', time: '07:30 - 12:00', note: 'Cáp treo khứ hồi 800.000đ; mang áo ấm chống gió' },
      { name: 'Bản Cát Cát', time: '14:00 - 17:00', note: 'Vé vào cổng 150.000đ/người lớn' },
      { name: 'Chợ đêm Sapa & Lẩu cá tầm', time: '18:30 - 21:00', note: 'Thưởng thức lẩu cá tầm (~500.000đ/nồi) và đồ nướng' }
    ]
  },
  'hạ long': {
    label: 'Hạ Long',
    activities: [
      { name: 'Thăm Vịnh Hạ Long (Hang Sửng Sốt - Ti Tốp)', time: '08:00 - 14:00', note: 'Vé thắng cảnh 290.000đ + tàu ghép ~650.000đ' },
      { name: 'Bảo tàng Quảng Ninh', time: '15:00 - 17:00', note: 'Vé vào cổng 40.000đ/người lớn' },
      { name: 'Bãi Cháy & Chả mực giã tay', time: '18:30 - 21:00', note: 'Thử bánh cuốn chả mực Bà Ngân (~60.000đ/suất)' }
    ]
  },
  'hồ chí minh': {
    label: 'TP. Hồ Chí Minh',
    activities: [
      { name: 'Dinh Độc Lập & Bảo tàng Chứng tích', time: '08:00 - 11:30', note: 'Vé vào cổng 40.000đ/điểm' },
      { name: 'Bưu điện Trung tâm & Đường sách Q1', time: '14:00 - 16:30', note: 'Tham quan miễn phí, uống cà phê bệt' },
      { name: 'Xe buýt 2 tầng & Phố đi bộ Nguyễn Huệ', time: '18:30 - 21:30', note: 'Thử cơm tấm sườn bì chả (~70.000đ)' }
    ]
  },
  'ninh bình': {
    label: 'Ninh Bình',
    activities: [
      { name: 'Quần thể Danh thắng Tràng An', time: '07:30 - 11:00', note: 'Vé đò 250.000đ/người lớn (chèo đò ~3 tiếng)' },
      { name: 'Hang Múa (Ngọa Long Sơn)', time: '15:00 - 17:30', note: 'Vé vào cổng 100.000đ, leo 486 bậc ngắm Tam Cốc' },
      { name: 'Đặc sản Cơm cháy & Dê núi Hoa Lư', time: '18:30 - 20:30', note: 'Thưởng thức thịt dê núi (~250.000đ/người)' }
    ]
  },
  'cần thơ': {
    label: 'Cần Thơ',
    activities: [
      { name: 'Chợ nổi Cái Răng', time: '05:30 - 08:00', note: 'Tàu ghép ~100.000đ/người, ăn hủ tiếu trên ghe' },
      { name: 'Nhà cổ Bình Thủy & Cồn Sơn', time: '09:30 - 14:30', note: 'Vé Nhà cổ 20.000đ, xem cá lóc bay Cồn Sơn' },
      { name: 'Bến Ninh Kiều & Vịt nấu chao', time: '18:00 - 20:30', note: 'Dạo cầu đi bộ và ăn vịt nấu chao Thành Giao' }
    ]
  }
};

function detectDestinationFromPrompt(prompt = '') {
  const lower = prompt.toLowerCase();
  for (const [key, preset] of Object.entries(DESTINATION_MOCK_PRESETS)) {
    if (lower.includes(key)) {
      return preset.label;
    }
  }
  const match = prompt.match(/tại\s+"([^"]+)"/i);
  return match?.[1] || 'Đà Lạt';
}

function detectDurationFromPrompt(prompt = '') {
  const match = prompt.match(/(\d+)\s*ngày/i);
  const parsed = match ? parseInt(match[1], 10) : 3;
  return Math.min(7, Math.max(1, Number.isNaN(parsed) ? 3 : parsed));
}

function buildMockTripJson(prompt = '', isVision = false) {
  const destination = detectDestinationFromPrompt(prompt);
  const duration = detectDurationFromPrompt(prompt);
  const key = destination.toLowerCase();
  const baseActivities = (DESTINATION_MOCK_PRESETS[key] || DESTINATION_MOCK_PRESETS['đà lạt']).activities;

  const days = Array.from({ length: duration }, (_, idx) => {
    const dayNum = idx + 1;
    const rotated = [
      baseActivities[idx % baseActivities.length],
      baseActivities[(idx + 1) % baseActivities.length],
      baseActivities[(idx + 2) % baseActivities.length]
    ];

    return {
      day_number: dayNum,
      title: `Ngày ${dayNum}: Khám phá ${destination}`,
      activities: rotated.map((act, aIdx) => ({
        name: aIdx === 0 && dayNum > 1 ? `${act.name} (Góc mới)` : act.name,
        time: act.time,
        note: act.note
      }))
    };
  });

  return JSON.stringify({
    title: isVision
      ? `[Bedrock Vision Mock] Hành trình ${destination} ${duration}N${Math.max(1, duration - 1)}Đ từ ảnh`
      : `[Bedrock Mock] Khám phá ${destination} ${duration} ngày`,
    description: `Lịch trình thông minh được thiết kế kết hợp dữ liệu cẩm nang RAG TravelShare cho ${destination}.`,
    detected_location: destination,
    days
  });
}

function extractAnthropicText(responseBody) {
  const decoded = JSON.parse(new TextDecoder().decode(responseBody));
  return decoded?.content?.[0]?.text || '';
}

/**
 * Invoke Amazon Bedrock (Claude Haiku 5.5 / 4.5) with text prompt.
 * Returns structured mock JSON locally when AWS credentials are not enabled.
 */
export async function invokeBedrockText(prompt, { maxTokens = 1500, modelId = awsConfig.bedrockModelId } = {}) {
  if (!isAWSEnabled()) {
    console.info('[Bedrock Mock] Returning dynamic mock text response');
    return buildMockTripJson(prompt, false);
  }

  const client = new BedrockRuntimeClient({ region: awsConfig.region });
  const command = new InvokeModelCommand({
    modelId,
    contentType: 'application/json',
    body: JSON.stringify({
      anthropic_version: 'bedrock-2023-05-31',
      max_tokens: maxTokens,
      messages: [{ role: 'user', content: prompt }]
    })
  });

  const response = await client.send(command);
  return extractAnthropicText(response.body);
}

/**
 * Invoke Amazon Bedrock Multimodal Vision (image + text prompt).
 * Supports local testing via deterministic mock output when AWS is not enabled.
 */
export async function invokeBedrockMultimodal(
  imageBase64,
  mediaType = 'image/jpeg',
  textPrompt,
  { maxTokens = 1500, modelId = awsConfig.bedrockModelId } = {}
) {
  if (!isAWSEnabled()) {
    console.info('[Bedrock Vision Mock] Returning mock multimodal trip plan');
    return buildMockTripJson(textPrompt, true);
  }

  const cleanBase64 = String(imageBase64 || '').replace(/^data:image\/\w+;base64,/, '');
  const client = new BedrockRuntimeClient({ region: awsConfig.region });
  const command = new InvokeModelCommand({
    modelId,
    contentType: 'application/json',
    body: JSON.stringify({
      anthropic_version: 'bedrock-2023-05-31',
      max_tokens: maxTokens,
      messages: [{
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: mediaType, data: cleanBase64 }
          },
          { type: 'text', text: textPrompt }
        ]
      }]
    })
  });

  const response = await client.send(command);
  return extractAnthropicText(response.body);
}

export default {
  invokeBedrockText,
  invokeBedrockMultimodal
};
