import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import { fileURLToPath } from 'url';
import app from '../../../src/app.js';
import { getAppUrl, getAllowedOrigins, awsConfig } from '../../../src/aws/aws.config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');

function httpRequest(targetUrl, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(targetUrl, { method, headers, agent: false }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('AWS Module 6: Route 53 Custom Domain, ACM CloudFormation & App URL/CORS Config', () => {
  let originalEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('getAppUrl() ưu tiên APP_URL, sau đó CUSTOM_DOMAIN / CLOUDFRONT_DOMAIN và fallback localhost', () => {
    delete process.env.APP_URL;
    delete process.env.CUSTOM_DOMAIN;
    delete process.env.CLOUDFRONT_DOMAIN;
    delete process.env.CLIENT_URL;
    assert.strictEqual(getAppUrl(), 'http://localhost:5173');

    process.env.CLOUDFRONT_DOMAIN = 'd123abc.cloudfront.net';
    assert.strictEqual(getAppUrl(), 'https://d123abc.cloudfront.net');

    process.env.CUSTOM_DOMAIN = 'https://travelshare.vn/';
    assert.strictEqual(getAppUrl(), 'https://travelshare.vn');
    assert.strictEqual(awsConfig.customDomain, 'travelshare.vn');

    process.env.APP_URL = 'https://app.travelshare.vn/';
    assert.strictEqual(getAppUrl(), 'https://app.travelshare.vn');
  });

  it('getAllowedOrigins() tự động mở rộng apex + www cho custom domain và hỗ trợ CORS_ORIGINS', () => {
    process.env.CUSTOM_DOMAIN = 'travelshare.vn';
    process.env.CORS_ORIGINS = 'https://admin.travelshare.vn, https://staging.travelshare.vn';

    const origins = getAllowedOrigins();
    assert.ok(origins.includes('https://travelshare.vn'));
    assert.ok(origins.includes('https://www.travelshare.vn'));
    assert.ok(origins.includes('https://admin.travelshare.vn'));
    assert.ok(origins.includes('https://staging.travelshare.vn'));
  });

  it('CORS_STRICT=true cho phép custom domain hợp lệ và từ chối origin lạ', async () => {
    process.env.CORS_STRICT = 'true';
    process.env.CUSTOM_DOMAIN = 'travelshare.vn';

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    try {
      const okRes = await httpRequest(`http://127.0.0.1:${port}/`, {
        headers: { Origin: 'https://travelshare.vn' }
      });
      assert.strictEqual(okRes.status, 200);
      assert.strictEqual(okRes.headers['access-control-allow-origin'], 'https://travelshare.vn');

      const blockedRes = await httpRequest(`http://127.0.0.1:${port}/`, {
        headers: { Origin: 'https://untrusted-site.example' }
      });
      assert.strictEqual(blockedRes.status, 500);
      assert.strictEqual(blockedRes.headers['access-control-allow-origin'], undefined);
    } finally {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('CloudFormation Route 53 + Base Infra & .env.example cấu hình đầy đủ Custom Domain, ACM TLSv1.2 và SES DNS', () => {
    const dnsYml = fs.readFileSync(
      path.join(REPO_ROOT, 'aws/cloudformation/travelshare-route53-dns.yml'),
      'utf8'
    );
    assert.ok(dnsYml.includes('AWS::Route53::HostedZone'));
    assert.ok(dnsYml.includes('AWS::CertificateManager::Certificate'));
    assert.ok(dnsYml.includes('ValidationMethod: DNS'));
    assert.ok(dnsYml.includes('CertificateArn:'));

    const mainYml = fs.readFileSync(
      path.join(REPO_ROOT, 'aws/cloudformation/travelshare-phase1-base-infra.yml'),
      'utf8'
    );
    assert.ok(mainYml.includes('CustomDomainName:'));
    assert.ok(mainYml.includes('CloudFrontAcmCertificateArn:'));
    assert.ok(mainYml.includes('MinimumProtocolVersion: TLSv1.2_2021'));
    assert.ok(mainYml.includes('SslSupportMethod: sni-only'));
    assert.ok(mainYml.includes('HostedZoneId: Z2FDTNDATAQYW2'));
    assert.ok(mainYml.includes('v=spf1 include:amazonses.com ~all'));
    assert.ok(mainYml.includes('v=DMARC1; p=quarantine'));
    assert.strictEqual(mainYml.includes('CloudFrontDistribution.DNSName'), false);

    // Diagram alignment checks: CloudFront Media OAC, S3 Lambda trigger, API Gateway -> SQS, SNS & 3 Alarms
    assert.ok(mainYml.includes('S3MediaOrigin'));
    assert.ok(mainYml.includes("PathPattern: '/uploads/*'"));
    assert.ok(mainYml.includes("PathPattern: '/processed/*'"));
    assert.ok(mainYml.includes('MediaBucketPolicy'));
    assert.ok(mainYml.includes('ImageProcessorFunction'));
    assert.ok(mainYml.includes('LambdaConfigurations'));
    assert.ok(mainYml.includes('VNPayHttpApi'));
    assert.ok(mainYml.includes('IntegrationSubtype: SQS-SendMessage'));
    assert.ok(mainYml.includes('PaymentWorkerFunction'));
    assert.ok(mainYml.includes('ReportBatchItemFailures'));
    assert.ok(mainYml.includes('AdminAlertTopic'));
    assert.ok(mainYml.includes('ModerationFlaggedAlarm'));
    assert.ok(mainYml.includes('BedrockHighLatencyAlarm'));

    const envExample = fs.readFileSync(path.join(REPO_ROOT, 'backend/.env.example'), 'utf8');
    for (const key of ['CUSTOM_DOMAIN=', 'CLOUDFRONT_DOMAIN=', 'APP_URL=', 'SES_DOMAIN=']) {
      assert.ok(envExample.includes(key), `Missing ${key} in backend/.env.example`);
    }
  });
});
