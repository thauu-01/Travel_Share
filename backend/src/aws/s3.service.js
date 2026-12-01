import crypto from 'crypto';
import path from 'path';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { isAWSEnabled, awsConfig } from './aws.config.js';
import ApiError from '../utils/apiError.js';

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif'
]);

const ALLOWED_FOLDERS = new Set(['uploads', 'avatars', 'places']);

/**
 * Validate and sanitize upload metadata before generating a presigned URL.
 */
function buildObjectKey(folder, filename, contentType) {
  if (!filename || typeof filename !== 'string') {
    throw ApiError.badRequest('Tên file không hợp lệ');
  }
  if (!ALLOWED_IMAGE_TYPES.has(contentType)) {
    throw ApiError.badRequest('Định dạng ảnh không được hỗ trợ (chỉ nhận JPEG, PNG, WEBP, GIF)');
  }

  const safeFolder = ALLOWED_FOLDERS.has(folder) ? folder : 'uploads';
  const rawExt = path.extname(filename).toLowerCase().replace(/[^a-z0-9.]/g, '');
  const fallbackExt = contentType === 'image/png' ? '.png' : contentType === 'image/webp' ? '.webp' : '.jpg';
  const ext = rawExt || fallbackExt;

  // Include safe stem hint for local mock keyword tagging while ensuring uniqueness via UUID
  const baseSlug = path.basename(filename, path.extname(filename))
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 24);
  const uniqueName = baseSlug ? `${crypto.randomUUID()}-${baseSlug}${ext}` : `${crypto.randomUUID()}${ext}`;

  return `${safeFolder}/${uniqueName}`;
}

function getMockPresignedUrl(key) {
  const filename = path.basename(key);
  return {
    uploadUrl: `/api/upload/mock-s3?key=${encodeURIComponent(key)}`,
    fileKey: key,
    publicUrl: `/api/upload/mock-files/${encodeURIComponent(filename)}`,
    isMock: true
  };
}

async function getRealPresignedUrl(key, contentType) {
  if (!awsConfig.cloudfrontDomain) {
    throw ApiError.internal('CLOUDFRONT_DOMAIN chưa được cấu hình trong biến môi trường');
  }

  const client = new S3Client({ region: awsConfig.region });
  const command = new PutObjectCommand({
    Bucket: awsConfig.s3MediaBucket,
    Key: key,
    ContentType: contentType
  });

  const uploadUrl = await getSignedUrl(client, command, { expiresIn: 300 });
  const cleanDomain = awsConfig.cloudfrontDomain.replace(/^https?:\/\//, '').replace(/\/+$/, '');

  return {
    uploadUrl,
    fileKey: key,
    publicUrl: `https://${cleanDomain}/${key}`,
    isMock: false
  };
}

/**
 * Generate a one-time presigned PUT URL (real S3 or local mock endpoint).
 */
export async function generatePresignedUrl(folder = 'uploads', filename, contentType) {
  const key = buildObjectKey(folder, filename, contentType);

  if (!isAWSEnabled()) {
    console.info('[S3 Mock] Generated mock presigned URL for key:', key);
    return getMockPresignedUrl(key);
  }

  return await getRealPresignedUrl(key, contentType);
}

export default {
  generatePresignedUrl
};
