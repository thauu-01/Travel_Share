import { TranslateClient, TranslateTextCommand } from '@aws-sdk/client-translate';
import { isAWSEnabled, awsConfig } from './aws.config.js';
import ApiError from '../utils/apiError.js';

const SUPPORTED_SOURCE_LANGUAGES = new Set(['auto', 'vi', 'en', 'ja', 'ko', 'zh', 'fr', 'th', 'es', 'de']);
const SUPPORTED_TARGET_LANGUAGES = new Set(['vi', 'en', 'ja', 'ko', 'zh', 'fr', 'th', 'es', 'de']);
const MAX_TEXT_LENGTH = 5000;

function validateLanguageCodes(sourceLanguage, targetLanguage) {
  const src = String(sourceLanguage || 'vi').trim().toLowerCase();
  const target = String(targetLanguage || 'en').trim().toLowerCase();

  if (!SUPPORTED_SOURCE_LANGUAGES.has(src)) {
    throw ApiError.badRequest(`Ngôn ngữ nguồn không được hỗ trợ: ${src}`);
  }
  if (!SUPPORTED_TARGET_LANGUAGES.has(target)) {
    throw ApiError.badRequest(`Ngôn ngữ đích không được hỗ trợ: ${target}`);
  }
  return { src, target };
}

/**
 * Translate a single text string via Amazon Translate (or local mock when AWS is disabled).
 */
export async function translateText(text, targetLanguage = 'en', sourceLanguage = 'vi') {
  if (typeof text !== 'string' || !text.trim()) {
    throw ApiError.badRequest('Nội dung cần dịch không được để trống');
  }

  const trimmed = text.trim();
  if (trimmed.length > MAX_TEXT_LENGTH) {
    throw ApiError.badRequest(`Nội dung dịch vượt quá giới hạn ${MAX_TEXT_LENGTH} ký tự`);
  }

  const { src, target } = validateLanguageCodes(sourceLanguage, targetLanguage);

  if (src !== 'auto' && src === target) {
    return {
      translatedText: trimmed,
      sourceLanguage: src,
      targetLanguage: target,
      isMock: !isAWSEnabled()
    };
  }

  if (!isAWSEnabled()) {
    console.info(`[Translate Mock] "${trimmed.slice(0, 50)}..." → [${target}]`);
    return {
      translatedText: `[Mock Translation to ${target}] ${trimmed}`,
      sourceLanguage: src,
      targetLanguage: target,
      isMock: true
    };
  }

  const client = new TranslateClient({ region: awsConfig.region });
  const command = new TranslateTextCommand({
    Text: trimmed,
    SourceLanguageCode: src,
    TargetLanguageCode: target
  });

  const response = await client.send(command);
  return {
    translatedText: response.TranslatedText || trimmed,
    sourceLanguage: response.SourceLanguageCode || src,
    targetLanguage: response.TargetLanguageCode || target,
    isMock: false
  };
}

/**
 * Translate an array of strings in parallel.
 */
export async function translateTexts(texts = [], targetLanguage = 'en', sourceLanguage = 'vi') {
  if (!Array.isArray(texts) || texts.length === 0) {
    throw ApiError.badRequest('Danh sách nội dung cần dịch không hợp lệ');
  }
  if (texts.length > 30) {
    throw ApiError.badRequest('Chỉ hỗ trợ dịch tối đa 30 đoạn văn bản mỗi lượt');
  }

  const results = await Promise.all(
    texts.map((item) => {
      if (typeof item !== 'string' || !item.trim()) {
        return { translatedText: '', isMock: !isAWSEnabled() };
      }
      return translateText(item, targetLanguage, sourceLanguage);
    })
  );

  return {
    translations: results.map((r) => r.translatedText),
    sourceLanguage: results.find((r) => r.sourceLanguage)?.sourceLanguage || sourceLanguage,
    targetLanguage,
    isMock: results.some((r) => r.isMock)
  };
}

/**
 * Translate a structured ReviewInsights payload (summary, pros[], cons[]).
 */
export async function translateReviewInsights(insights = {}, targetLanguage = 'en', sourceLanguage = 'vi') {
  const summary = typeof insights.summary === 'string' ? insights.summary.trim() : '';
  const pros = Array.isArray(insights.pros) ? insights.pros.filter((p) => typeof p === 'string' && p.trim()) : [];
  const cons = Array.isArray(insights.cons) ? insights.cons.filter((c) => typeof c === 'string' && c.trim()) : [];

  if (!summary && pros.length === 0 && cons.length === 0) {
    throw ApiError.badRequest('Không có nội dung đánh giá để dịch');
  }

  const [summaryRes, prosRes, consRes] = await Promise.all([
    summary ? translateText(summary, targetLanguage, sourceLanguage) : Promise.resolve({ translatedText: '', isMock: !isAWSEnabled() }),
    pros.length > 0 ? translateTexts(pros, targetLanguage, sourceLanguage) : Promise.resolve({ translations: [], isMock: !isAWSEnabled() }),
    cons.length > 0 ? translateTexts(cons, targetLanguage, sourceLanguage) : Promise.resolve({ translations: [], isMock: !isAWSEnabled() })
  ]);

  return {
    summary: summaryRes.translatedText,
    pros: prosRes.translations,
    cons: consRes.translations,
    sourceLanguage: summaryRes.sourceLanguage || sourceLanguage,
    targetLanguage,
    isMock: Boolean(summaryRes.isMock || prosRes.isMock || consRes.isMock)
  };
}

export default {
  translateText,
  translateTexts,
  translateReviewInsights
};
