import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { isAWSEnabled } from '../../../src/aws/aws.config.js';
import { enqueuePaymentEvent } from '../../../src/aws/sqs.service.js';
import { sendInvoiceEmail, buildInvoiceEmailHtml, sendTransactionalEmail } from '../../../src/aws/ses.service.js';
import emailService from '../../../src/services/email.service.js';
import paymentService from '../../../src/services/payment.service.js';
import paymentRepository from '../../../src/repositories/payment.repository.js';
import userRepository from '../../../src/repositories/user.repository.js';
import { vnpayConfig } from '../../../src/config/vnpay.config.js';
import { sortObject, computeHmacFromSorted } from '../../../src/utils/vnpay.util.js';
import { processSqsPaymentRecord, handler as paymentWorkerHandler } from '../../../../aws/lambda/paymentWorker/handler.js';

function signVNPayParams(params, secret = vnpayConfig.hashSecret) {
  const clone = { ...params };
  delete clone.vnp_SecureHash;
  delete clone.vnp_SecureHashType;
  const sorted = sortObject(clone);
  const vnp_SecureHash = computeHmacFromSorted(sorted, secret);
  return { ...clone, vnp_SecureHash };
}

describe('AWS Module 4: SQS FIFO, SES Invoice, Payment Idempotency & Lambda Worker', () => {
  let originalEnv;
  let originalPaymentRepoMethods;
  let originalUserRepoMethods;

  beforeEach(() => {
    originalEnv = { ...process.env };
    delete process.env.AWS_ACCESS_KEY_ID;
    delete process.env.AWS_EXECUTION_ENV;
    process.env.USE_AWS_MOCK = 'true';

    originalPaymentRepoMethods = {
      findByTxnRef: paymentRepository.findByTxnRef,
      markAsSuccessIfPending: paymentRepository.markAsSuccessIfPending,
      markAsFailedIfPending: paymentRepository.markAsFailedIfPending
    };
    originalUserRepoMethods = {
      addAiCredits: userRepository.addAiCredits,
      findById: userRepository.findById,
      findByIdWithoutPassword: userRepository.findByIdWithoutPassword
    };
  });

  afterEach(() => {
    process.env = originalEnv;
    Object.assign(paymentRepository, originalPaymentRepoMethods);
    Object.assign(userRepository, originalUserRepoMethods);
  });

  it('isAWSEnabled() trả về false ở chế độ local mock', () => {
    assert.strictEqual(isAWSEnabled(), false);
  });

  it('enqueuePaymentEvent từ chối khi thiếu txnRef và chạy localWorker khi ở chế độ mock', async () => {
    await assert.rejects(
      () => enqueuePaymentEvent({ responseCode: '00' }),
      (err) => err.statusCode === 400
    );

    let workerCalledWith = null;
    const res = await enqueuePaymentEvent(
      { txnRef: 'TS_UNIT_001', responseCode: '00' },
      async (payload) => {
        workerCalledWith = payload;
        return { settled: true };
      }
    );

    assert.strictEqual(res.mock, true);
    assert.strictEqual(res.processedLocally, true);
    assert.deepStrictEqual(workerCalledWith, { txnRef: 'TS_UNIT_001', responseCode: '00' });
    assert.deepStrictEqual(res.workerResult, { settled: true });
  });

  it('sendInvoiceEmail & buildInvoiceEmailHtml tạo hóa đơn HTML chuẩn và giả lập SES ở chế độ local', async () => {
    await assert.rejects(
      () => sendInvoiceEmail('invalid-email', { txnRef: 'TS1' }),
      (err) => err.statusCode === 400
    );

    const html = buildInvoiceEmailHtml({
      txnRef: 'TS_INV_99',
      credits: 20,
      amount: 100000,
      orderInfo: 'Goi AI VIP 20 luot',
      paidAt: new Date('2026-12-01T10:00:00Z')
    });
    assert.ok(html.includes('#TS_INV_99'));
    assert.ok(html.includes('+20 lượt'));
    assert.ok(html.includes('100.000đ'));

    const res = await sendInvoiceEmail('traveler@travelshare.vn', {
      txnRef: 'TS_INV_99',
      credits: 20,
      amount: 100000,
      orderInfo: 'Goi AI VIP 20 luot'
    });
    assert.strictEqual(res.mock, true);
    assert.strictEqual(res.toEmail, 'traveler@travelshare.vn');
    assert.strictEqual(res.subject, '[TravelShare] Hóa đơn giao dịch #TS_INV_99');
  });

  it('verifyVnpayCallback chặn callback nếu vnp_Amount không khớp với đơn hàng trong DB', async () => {
    paymentRepository.findByTxnRef = async () => ({
      txn_ref: 'TS_AMT_MISMATCH',
      amount: 50000,
      status: 'pending',
      credits_purchased: 5,
      user_id: { _id: 'u1', email: 'u1@travelshare.vn' }
    });

    const params = signVNPayParams({
      vnp_TmnCode: vnpayConfig.tmnCode,
      vnp_TxnRef: 'TS_AMT_MISMATCH',
      vnp_Amount: '100000', // 1.000đ thay vì 50.000đ * 100
      vnp_ResponseCode: '00',
      vnp_BankCode: 'NCB',
      vnp_TransactionNo: '998877'
    });

    const result = await paymentService.verifyVnpayCallback(params);
    assert.strictEqual(result.isValid, false);
    assert.strictEqual(result.isSuccess, false);
    assert.strictEqual(result.queued, false);
  });

  it('verifyVnpayCallback cộng credits đúng 1 lần dù VNPay gửi IPN trùng lặp (Idempotency)', async () => {
    let dbStatus = 'pending';
    let creditGrantCount = 0;
    const paymentRecord = {
      txn_ref: 'TS_IDEMP_001',
      amount: 50000,
      credits_purchased: 5,
      order_info: 'Thanh toan goi ai_5credits',
      status: 'pending',
      user_id: { _id: 'user-id-1', email: 'vip@travelshare.vn' }
    };

    paymentRepository.findByTxnRef = async () => ({ ...paymentRecord, status: dbStatus });
    paymentRepository.markAsSuccessIfPending = async (txnRef, extraFields) => {
      if (dbStatus !== 'pending' || txnRef !== 'TS_IDEMP_001') {
        return null;
      }
      dbStatus = 'success';
      Object.assign(paymentRecord, extraFields, { status: 'success' });
      return { ...paymentRecord };
    };
    userRepository.addAiCredits = async () => {
      creditGrantCount += 1;
      return { _id: 'user-id-1', ai_credits: 5 * creditGrantCount };
    };
    userRepository.findByIdWithoutPassword = async () => ({ _id: 'user-id-1', email: 'vip@travelshare.vn' });

    const params = signVNPayParams({
      vnp_TmnCode: vnpayConfig.tmnCode,
      vnp_TxnRef: 'TS_IDEMP_001',
      vnp_Amount: '5000000',
      vnp_ResponseCode: '00',
      vnp_BankCode: 'NCB',
      vnp_TransactionNo: '14002211'
    });

    const first = await paymentService.verifyVnpayCallback(params);
    assert.strictEqual(first.isValid, true);
    assert.strictEqual(first.isSuccess, true);
    assert.strictEqual(first.queued, false);
    assert.strictEqual(first.isMockSqs, true);
    assert.strictEqual(creditGrantCount, 1);

    // Replay duplicate IPN
    const second = await paymentService.verifyVnpayCallback(params);
    assert.strictEqual(second.isValid, true);
    assert.strictEqual(second.isSuccess, true);
    assert.strictEqual(creditGrantCount, 1);
  });

  it('Lambda paymentWorker xử lý SQS record thành công, bỏ qua message rác và báo batchItemFailures khi lỗi', async () => {
    const ignored = await processSqsPaymentRecord({ body: '{invalid-json' });
    assert.strictEqual(ignored.status, 'IGNORED');

    let failedRecorded = false;
    const failed = await processSqsPaymentRecord(
      { body: JSON.stringify({ txnRef: 'TS_FAIL_1', responseCode: '24' }) },
      {
        onPaymentFailed: async () => {
          failedRecorded = true;
        }
      }
    );
    assert.strictEqual(failed.status, 'FAILED');
    assert.strictEqual(failedRecorded, true);

    const sentEmails = [];
    const batchResult = await paymentWorkerHandler(
      {
        Records: [
          {
            messageId: 'msg-ok',
            body: JSON.stringify({
              txnRef: 'TS_OK_1',
              responseCode: '00',
              credits: 10,
              amount: 90000
            })
          },
          {
            messageId: 'msg-fail',
            body: JSON.stringify({
              txnRef: 'TS_ERR_1',
              responseCode: '00'
            })
          }
        ]
      },
      {},
      {
        onSettlePayment: async (payload) => {
          if (payload.txnRef === 'TS_ERR_1') {
            throw new Error('Simulated transient MongoDB timeout');
          }
          return {
            settled: true,
            alreadyProcessed: false,
            userEmail: 'buyer@travelshare.vn',
            payment: {
              txn_ref: payload.txnRef,
              credits_granted: 10,
              amount: 90000,
              order_info: 'Goi 10 AI Credits',
              paid_at: new Date()
            }
          };
        },
        sendInvoiceEmail: async (to, invoice) => {
          sentEmails.push({ to, txnRef: invoice.txnRef });
          return { mock: true, MessageId: 'ses-1' };
        }
      }
    );

    assert.strictEqual(sentEmails.length, 1);
    assert.deepStrictEqual(sentEmails[0], { to: 'buyer@travelshare.vn', txnRef: 'TS_OK_1' });
    assert.strictEqual(batchResult.processedCount, 1);
    assert.strictEqual(batchResult.failedCount, 1);
    assert.deepStrictEqual(batchResult.batchItemFailures, [{ itemIdentifier: 'msg-fail' }]);
  });

  it('Lambda paymentWorker hỗ trợ payload thô từ API Gateway -> SQS và tự xác thực chữ ký HMAC-SHA512', async () => {
    const secret = vnpayConfig.hashSecret || 'TEST_SECRET_KEY';
    const signedParams = signVNPayParams({
      vnp_TmnCode: vnpayConfig.tmnCode || 'TRAVELSHARE',
      vnp_TxnRef: 'TS_APIGW_01',
      vnp_Amount: '5000000',
      vnp_ResponseCode: '00',
      vnp_BankCode: 'NCB',
      vnp_TransactionNo: '777888'
    }, secret);
    const rawQuery = new URLSearchParams(signedParams).toString();

    const invalidRes = await processSqsPaymentRecord(
      {
        body: JSON.stringify({
          source: 'apigw-vnpay',
          rawQuery: rawQuery.replace(signedParams.vnp_SecureHash, '0'.repeat(128))
        })
      },
      { vnpayHashSecret: secret }
    );
    assert.strictEqual(invalidRes.status, 'INVALID_SIGNATURE');

    let settledTxn = null;
    const validRes = await processSqsPaymentRecord(
      {
        body: JSON.stringify({
          source: 'apigw-vnpay',
          rawQuery
        })
      },
      {
        vnpayHashSecret: secret,
        onSettlePayment: async (payload) => {
          settledTxn = payload.txnRef;
          return {
            settled: true,
            alreadyProcessed: false,
            userEmail: 'apigw@travelshare.vn',
            payment: {
              txn_ref: payload.txnRef,
              credits_purchased: 5,
              amount: 50000,
              order_info: 'Nang cap 5 luot AI',
              paid_at: new Date()
            }
          };
        },
        sendInvoiceEmail: async () => ({ mock: true, MessageId: 'ses-apigw-1' })
      }
    );
    assert.strictEqual(validRes.status, 'SETTLED');
    assert.strictEqual(settledTxn, 'TS_APIGW_01');
  });

  it('EmailService.sendOtpEmail sử dụng Amazon SES (mock khi local không có SMTP) cho OTP emails', async () => {
    delete process.env.MAIL_USER;
    delete process.env.MAIL_PASSWORD;

    const otpRes = await emailService.sendOtpEmail('otp@travelshare.vn', '123456', 'Minh');
    assert.strictEqual(otpRes.mock, true);
    assert.strictEqual(otpRes.toEmail, 'otp@travelshare.vn');
    assert.ok(otpRes.subject.includes('OTP'));
    assert.ok(otpRes.html.includes('123456'));

    await assert.rejects(
      () => sendTransactionalEmail({ toEmail: 'bad-email', subject: 'Hi', html: '<p>Hi</p>' }),
      (err) => err.statusCode === 400
    );
  });
});
