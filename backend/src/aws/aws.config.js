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
  cloudfrontDomain: process.env.CLOUDFRONT_DOMAIN || ''
};

export default {
  isAWSEnabled,
  awsConfig
};
