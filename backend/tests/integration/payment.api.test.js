import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert';
import http from 'http';
import app from '../../src/app.js';
import { generateAccessToken } from '../../src/utils/token.util.js';
import paymentRepository from '../../src/repositories/payment.repository.js';
import userRepository from '../../src/repositories/user.repository.js';
import { vnpayConfig } from '../../src/config/vnpay.config.js';
import { sortObject, computeHmacFromSorted } from '../../src/utils/vnpay.util.js';

function httpRequest(targetUrl, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      targetUrl,
      { method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode,
            json() {
              return JSON.parse(text);
            }
          });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function buildSignedIpnQuery(params) {
  const clone = { ...params };
  const sorted = sortObject(clone);
  const vnp_SecureHash = computeHmacFromSorted(sorted, vnpayConfig.hashSecret);
  return new URLSearchParams({ ...clone, vnp_SecureHash }).toString();
}

describe('Integration: Payment IPN, SQS Idempotency & Status Polling API', () => {
  const validToken = generateAccessToken({ id: 'user-123', email: 'user@travelshare.vn', role: 'user' });
  const origFindByTxnRef = paymentRepository.findByTxnRef;
  const origMarkSuccess = paymentRepository.markAsSuccessIfPending;
  const origAddCredits = userRepository.addAiCredits;
  let server;
  let baseUrl;

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(() => {
    paymentRepository.findByTxnRef = origFindByTxnRef;
    paymentRepository.markAsSuccessIfPending = origMarkSuccess;
    userRepository.addAiCredits = origAddCredits;
  });

  after(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('GET /api/payment/status/:txn_ref từ chối khi chưa đăng nhập (401)', async () => {
    const res = await httpRequest(`${baseUrl}/api/payment/status/TS_NO_AUTH`);
    assert.strictEqual(res.status, 401);
  });

  it('GET /api/payment/vnpay-ipn trả về RspCode 97 khi sai chữ ký HMAC', async () => {
    const res = await httpRequest(
      `${baseUrl}/api/payment/vnpay-ipn?vnp_TxnRef=TS_BAD_SIG&vnp_ResponseCode=00&vnp_SecureHash=tampered_sig`
    );
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json(), { RspCode: '97', Message: 'Invalid Checksum' });
  });

  it('POST /api/payment/vnpay-ipn hỗ trợ webhook body và trả RspCode 97 khi sai chữ ký', async () => {
    const res = await httpRequest(`${baseUrl}/api/payment/vnpay-ipn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vnp_TxnRef: 'TS_POST_BAD',
        vnp_ResponseCode: '00',
        vnp_SecureHash: 'tampered_post_sig'
      })
    });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json(), { RspCode: '97', Message: 'Invalid Checksum' });
  });

  it('GET /api/payment/vnpay-ipn xác thực chữ ký hợp lệ, settle giao dịch qua SQS Mock và cộng credits', async () => {
    let creditsGranted = 0;
    let status = 'pending';

    paymentRepository.findByTxnRef = async () => ({
      txn_ref: 'TS_API_OK_01',
      amount: 50000,
      credits_purchased: 5,
      order_info: 'Nâng cấp 5 lượt AI',
      status,
      user_id: { _id: 'user-123', email: 'buyer@travelshare.vn' }
    });
    paymentRepository.markAsSuccessIfPending = async (txnRef, extraFields) => {
      if (status !== 'pending' || txnRef !== 'TS_API_OK_01') return null;
      status = 'success';
      return {
        txn_ref: txnRef,
        amount: 50000,
        credits_purchased: 5,
        order_info: 'Nâng cấp 5 lượt AI',
        status: 'success',
        paid_at: extraFields.paid_at,
        user_id: { _id: 'user-123', email: 'buyer@travelshare.vn' }
      };
    };
    userRepository.addAiCredits = async (_userId, credits) => {
      creditsGranted += credits;
      return { _id: 'user-123', ai_credits: creditsGranted };
    };

    const query = buildSignedIpnQuery({
      vnp_TmnCode: vnpayConfig.tmnCode,
      vnp_TxnRef: 'TS_API_OK_01',
      vnp_Amount: '5000000',
      vnp_ResponseCode: '00',
      vnp_BankCode: 'NCB',
      vnp_TransactionNo: '555666'
    });

    const res = await httpRequest(`${baseUrl}/api/payment/vnpay-ipn?${query}`);
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.json(), { RspCode: '00', Message: 'Confirm Success' });
    assert.strictEqual(creditsGranted, 5);
  });

  it('GET /api/payment/status/:txn_ref trả về trạng thái giao dịch khi đã đăng nhập đúng chủ sở hữu', async () => {
    paymentRepository.findByTxnRef = async (txnRef) => ({
      txn_ref: txnRef,
      status: 'success',
      amount: 50000,
      credits_purchased: 5,
      user_id: { _id: 'user-123', email: 'user@travelshare.vn' }
    });

    const res = await httpRequest(`${baseUrl}/api/payment/status/TS_POLL_01`, {
      headers: { Authorization: `Bearer ${validToken}` }
    });
    assert.strictEqual(res.status, 200);
    const body = res.json();
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.data.txn_ref, 'TS_POLL_01');
    assert.strictEqual(body.data.status, 'success');
  });
});
