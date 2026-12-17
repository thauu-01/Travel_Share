import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { S3Client, GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { BedrockAgentRuntimeClient, RetrieveAndGenerateCommand } from '@aws-sdk/client-bedrock-agent-runtime';
import { isAWSEnabled, awsConfig } from './aws.config.js';

const RAG_STOP_WORDS = new Set([
  'cam', 'nang', 'du', 'lich', 'gia', 've', 'gio', 'mo', 'cua', 'dac', 'san',
  'tai', 'nhan', 'dien', 'dia', 'danh', 'trong', 'anh', 'va', 'lap', 'trinh',
  'chi', 'tiet', 'kem', 'thuc', 'te', 'travelshare', 'thong', 'tin', 'diem', 'den'
]);

const S3_RAG_PREFIX = 'travel-guides/';
const S3_CACHE_TTL_MS = 10 * 60 * 1000;
const s3ContentCache = new Map();

export function clearS3RagCache() {
  s3ContentCache.clear();
}

async function bodyToUtf8(body) {
  if (!body) return '';
  if (typeof body === 'string') return body;
  if (Buffer.isBuffer(body)) return body.toString('utf8');
  if (typeof body.transformToString === 'function') {
    return await body.transformToString('utf8');
  }
  const chunks = [];
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function getGuideMetaByFile(fileName = '') {
  const found = RAG_GUIDES.find((g) => g.file.toLowerCase() === String(fileName).toLowerCase());
  if (found) return found;
  const base = String(fileName).replace(/\.md$/i, '').replace(/[-_]+/g, ' ').trim();
  const title = base ? base.charAt(0).toUpperCase() + base.slice(1) : fileName;
  return { file: fileName, title, primary: [normalizeVi(base)], keywords: [] };
}

async function fetchS3Markdown(s3Client, bucket, key) {
  const cacheKey = `${bucket}/${key}`;
  const cached = s3ContentCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.content;
  }

  const res = await s3Client.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: key
    })
  );
  const content = (await bodyToUtf8(res?.Body)).trim();
  s3ContentCache.set(cacheKey, {
    content,
    expiresAt: Date.now() + S3_CACHE_TTL_MS
  });
  return content;
}

async function readS3RagKnowledge(query = '', deps = {}) {
  const bucket = deps.bucket || awsConfig.s3RagBucket;
  const s3Client = deps.s3Client || new S3Client({ region: awsConfig.region });
  const normQuery = normalizeVi(query);
  const matched = findBestMatchingGuide(normQuery);

  // 1. Direct city match -> fetch exact markdown guide from S3 RAGKnowledgeBucket
  if (matched) {
    const key = `${S3_RAG_PREFIX}${matched.file}`;
    const content = await fetchS3Markdown(s3Client, bucket, key);
    const highlights = extractHighlights(content, normQuery);
    return {
      text: content,
      highlights,
      sources: [
        {
          title: `Cẩm nang ${matched.title}`,
          file: matched.file,
          location: `s3://${bucket}/${key}`,
          excerpt: highlights[0] || content.slice(0, 180)
        }
      ],
      provider: 'amazon-s3-rag',
      isMock: false
    };
  }

  // 2. General query -> list travel-guides/*.md in S3 and score by token overlap
  const listRes = await s3Client.send(
    new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: S3_RAG_PREFIX
    })
  );

  const mdKeys = (listRes?.Contents || [])
    .map((obj) => obj?.Key)
    .filter((k) => typeof k === 'string' && k.toLowerCase().endsWith('.md'));

  const queryTokens = normQuery
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !RAG_STOP_WORDS.has(t));
  let bestDoc = null;
  let bestScore = 0;

  if (queryTokens.length > 0) {
    for (const key of mdKeys.slice(0, 20)) {
      try {
        const content = await fetchS3Markdown(s3Client, bucket, key);
        const normContent = normalizeVi(content);
        const score = queryTokens.reduce((acc, tok) => acc + (normContent.includes(tok) ? 1 : 0), 0);
        if (score > bestScore) {
          bestScore = score;
          bestDoc = { key, content };
        }
      } catch {
        // skip unreadable object
      }
    }
  }

  if (bestDoc && bestScore > 0) {
    const fileName = bestDoc.key.replace(S3_RAG_PREFIX, '');
    const meta = getGuideMetaByFile(fileName);
    const highlights = extractHighlights(bestDoc.content, normQuery);
    return {
      text: bestDoc.content,
      highlights,
      sources: [
        {
          title: `Cẩm nang ${meta.title}`,
          file: fileName,
          location: `s3://${bucket}/${bestDoc.key}`,
          excerpt: highlights[0] || bestDoc.content.slice(0, 180)
        }
      ],
      provider: 'amazon-s3-rag',
      isMock: false
    };
  }

  return {
    text: FALLBACK_MOCK_RAG,
    highlights: extractHighlights(FALLBACK_MOCK_RAG),
    sources: [],
    provider: 'amazon-s3-rag',
    isMock: false
  };
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCAL_RAG_DIR = path.resolve(__dirname, '../../../aws/rag-data');

const RAG_GUIDES = [
  { file: 'danang.md', title: 'Đà Nẵng', primary: ['da nang'], keywords: ['ba na', 'my khe', 'cau rong', 'son tra'] },
  { file: 'dalat.md', title: 'Đà Lạt', primary: ['da lat'], keywords: ['ho xuan huong', 'datanla', 'cau dat', 'lam dong'] },
  { file: 'hanoi.md', title: 'Hà Nội', primary: ['ha noi'], keywords: ['hoan kiem', 'van mieu', 'pho co', 'thang long'] },
  { file: 'phuquoc.md', title: 'Phú Quốc', primary: ['phu quoc'], keywords: ['hon thom', 'bai sao', 'duong dong', 'grand world'] },
  { file: 'hoian.md', title: 'Hội An', primary: ['hoi an'], keywords: ['chua cau', 'bay mau', 'my son', 'cao lau', 'quang nam', 'pho co hoi an'] },
  { file: 'hue.md', title: 'Huế', primary: ['hue'], keywords: ['dai noi', 'khai dinh', 'thien mu', 'song huong'] },
  { file: 'nhatrang.md', title: 'Nha Trang', primary: ['nha trang'], keywords: ['ponagar', 'hon mun', 'hon tre', 'khanh hoa'] },
  { file: 'sapa.md', title: 'Sapa', primary: ['sapa', 'sa pa'], keywords: ['fansipan', 'cat cat', 'o quy ho', 'lao cai'] },
  { file: 'halong.md', title: 'Hạ Long', primary: ['ha long'], keywords: ['tuan chau', 'sung sot', 'ti top', 'quang ninh'] },
  { file: 'hcmc.md', title: 'TP. Hồ Chí Minh', primary: ['ho chi minh', 'tphcm', 'tp.hcm', 'sai gon', 'saigon'], keywords: ['dinh doc lap', 'bui vien'] },
  { file: 'ninhbinh.md', title: 'Ninh Bình', primary: ['ninh binh'], keywords: ['trang an', 'hang mua', 'bai dinh', 'tam coc', 'hoa lu'] },
  { file: 'cantho.md', title: 'Cần Thơ', primary: ['can tho'], keywords: ['cai rang', 'ninh kieu', 'binh thuy', 'my khanh'] }
];

const FALLBACK_MOCK_RAG = `Dựa trên cẩm nang du lịch TravelShare:
- Nên đặt vé tham quan sớm trước 08:30 sáng để tránh đông đúc.
- Chuẩn bị tiền mặt lẻ cho gửi xe (5.000đ - 10.000đ) và ăn vặt chợ đêm.
- Ưu tiên các quán ăn đặc sản bản địa được cộng đồng đánh giá cao (40.000đ - 150.000đ/món).`;

function normalizeVi(text = '') {
  return String(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

function extractHighlights(markdownText = '', queryNormalized = '') {
  const lines = markdownText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('- ') || line.startsWith('### '));

  if (!queryNormalized) {
    return lines.filter((l) => l.startsWith('- ')).slice(0, 6);
  }

  const queryTokens = queryNormalized
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);

  const scored = lines
    .filter((line) => line.startsWith('- '))
    .map((line) => {
      const normLine = normalizeVi(line);
      const hits = queryTokens.reduce((acc, tok) => acc + (normLine.includes(tok) ? 1 : 0), 0);
      return { line: line.replace(/^- /, '').replace(/\*\*/g, ''), score: hits };
    })
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, 6).map((item) => item.line);
}

function findBestMatchingGuide(normQuery = '') {
  let bestEntry = null;
  let bestScore = 0;

  for (const entry of RAG_GUIDES) {
    let score = 0;
    for (const pk of entry.primary) {
      if (normQuery.includes(pk)) score += 5;
    }
    for (const kw of entry.keywords) {
      if (normQuery.includes(kw)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestEntry = entry;
    }
  }

  return bestScore > 0 ? bestEntry : null;
}

async function readLocalRagKnowledge(query = '') {
  const normQuery = normalizeVi(query);
  const matched = findBestMatchingGuide(normQuery);

  if (!matched) {
    return {
      text: FALLBACK_MOCK_RAG,
      highlights: extractHighlights(FALLBACK_MOCK_RAG),
      sources: []
    };
  }

  try {
    const content = (await fs.readFile(path.join(LOCAL_RAG_DIR, matched.file), 'utf8')).trim();
    return {
      text: content,
      highlights: extractHighlights(content, normQuery),
      sources: [
        {
          title: `Cẩm nang ${matched.title}`,
          file: matched.file,
          location: `s3://${awsConfig.s3RagBucket}/travel-guides/${matched.file}`
        }
      ]
    };
  } catch {
    return {
      text: FALLBACK_MOCK_RAG,
      highlights: extractHighlights(FALLBACK_MOCK_RAG),
      sources: []
    };
  }
}

/**
 * List available curated Vietnamese travel guides from Amazon S3 (RAGKnowledgeBucket)
 * or static local manifest when running in mock mode.
 */
export async function listRagGuides(deps = {}) {
  const bucket = deps.bucket || awsConfig.s3RagBucket;
  if (isAWSEnabled() || deps.s3Client) {
    try {
      const s3Client = deps.s3Client || new S3Client({ region: awsConfig.region });
      const res = await s3Client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: S3_RAG_PREFIX
        })
      );
      const s3Guides = (res?.Contents || [])
        .map((obj) => obj?.Key)
        .filter((k) => typeof k === 'string' && k.toLowerCase().endsWith('.md'))
        .map((key) => {
          const file = key.replace(S3_RAG_PREFIX, '');
          const meta = getGuideMetaByFile(file);
          return {
            title: meta.title,
            file,
            s3Uri: `s3://${bucket}/${key}`
          };
        });
      if (s3Guides.length > 0) {
        return s3Guides;
      }
    } catch (err) {
      console.warn('[S3 RAG] ListObjectsV2 failed, using static manifest:', err.message);
    }
  }

  return RAG_GUIDES.map((g) => ({
    title: g.title,
    file: g.file,
    s3Uri: `s3://${bucket}/travel-guides/${g.file}`
  }));
}

/**
 * Retrieve grounded Vietnamese travel guide context directly from Amazon S3
 * (`RAGKnowledgeBucket/travel-guides/*.md`) on ECS (avoiding Bedrock Knowledge Base
 * / OpenSearch costs & quota limits), with local fallback when AWS is disabled.
 */
export async function retrieveAndGenerate(query, deps = {}) {
  if (!isAWSEnabled() && !deps.s3Client) {
    console.info('[S3 RAG Mock] Querying local curated travel guides:', query);
    const localResult = await readLocalRagKnowledge(query);
    return {
      ...localResult,
      isMock: true
    };
  }

  // Optional Bedrock Knowledge Base path only when explicitly forced via AI_PROVIDER=bedrock
  if (awsConfig.aiProvider === 'bedrock' && awsConfig.bedrockKnowledgeBaseId && !deps.s3Client) {
    try {
      const client = new BedrockAgentRuntimeClient({ region: awsConfig.region });
      const modelArn =
        awsConfig.bedrockRagModelArn ||
        `arn:aws:bedrock:${awsConfig.region}::foundation-model/${awsConfig.bedrockJsonModelId.replace(/^global\./, '')}`;

      const command = new RetrieveAndGenerateCommand({
        input: { text: query },
        retrieveAndGenerateConfiguration: {
          type: 'KNOWLEDGE_BASE',
          knowledgeBaseConfiguration: {
            knowledgeBaseId: awsConfig.bedrockKnowledgeBaseId,
            modelArn
          }
        }
      });

      const response = await client.send(command);
      const text = response?.output?.text || '';
      const citations = response?.citations || [];
      const sources = citations.flatMap((c) =>
        (c.retrievedReferences || []).map((ref) => ({
          location: ref?.location?.s3Location?.uri || '',
          excerpt: ref?.content?.text?.slice(0, 180) || ''
        }))
      );

      return {
        text,
        highlights: extractHighlights(text),
        sources,
        citations,
        provider: 'bedrock-kb',
        isMock: false
      };
    } catch (err) {
      console.warn('[Bedrock RAG] Failed, falling back to direct Amazon S3 RAG:', err.message);
    }
  }

  try {
    return await readS3RagKnowledge(query, deps);
  } catch (err) {
    console.warn('[S3 RAG] Direct S3 read failed, falling back to local guides:', {
      bucket: awsConfig.s3RagBucket,
      query,
      error: err?.name || err?.message
    });
    const localResult = await readLocalRagKnowledge(query);
    return {
      ...localResult,
      isMock: true
    };
  }
}

export default {
  retrieveAndGenerate,
  listRagGuides,
  clearS3RagCache
};
