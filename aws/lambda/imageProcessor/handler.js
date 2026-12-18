import path from 'path';

const THUMBNAIL_WIDTHS = [150, 600, 1200];
let dbConnected = false;

const REKOGNITION_VI_MAP = {
  nature: 'Thiên nhiên',
  outdoors: 'Ngoài trời',
  scenery: 'Phong cảnh',
  landscape: 'Cảnh quan',
  mountain: 'Núi rừng',
  'mountain range': 'Dãy núi',
  peak: 'Đỉnh núi',
  hill: 'Đồi núi',
  hiking: 'Trekking',
  forest: 'Rừng cây',
  tree: 'Cây xanh',
  vegetation: 'Thảm thực vật',
  plant: 'Thực vật',
  herbal: 'Thảo mộc',
  daisy: 'Hoa cúc',
  blossom: 'Hoa nở',
  grass: 'Bãi cỏ',
  path: 'Lối đi',
  trail: 'Đường mòn',
  summer: 'Mùa hè',
  beach: 'Biển đảo',
  sea: 'Biển',
  ocean: 'Đại dương',
  coast: 'Bờ biển',
  shoreline: 'Bờ biển',
  island: 'Đảo',
  water: 'Sông nước',
  lake: 'Hồ nước',
  river: 'Sông nước',
  waterfall: 'Thác nước',
  boat: 'Du thuyền',
  food: 'Ẩm thực',
  cuisine: 'Ẩm thực',
  meal: 'Món ăn',
  dish: 'Món ăn',
  restaurant: 'Nhà hàng',
  cafe: 'Cà phê',
  coffee: 'Cà phê',
  temple: 'Chùa chiền',
  pagoda: 'Chùa chiền',
  architecture: 'Kiến trúc',
  heritage: 'Di sản',
  culture: 'Văn hóa',
  city: 'Thành phố',
  urban: 'Đô thị',
  building: 'Kiến trúc',
  street: 'Đường phố',
  bridge: 'Cầu',
  hotel: 'Nghỉ dưỡng',
  resort: 'Nghỉ dưỡng',
  sunset: 'Hoàng hôn',
  sunrise: 'Bình minh',
  sky: 'Bầu trời',
  cloud: 'Mây trời',
  flower: 'Hoa',
  park: 'Công viên',
  camping: 'Cắm trại',
  travel: 'Du lịch'
};

async function translateLabelsToVietnamese(labels = [], region = 'ap-southeast-1') {
  if (!Array.isArray(labels) || labels.length === 0) return [];
  const unknown = [];
  const mapped = labels.map((lbl) => {
    const key = String(lbl || '').trim().toLowerCase();
    if (REKOGNITION_VI_MAP[key]) return REKOGNITION_VI_MAP[key];
    unknown.push(lbl);
    return null;
  });

  let translatedUnknown = unknown;
  if (unknown.length > 0) {
    try {
      const { TranslateClient, TranslateTextCommand } = await import('@aws-sdk/client-translate');
      const tClient = new TranslateClient({ region });
      translatedUnknown = await Promise.all(
        unknown.map(async (text) => {
          try {
            const res = await tClient.send(new TranslateTextCommand({
              Text: String(text),
              SourceLanguageCode: 'en',
              TargetLanguageCode: 'vi'
            }));
            const out = String(res?.TranslatedText || text).trim();
            return out ? out.charAt(0).toUpperCase() + out.slice(1) : text;
          } catch {
            return text;
          }
        })
      );
    } catch {
      translatedUnknown = unknown;
    }
  }

  let idx = 0;
  return [...new Set(mapped.map((m) => m || translatedUnknown[idx++]).filter(Boolean))];
}

async function ensureDbConnection(mongoUri) {
  const { default: mongoose } = await import('mongoose');
  if (dbConnected || mongoose.connection.readyState === 1) {
    dbConnected = true;
    return mongoose;
  }
  if (!mongoUri) {
    throw new Error('MONGODB_URI is required to update Post and PostImage metadata');
  }
  await mongoose.connect(mongoUri);
  dbConnected = true;
  return mongoose;
}

async function streamToBuffer(body) {
  if (Buffer.isBuffer(body)) return body;
  if (typeof body?.transformToByteArray === 'function') {
    return Buffer.from(await body.transformToByteArray());
  }
  const chunks = [];
  for await (const chunk of body) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function loadAwsRuntime(region, deps) {
  let commands = deps.commands;
  if (!commands) {
    const [{ GetObjectCommand, PutObjectCommand }, { DetectLabelsCommand, DetectModerationLabelsCommand }] = await Promise.all([
      import('@aws-sdk/client-s3'),
      import('@aws-sdk/client-rekognition')
    ]);
    commands = { GetObjectCommand, PutObjectCommand, DetectLabelsCommand, DetectModerationLabelsCommand };
  }

  let rekogClient = deps.rekogClient;
  if (!rekogClient) {
    const { RekognitionClient } = await import('@aws-sdk/client-rekognition');
    rekogClient = new RekognitionClient({ region });
  }

  let s3Client = deps.s3Client;
  if (!s3Client) {
    const { S3Client } = await import('@aws-sdk/client-s3');
    s3Client = new S3Client({ region });
  }

  return { rekogClient, s3Client, commands };
}

/**
 * Process a single S3 ObjectCreated record.
 * Dependencies can be injected for local unit testing without AWS credentials.
 */
export async function processS3Record(record, deps = {}) {
  const bucket = record?.s3?.bucket?.name;
  const rawKey = record?.s3?.object?.key;
  if (!bucket || !rawKey) {
    return { status: 'IGNORED', reason: 'Missing bucket or key' };
  }

  const key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
  // Guard against infinite recursion when saving resized images under processed/
  if (!key.startsWith('uploads/')) {
    return { status: 'IGNORED', key, reason: 'Outside uploads/ prefix' };
  }

  const region = process.env.AWS_REGION || 'ap-southeast-1';
  const { rekogClient, s3Client, commands } = await loadAwsRuntime(region, deps);

  // 1. Content moderation check
  const modResult = await rekogClient.send(new commands.DetectModerationLabelsCommand({
    Image: { S3Object: { Bucket: bucket, Name: key } },
    MinConfidence: 75
  }));

  if (modResult.ModerationLabels?.length > 0) {
    const moderationLabels = modResult.ModerationLabels.map((l) => l.Name);
    if (typeof deps.onMetric === 'function') {
      await deps.onMetric({ namespace: 'TravelShare/Media', metricName: 'ModerationFlaggedCount', value: 1 });
    } else if (deps.cloudwatchClient || process.env.AWS_LAMBDA_FUNCTION_NAME) {
      try {
        const cwModule = await import('@aws-sdk/client-cloudwatch');
        const cwClient = deps.cloudwatchClient || new cwModule.CloudWatchClient({ region });
        await cwClient.send(new cwModule.PutMetricDataCommand({
          Namespace: 'TravelShare/Media',
          MetricData: [{ MetricName: 'ModerationFlaggedCount', Value: 1, Unit: 'Count' }]
        }));
      } catch (metricErr) {
        console.warn('[imageProcessor] Moderation metric failed:', metricErr.message);
      }
    }

    if (deps.onModerationFlagged) {
      await deps.onModerationFlagged({ bucket, key, moderationLabels });
    } else if (process.env.MONGODB_URI) {
      const mongoose = await ensureDbConnection(process.env.MONGODB_URI);
      const imgDoc = await mongoose.connection.collection('postimages').findOneAndUpdate(
        { s3_key: key },
        { $set: { moderation_status: 'REJECTED' } }
      );
      if (imgDoc?.post_id) {
        await mongoose.connection.collection('posts').updateOne(
          { _id: imgDoc.post_id },
          {
            $set: { status: 'hidden', is_moderated: false },
            $addToSet: { moderation_labels: { $each: moderationLabels } }
          }
        );
      }
    }

    return { status: 'FLAGGED_MODERATION', key, moderationLabels };
  }

  // 2. Scene / object label auto-tagging
  const labelResult = await rekogClient.send(new commands.DetectLabelsCommand({
    Image: { S3Object: { Bucket: bucket, Name: key } },
    MaxLabels: 6,
    MinConfidence: 80
  }));
  const autoTags = (labelResult.Labels || []).map((l) => l.Name);

  // 3. Generate 150px, 600px, 1200px thumbnails and upload to processed/
  const sharpFn = deps.sharp || (await import('sharp')).default;
  const objResp = await s3Client.send(new commands.GetObjectCommand({ Bucket: bucket, Key: key }));
  const inputBuffer = await streamToBuffer(objResp.Body);
  const baseName = path.basename(key, path.extname(key));
  const generatedKeys = [];

  for (const width of THUMBNAIL_WIDTHS) {
    const resizedBuffer = await sharpFn(inputBuffer)
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();

    const targetKey = `processed/${width}w/${baseName}.webp`;
    await s3Client.send(new commands.PutObjectCommand({
      Bucket: bucket,
      Key: targetKey,
      Body: resizedBuffer,
      ContentType: 'image/webp'
    }));
    generatedKeys.push(targetKey);
  }

  // 4. Persist Vietnamese labels to MongoDB PostImage & Post without overwriting ECS-translated tags
  if (deps.onProcessed) {
    await deps.onProcessed({ bucket, key, autoTags, generatedKeys });
  } else if (process.env.MONGODB_URI && autoTags.length > 0) {
    const viTags = await translateLabelsToVietnamese(autoTags, region);
    const mongoose = await ensureDbConnection(process.env.MONGODB_URI);
    const postImagesCol = mongoose.connection.collection('postimages');
    await postImagesCol.updateOne(
      { s3_key: key },
      { $set: { moderation_status: 'APPROVED' } }
    );
    const imgDoc = await postImagesCol.findOneAndUpdate(
      { s3_key: key, $or: [{ labels: { $exists: false } }, { labels: { $size: 0 } }] },
      { $set: { labels: viTags } }
    );
    if (imgDoc?.post_id && viTags.length > 0) {
      await mongoose.connection.collection('posts').updateOne(
        { _id: imgDoc.post_id, $or: [{ tags: { $exists: false } }, { tags: { $size: 0 } }] },
        { $addToSet: { tags: { $each: viTags } } }
      );
    }
  }

  return {
    status: 'PROCESSED',
    key,
    autoTags,
    thumbnails: generatedKeys
  };
}

export const handler = async (event) => {
  const records = event?.Records || [];
  const results = [];
  for (const record of records) {
    results.push(await processS3Record(record));
  }
  return { statusCode: 200, results };
};

export default { handler, processS3Record };
