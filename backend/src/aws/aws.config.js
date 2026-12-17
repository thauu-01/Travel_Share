import dotenv from 'dotenv';
dotenv.config();

function normalizeDomainHost(rawDomain = '') {
  return String(rawDomain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
}

/**
 * Resolve canonical public application URL from APP_URL, CUSTOM_DOMAIN, CLOUDFRONT_DOMAIN, or CLIENT_URL.
 */
export function getAppUrl() {
  if (process.env.APP_URL?.trim()) {
    return process.env.APP_URL.trim().replace(/\/+$/, '');
  }
  const host = normalizeDomainHost(process.env.CUSTOM_DOMAIN || process.env.CLOUDFRONT_DOMAIN);
  if (host) {
    return `https://${host}`;
  }
  if (process.env.CLIENT_URL?.trim()) {
    return process.env.CLIENT_URL.trim().replace(/\/+$/, '');
  }
  return 'http://localhost:5173';
}

/**
 * Build allowlisted CORS origins covering local dev, CloudFront domain, Route 53 custom domain, and CORS_ORIGINS.
 */
export function getAllowedOrigins() {
  const origins = new Set([
    'http://localhost:5173',
    'http://127.0.0.1:5173'
  ]);

  const addOrigin = (val) => {
    const trimmed = String(val || '').trim().replace(/\/+$/, '');
    if (!trimmed) return;
    if (/^https?:\/\//i.test(trimmed)) {
      origins.add(trimmed);
    } else {
      origins.add(`https://${trimmed}`);
    }
  };

  addOrigin(process.env.CLIENT_URL);
  addOrigin(process.env.APP_URL);

  const customHost = normalizeDomainHost(process.env.CUSTOM_DOMAIN);
  if (customHost) {
    origins.add(`https://${customHost}`);
    if (!customHost.startsWith('www.')) {
      origins.add(`https://www.${customHost}`);
    }
  }

  const cfHost = normalizeDomainHost(process.env.CLOUDFRONT_DOMAIN);
  if (cfHost) {
    origins.add(`https://${cfHost}`);
    if (!cfHost.endsWith('.cloudfront.net') && !cfHost.startsWith('www.')) {
      origins.add(`https://www.${cfHost}`);
    }
  }

  if (process.env.CORS_ORIGINS) {
    process.env.CORS_ORIGINS.split(',').forEach(addOrigin);
  }

  return [...origins];
}

/**
 * Determine whether real AWS SDK calls should be used.
 * Keeps local development in Mock Mode unless USE_AWS_MOCK !== 'true'
 * and both AWS_REGION and credentials (access key or ECS task role) exist.
 */
export function isAWSEnabled() {
  if (process.env.USE_AWS_MOCK === 'true') {
    return false;
  }
  const hasRegion = Boolean(process.env.AWS_REGION?.trim());
  const hasCredentials = Boolean(
    process.env.AWS_ACCESS_KEY_ID?.trim() ||
    process.env.AWS_EXECUTION_ENV ||
    process.env.ECS_CONTAINER_METADATA_URI_V4
  );
  return hasRegion && hasCredentials;
}

export const awsConfig = {
  region: process.env.AWS_REGION || 'ap-southeast-1',
  get aiProvider() {
    return (process.env.AI_PROVIDER || 'aws-native').trim().toLowerCase();
  },
  s3MediaBucket: process.env.S3_MEDIA_BUCKET || 'travelshare-media-vault-local',
  s3RagBucket: process.env.S3_RAG_BUCKET || 'travelshare-rag-knowledge-local',
  cloudfrontDomain: process.env.CLOUDFRONT_DOMAIN || '',
  get customDomain() {
    return normalizeDomainHost(process.env.CUSTOM_DOMAIN || '');
  },
  get appUrl() {
    return getAppUrl();
  },
  bedrockModelId: process.env.BEDROCK_MODEL_ID || 'global.anthropic.claude-haiku-4-5-20251001-v1:0',
  bedrockJsonModelId: process.env.BEDROCK_JSON_MODEL_ID || 'global.anthropic.claude-haiku-4-5-20251001-v1:0',
  bedrockKnowledgeBaseId: process.env.BEDROCK_KNOWLEDGE_BASE_ID || '',
  bedrockRagModelArn: process.env.BEDROCK_RAG_MODEL_ARN || '',
  sqsVnpayQueueUrl: process.env.SQS_VNPAY_QUEUE_URL || '',
  sesDomain: process.env.SES_DOMAIN || '',
  sesFromEmail: process.env.SES_FROM_EMAIL || ''
};

export default {
  isAWSEnabled,
  getAppUrl,
  getAllowedOrigins,
  awsConfig
};
