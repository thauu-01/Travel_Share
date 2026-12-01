import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { BedrockAgentRuntimeClient, RetrieveAndGenerateCommand } from '@aws-sdk/client-bedrock-agent-runtime';
import { isAWSEnabled, awsConfig } from './aws.config.js';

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
 * List available curated Vietnamese travel guides in the Knowledge Base.
 */
export async function listRagGuides() {
  return RAG_GUIDES.map((g) => ({
    title: g.title,
    file: g.file,
    s3Uri: `s3://${awsConfig.s3RagBucket}/travel-guides/${g.file}`
  }));
}

/**
 * Query Amazon Bedrock Knowledge Base (RAG) for factual travel guide context.
 * Falls back to reading curated local Markdown guides under aws/rag-data/ when running locally.
 */
export async function retrieveAndGenerate(query) {
  if (!isAWSEnabled() || !awsConfig.bedrockKnowledgeBaseId) {
    console.info('[Bedrock RAG Mock] Querying local curated travel guides:', query);
    const localResult = await readLocalRagKnowledge(query);
    return {
      ...localResult,
      isMock: true
    };
  }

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
    isMock: false
  };
}

export default {
  retrieveAndGenerate,
  listRagGuides
};
