import {
  RekognitionClient,
  DetectLabelsCommand,
  DetectModerationLabelsCommand,
  DetectTextCommand
} from '@aws-sdk/client-rekognition';
import { isAWSEnabled, awsConfig } from './aws.config.js';

const KEYWORD_TAG_RULES = [
  { keywords: ['beach', 'sea', 'ocean', 'bien', 'phuquoc', 'nhatrang', 'mykhe'], tags: ['Beach', 'Sea', 'Coast', 'Nature'] },
  { keywords: ['mountain', 'hill', 'nui', 'fansipan', 'sapa', 'dalat'], tags: ['Mountain', 'Nature', 'Landscape', 'Hiking'] },
  { keywords: ['food', 'eat', 'pho', 'bun', 'banh', 'monan', 'amthuc'], tags: ['Food', 'Cuisine', 'Culinary'] },
  { keywords: ['temple', 'pagoda', 'chua', 'hoian', 'hue', 'citadel'], tags: ['Architecture', 'Heritage', 'Culture'] },
  { keywords: ['sunset', 'sunrise', 'hoanghon', 'binhminh'], tags: ['Sunset', 'Sky', 'Scenery'] }
];

const DEFAULT_MOCK_TAGS = ['Travel', 'Nature', 'Outdoors', 'Landscape'];

function generateMockAnalysis(key = '') {
  const lowerKey = key.toLowerCase();

  // Allow deterministic local testing of content moderation flagging
  if (lowerKey.includes('nsfw_test') || lowerKey.includes('flagged_test')) {
    return {
      labels: [],
      isFlagged: true,
      moderationLabels: ['Explicit Content (Mock Test)'],
      isMock: true
    };
  }

  const matchedTags = [];
  for (const rule of KEYWORD_TAG_RULES) {
    if (rule.keywords.some((kw) => lowerKey.includes(kw))) {
      matchedTags.push(...rule.tags);
    }
  }

  const labels = matchedTags.length > 0
    ? [...new Set(matchedTags)].slice(0, 6)
    : DEFAULT_MOCK_TAGS;

  return {
    labels,
    isFlagged: false,
    moderationLabels: [],
    isMock: true
  };
}

/**
 * Analyze an S3 object for content moderation and scene auto-tagging via Amazon Rekognition.
 * Falls back cleanly to deterministic mock tagging when running locally without AWS credentials.
 */
export async function detectImageLabels(bucket, key) {
  if (!isAWSEnabled()) {
    console.info('[Rekognition Mock] Analyzing image locally:', key);
    return generateMockAnalysis(key);
  }

  const targetBucket = bucket || awsConfig.s3MediaBucket;
  const client = new RekognitionClient({ region: awsConfig.region });

  // 1. Check content moderation first
  const modResult = await client.send(new DetectModerationLabelsCommand({
    Image: { S3Object: { Bucket: targetBucket, Name: key } },
    MinConfidence: 75
  }));

  if (modResult.ModerationLabels?.length > 0) {
    return {
      labels: [],
      isFlagged: true,
      moderationLabels: modResult.ModerationLabels.map((l) => l.Name),
      isMock: false
    };
  }

  // 2. Detect scene/object labels for auto-tagging
  const labelResult = await client.send(new DetectLabelsCommand({
    Image: { S3Object: { Bucket: targetBucket, Name: key } },
    MaxLabels: 6,
    MinConfidence: 80
  }));

  return {
    labels: (labelResult.Labels || []).map((l) => l.Name),
    isFlagged: false,
    moderationLabels: [],
    isMock: false
  };
}

/**
 * Analyze raw base64 image bytes with Amazon Rekognition DetectLabels + DetectText
 * for Visual Trip Planner landmark/scene recognition (supports JPEG/PNG).
 */
export async function analyzeImageBytes(imageBase64, deps = {}) {
  const cleanBase64 = String(imageBase64 || '').replace(/^data:image\/[\w.+-]+;base64,/i, '').trim();
  if (!cleanBase64) {
    return { labels: [], detectedTexts: [], isMock: !isAWSEnabled() };
  }

  if (!isAWSEnabled() && !deps.rekognitionClient) {
    console.info('[Rekognition Mock] Analyzing uploaded image bytes locally');
    return {
      labels: ['Travel', 'Landscape', 'Nature', 'Outdoors'],
      detectedTexts: [],
      isMock: true
    };
  }

  const imageBytes = Buffer.from(cleanBase64, 'base64');
  const client = deps.rekognitionClient || new RekognitionClient({ region: awsConfig.region });

  const [labelRes, textRes] = await Promise.all([
    client
      .send(
        new DetectLabelsCommand({
          Image: { Bytes: imageBytes },
          MaxLabels: 12,
          MinConfidence: 70
        })
      )
      .catch((err) => {
        console.warn('[Rekognition] DetectLabels on bytes failed:', err.message);
        return { Labels: [] };
      }),
    client
      .send(
        new DetectTextCommand({
          Image: { Bytes: imageBytes }
        })
      )
      .catch((err) => {
        console.warn('[Rekognition] DetectText on bytes failed:', err.message);
        return { TextDetections: [] };
      })
  ]);

  const labels = [...new Set((labelRes?.Labels || []).map((l) => l?.Name).filter(Boolean))];
  const detectedTexts = [
    ...new Set(
      (textRes?.TextDetections || [])
        .filter((t) => (t?.Type === 'LINE' || t?.Type === 'WORD') && (t?.Confidence ?? 100) >= 60 && t?.DetectedText)
        .map((t) => String(t.DetectedText).trim())
        .filter((txt) => txt.length >= 2)
    )
  ];

  console.info('[Rekognition Vision] Detected:', { labels, detectedTexts });

  return {
    labels,
    detectedTexts,
    isMock: false
  };
}

export default {
  detectImageLabels,
  analyzeImageBytes
};
