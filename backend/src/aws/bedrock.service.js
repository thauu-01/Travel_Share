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
