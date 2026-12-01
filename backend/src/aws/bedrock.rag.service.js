import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { BedrockAgentRuntimeClient, RetrieveAndGenerateCommand } from '@aws-sdk/client-bedrock-agent-runtime';
import { isAWSEnabled, awsConfig } from './aws.config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCAL_RAG_DIR = path.resolve(__dirname, '../../../aws/rag-data');

const PROVINCE_FILE_MAP = [
  { keywords: ['đà nẵng', 'da nang', 'bà nà', 'mỹ khê', 'cầu rồng'], file: 'danang.md' },
  { keywords: ['đà lạt', 'da lat', 'hồ xuân hương', 'datanla', 'cầu đất'], file: 'dalat.md' },
  { keywords: ['hà nội', 'ha noi', 'hoàn kiếm', 'văn miếu', 'phở'], file: 'hanoi.md' },
  { keywords: ['phú quốc', 'phu quoc', 'hòn thơm', 'bãi sao', 'dương đông'], file: 'phuquoc.md' }
];

const FALLBACK_MOCK_RAG = `Dựa trên cẩm nang du lịch TravelShare:
- Nên đặt vé tham quan sớm trước 08:30 sáng để tránh đông đúc.
- Chuẩn bị tiền mặt lẻ cho gửi xe (5.000đ - 10.000đ) và ăn vặt chợ đêm.
- Ưu tiên các quán ăn đặc sản bản địa được cộng đồng đánh giá cao (40.000đ - 150.000đ/món).`;

async function readLocalRagKnowledge(query = '') {
  const lower = query.toLowerCase();
  const matched = PROVINCE_FILE_MAP.find((entry) =>
    entry.keywords.some((kw) => lower.includes(kw))
  );

  if (!matched) {
    return FALLBACK_MOCK_RAG;
  }

  try {
    const content = await fs.readFile(path.join(LOCAL_RAG_DIR, matched.file), 'utf8');
    return content.trim();
  } catch {
    return FALLBACK_MOCK_RAG;
  }
}

/**
 * Query Amazon Bedrock Knowledge Base (RAG) for factual travel guide context.
 * Falls back to reading curated local Markdown guides under aws/rag-data/ when running locally.
 */
export async function retrieveAndGenerate(query) {
  if (!isAWSEnabled() || !awsConfig.bedrockKnowledgeBaseId) {
    console.info('[Bedrock RAG Mock] Querying local curated travel guides:', query);
    const context = await readLocalRagKnowledge(query);
    return {
      text: context,
      isMock: true
    };
  }

  const client = new BedrockAgentRuntimeClient({ region: awsConfig.region });
  const modelArn = `arn:aws:bedrock:${awsConfig.region}::foundation-model/${awsConfig.bedrockJsonModelId.replace(/^global\./, '')}`;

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
  return {
    text: response?.output?.text || '',
    citations: response?.citations || [],
    isMock: false
  };
}

export default {
  retrieveAndGenerate
};
