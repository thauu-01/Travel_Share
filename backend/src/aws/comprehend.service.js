import {
  ComprehendClient,
  DetectSentimentCommand,
  DetectKeyPhrasesCommand
} from '@aws-sdk/client-comprehend';
import { awsConfig } from './aws.config.js';
import { translateText, translateTexts } from './translate.service.js';
import { publishMetric } from './cloudwatch.service.js';

function truncateUtf8Bytes(text = '', maxBytes = 4500) {
  const buf = Buffer.from(String(text || ''), 'utf8');
  if (buf.length <= maxBytes) return String(text || '');
  return buf.subarray(0, maxBytes).toString('utf8');
}

const VI_POSITIVE_TRAVEL_CUES = [
  'mát mẻ', 'trong lành', 'dễ chịu', 'hùng vĩ', 'tuyệt vời', 'tuyệt đẹp', 'đẹp',
  'ngon', 'thân thiện', 'nhiệt tình', 'sạch sẽ', 'yên bình', 'chill', 'đáng đi',
  'hài lòng', 'xuất sắc', 'ấn tượng', 'thoáng mát', 'thơ mộng', 'hợp lý', 'giá rẻ'
];

const VI_NEGATIVE_TRAVEL_CUES = [
  'giá cao', 'hơi đắt', 'quá đắt', 'đắt đỏ', 'đắt', 'mắc', 'chặt chém',
  'hơi mệt', 'mệt', 'lâu', 'chờ lâu', 'đông đúc', 'hơi đông', 'chen chúc',
  'ồn ào', 'tệ', 'dở', 'bẩn', 'dơ', 'chậm', 'thất vọng', 'kẹt xe', 'khó chịu',
  'nóng nực', 'lạnh buốt', 'tốn kém', 'dịch vụ kém'
];

const NOISE_EN_KEY_PHRASES = new Set([
  'long', 'short', 'bit', 'little', 'lot', 'lots', 'way', 'thing', 'things',
  'something', 'anything', 'nothing', 'everything', 'very', 'much', 'many', 'more'
]);

function hasVietnameseChars(text = '') {
  return /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(text);
}

function calibrateSentimentLabel(originalText, comprehendRes) {
  const lower = String(originalText || '').toLowerCase();
  const hasPosCue = VI_POSITIVE_TRAVEL_CUES.some((kw) => lower.includes(kw));
  const hasNegCue = VI_NEGATIVE_TRAVEL_CUES.some((kw) => lower.includes(kw));
  const scores = comprehendRes?.SentimentScore || {};
  const rawLabel = String(comprehendRes?.Sentiment || 'NEUTRAL').toUpperCase();

  let posScore = Number(scores.Positive || 0);
  let negScore = Number(scores.Negative || 0);
  let label = rawLabel;

  if (hasPosCue && !hasNegCue) {
    label = 'POSITIVE';
    posScore = Math.max(posScore, 0.85);
    negScore = Math.min(negScore, 0.05);
  } else if (hasNegCue && !hasPosCue) {
    label = 'NEGATIVE';
    negScore = Math.max(negScore, 0.85);
    posScore = Math.min(posScore, 0.05);
  } else if (rawLabel === 'MIXED') {
    label = posScore >= negScore ? 'POSITIVE' : 'NEGATIVE';
  }

  return { label, posScore, negScore };
}

function dedupePhrases(phrases = [], limit = 6) {
  const seen = new Set();
  const out = [];
  for (const item of phrases) {
    const clean = String(item || '').trim();
    if (clean.length < 2) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Analyze community reviews using Amazon Translate (vi -> en) + Amazon Comprehend
 * (DetectSentiment + DetectKeyPhrases) + Amazon Translate (en -> vi).
 * Dependencies can be injected via `deps` for deterministic unit testing.
 */
export async function analyzeReviewsWithComprehend(reviews = [], context = {}, deps = {}) {
  const cleanReviews = (Array.isArray(reviews) ? reviews : [])
    .map((r) => (typeof r === 'string' ? r.trim() : String(r?.content || '').trim()))
    .filter(Boolean)
    .slice(0, 25);

  if (cleanReviews.length === 0) {
    throw new Error('Không có bình luận hợp lệ để phân tích cảm xúc');
  }

  const startedAt = Date.now();
  const client = deps.comprehendClient || new ComprehendClient({ region: awsConfig.region });
  const translateFn = deps.translateText || translateText;
  const translateBatchFn = deps.translateTexts || translateTexts;

  // 1. Translate each review to English (Amazon Comprehend supports English natively)
  const translatedItems = await Promise.all(
    cleanReviews.map(async (original) => {
      const clipped = original.slice(0, 400);
      const srcLang = hasVietnameseChars(clipped) ? 'vi' : 'auto';
      try {
        const res = await translateFn(clipped, 'en', srcLang);
        return {
          original: clipped,
          english: String(res?.translatedText || clipped).trim()
        };
      } catch {
        return { original: clipped, english: clipped };
      }
    })
  );

  // 2. Run Amazon Comprehend DetectSentiment per review + DetectKeyPhrases on combined text
  const combinedEnglish = truncateUtf8Bytes(
    translatedItems.map((item) => item.english).join('. '),
    4500
  );

  const [sentimentResults, keyPhraseResult] = await Promise.all([
    Promise.all(
      translatedItems.map((item) =>
        client.send(
          new DetectSentimentCommand({
            Text: truncateUtf8Bytes(item.english, 4500),
            LanguageCode: 'en'
          })
        )
      )
    ),
    client
      .send(
        new DetectKeyPhrasesCommand({
          Text: combinedEnglish,
          LanguageCode: 'en'
        })
      )
      .catch(() => ({ KeyPhrases: [] }))
  ]);

  // 3. Aggregate sentiment scores and group pros/cons from original Vietnamese reviews
  let posCount = 0;
  let negCount = 0;
  let mixedCount = 0;
  let neutralCount = 0;
  let posScoreSum = 0;
  let negScoreSum = 0;

  const pros = [];
  const cons = [];
  const seenPros = new Set();
  const seenCons = new Set();

  sentimentResults.forEach((res, idx) => {
    const snippet = translatedItems[idx].original.slice(0, 110);
    const { label, posScore, negScore } = calibrateSentimentLabel(snippet, res);
    posScoreSum += posScore;
    negScoreSum += negScore;

    const normSnippet = snippet.toLowerCase();
    if (label === 'POSITIVE') {
      posCount += 1;
      if (pros.length < 3 && !seenPros.has(normSnippet)) {
        seenPros.add(normSnippet);
        pros.push(snippet);
      }
    } else if (label === 'NEGATIVE') {
      negCount += 1;
      if (cons.length < 3 && !seenCons.has(normSnippet)) {
        seenCons.add(normSnippet);
        cons.push(snippet);
      }
    } else if (label === 'MIXED') {
      mixedCount += 1;
      if (cons.length < 3 && !seenCons.has(normSnippet)) {
        seenCons.add(normSnippet);
        cons.push(snippet);
      }
    } else {
      neutralCount += 1;
    }
  });

  const total = sentimentResults.length;
  const avgPos = posScoreSum / total;
  const avgNeg = negScoreSum / total;

  let positivePercentage = 50;
  if (avgPos + avgNeg >= 0.15) {
    positivePercentage = Math.round((avgPos / (avgPos + avgNeg)) * 100);
  } else if (posCount + negCount > 0) {
    positivePercentage = Math.round((posCount / (posCount + negCount)) * 100);
  }
  positivePercentage = Math.min(100, Math.max(0, positivePercentage));

  let sentiment = 'NEUTRAL';
  if (posCount > 0 && negCount === 0 && positivePercentage >= 65) {
    sentiment = 'POSITIVE';
  } else if (negCount > 0 && posCount === 0 && positivePercentage <= 35) {
    sentiment = 'NEGATIVE';
  } else if (posCount > 0 && negCount > 0) {
    sentiment = positivePercentage >= 75 ? 'POSITIVE' : positivePercentage <= 25 ? 'NEGATIVE' : 'MIXED';
  } else if (mixedCount > 0) {
    sentiment = 'MIXED';
  } else if (neutralCount === total) {
    sentiment = 'NEUTRAL';
  } else if (positivePercentage >= 70) {
    sentiment = 'POSITIVE';
  } else if (positivePercentage <= 35) {
    sentiment = 'NEGATIVE';
  }

  // 4. Extract top key phrases and translate back to Vietnamese
  const rawEnPhrases = (keyPhraseResult?.KeyPhrases || [])
    .filter((kp) => (kp?.Score ?? 1) >= 0.7 && kp?.Text)
    .map((kp) => ({ text: String(kp.Text).trim(), score: kp.Score || 0 }))
    .filter((kp) => kp.text.length >= 3 && !NOISE_EN_KEY_PHRASES.has(kp.text.toLowerCase()))
    .sort((a, b) => b.score - a.score)
    .map((kp) => kp.text);
  const uniqueEnPhrases = dedupePhrases(rawEnPhrases, 6);

  let keyPhrasesVi = [];
  if (uniqueEnPhrases.length > 0) {
    try {
      const translatedBatch = await translateBatchFn(uniqueEnPhrases, 'vi', 'en');
      const cleanedTranslations = (translatedBatch?.translations || uniqueEnPhrases).filter(
        (t) => !NOISE_EN_KEY_PHRASES.has(String(t || '').trim().toLowerCase())
      );
      keyPhrasesVi = dedupePhrases(cleanedTranslations, 6);
    } catch {
      keyPhrasesVi = uniqueEnPhrases;
    }
  }

  const finalPros = pros.length > 0
    ? pros
    : keyPhrasesVi.length > 0 && sentiment !== 'NEGATIVE'
      ? keyPhrasesVi.slice(0, 3).map((kp) => `Điểm nổi bật được nhắc đến: ${kp}`)
      : ['Trải nghiệm thực tế được cộng đồng ghi nhận tích cực'];

  const finalCons = cons.length > 0
    ? cons
    : sentiment === 'POSITIVE'
      ? ['Chưa ghi nhận phản hồi tiêu cực đáng kể (nên đi sớm tránh giờ cao điểm)']
      : ['Một số chi tiết dịch vụ cần lưu ý trước khi ghé thăm'];

  const subject = context.postTitle ? `"${context.postTitle}"` : 'địa điểm này';
  const topicNote = keyPhrasesVi.length > 0
    ? ` Các chủ đề nổi bật: ${keyPhrasesVi.slice(0, 3).join(', ')}.`
    : '';

  const summary = sentiment === 'POSITIVE'
    ? `Đa số đánh giá (${positivePercentage}% tích cực) hài lòng về ${subject}.${topicNote}`
    : sentiment === 'NEGATIVE'
      ? `Phần lớn phản hồi (${100 - positivePercentage}% chưa hài lòng) lưu ý cần cân nhắc khi trải nghiệm ${subject}.${topicNote}`
      : sentiment === 'NEUTRAL'
        ? `Cộng đồng có nhận xét trung lập về ${subject} (${total} bình luận).${topicNote}`
        : `Cộng đồng có đánh giá đa chiều về ${subject} (${positivePercentage}% tích cực).${topicNote}`;

  if (typeof deps.publishMetric === 'function') {
    deps.publishMetric(Date.now() - startedAt);
  } else {
    publishMetric({
      namespace: 'TravelShare/AI',
      metricName: 'BedrockInvokeLatencyMs',
      value: Date.now() - startedAt,
      unit: 'Milliseconds'
    });
  }

  return {
    sentiment,
    positivePercentage,
    pros: finalPros,
    cons: finalCons,
    keyPhrases: keyPhrasesVi,
    summary,
    commentCount: cleanReviews.length,
    analyzedAt: new Date().toISOString(),
    provider: 'amazon-comprehend',
    isMock: false
  };
}

export default {
  analyzeReviewsWithComprehend
};
