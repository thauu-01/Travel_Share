import dotenv from 'dotenv';
dotenv.config();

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
  s3MediaBucket: process.env.S3_MEDIA_BUCKET || 'travelshare-media-vault-local',
  s3RagBucket: process.env.S3_RAG_BUCKET || 'travelshare-rag-knowledge-local',
  cloudfrontDomain: process.env.CLOUDFRONT_DOMAIN || '',
  bedrockModelId: process.env.BEDROCK_MODEL_ID || 'global.anthropic.claude-haiku-5-5',
  bedrockJsonModelId: process.env.BEDROCK_JSON_MODEL_ID || 'global.anthropic.claude-haiku-4-5-20251001-v1:0',
  bedrockKnowledgeBaseId: process.env.BEDROCK_KNOWLEDGE_BASE_ID || '',
  bedrockRagModelArn: process.env.BEDROCK_RAG_MODEL_ARN || '',
  sqsVnpayQueueUrl: process.env.SQS_VNPAY_QUEUE_URL || '',
  sesDomain: process.env.SES_DOMAIN || '',
  sesFromEmail: process.env.SES_FROM_EMAIL || ''
};

export default {
  isAWSEnabled,
  awsConfig
};
