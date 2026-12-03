import crypto from 'crypto';

let dbConnected = false;

async function ensureDbConnection(mongoUri) {
  const { default: mongoose } = await import('mongoose');
  if (dbConnected || mongoose.connection.readyState === 1) {
    dbConnected = true;
    return mongoose;
  }
  if (!mongoUri) {
    throw new Error('MONGODB_URI is required to settle VNPay payment in paymentWorker');
  }
  await mongoose.connect(mongoUri);
  dbConnected = true;
  return mongoose;
}

function sortObject(obj) {
  const sorted = {};
  const keys = [];
  for (const key in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      keys.push(encodeURIComponent(key));
    }
  }
  keys.sort();
  for (const key of keys) {
    const rawKey = decodeURIComponent(key);
    sorted[key] = encodeURIComponent(obj[rawKey]).replace(/%20/g, '+');
  }
  return sorted;
}

export function verifyVnpaySignature(rawParams = {}, hashSecret = process.env.VNPAY_HASH_SECRET) {
  const secret = String(hashSecret || '').trim();
  const providedHash = String(rawParams?.vnp_SecureHash || '').trim().toLowerCase();
  if (!secret || !providedHash) {
    return false;
  }

  const vnpOnly = {};
  for (const [k, v] of Object.entries(rawParams)) {
    if (k.startsWith('vnp_') && k !== 'vnp_SecureHash' && k !== 'vnp_SecureHashType' && v !== undefined && v !== null) {
      vnpOnly[k] = v;
    }
  }

  const sorted = sortObject(vnpOnly);
  const signData = Object.keys(sorted)
    .map((k) => `${k}=${sorted[k]}`)
    .join('&');

  const expectedHash = crypto
    .createHmac('sha512', secret)
    .update(Buffer.from(signData, 'utf-8'))
    .digest('hex')
    .toLowerCase();

  if (expectedHash.length !== providedHash.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(expectedHash, 'utf8'), Buffer.from(providedHash, 'utf8'));
}

function parseQueryStringToObject(rawQuery = '') {
  const cleaned = String(rawQuery || '').replace(/^\?/, '').trim();
  if (!cleaned) return {};
  const params = new URLSearchParams(cleaned);
  const out = {};
  for (const [k, v] of params.entries()) {
    out[k] = v;
  }
  return out;
}

/**
 * Normalize SQS message bodies from:
 * 1) API Gateway HTTP API -> SQS integration ({ source: 'apigw-vnpay', rawQuery, rawBody })
 * 2) Raw VNPay parameter objects / query strings (vnp_TxnRef, vnp_SecureHash, ...)
 * 3) Internal backend-enqueued JSON ({ txnRef, responseCode, ... })
 */
export function parseRawPaymentPayload(rawBody) {
  let parsed = rawBody;
  if (typeof rawBody === 'string') {
    const trimmed = rawBody.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('{')) {
      parsed = JSON.parse(trimmed);
    } else if (trimmed.includes('vnp_TxnRef=')) {
      parsed = parseQueryStringToObject(trimmed);
    } else {
      throw new Error('Unsupported SQS body format');
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    return null;
  }

  // Handle API Gateway direct SQS wrapper
  let fromApiGateway = false;
  if (parsed.source === 'apigw-vnpay' || parsed.rawQuery !== undefined || parsed.rawBody !== undefined) {
    fromApiGateway = true;
    let extracted = {};
    if (parsed.rawQuery) {
      extracted = { ...extracted, ...parseQueryStringToObject(parsed.rawQuery) };
    }
    if (parsed.rawBody && typeof parsed.rawBody === 'string' && parsed.rawBody.trim()) {
      const b = parsed.rawBody.trim();
      if (b.startsWith('{')) {
        extracted = { ...extracted, ...JSON.parse(b) };
      } else if (b.includes('=')) {
        extracted = { ...extracted, ...parseQueryStringToObject(b) };
      }
    } else if (parsed.rawBody && typeof parsed.rawBody === 'object') {
      extracted = { ...extracted, ...parsed.rawBody };
    }
    parsed = extracted;
  }

  // Normalize VNPay raw fields -> unified internal shape while retaining rawParams for HMAC verification
  if (parsed.vnp_TxnRef) {
    return {
      txnRef: parsed.vnp_TxnRef,
      responseCode: parsed.vnp_ResponseCode || '00',
      bankCode: parsed.vnp_BankCode || null,
      transactionNo: parsed.vnp_TransactionNo || null,
      paidAmountVnd: parsed.vnp_Amount !== undefined ? Number(parsed.vnp_Amount) / 100 : null,
      hasSignature: Boolean(parsed.vnp_SecureHash),
      fromApiGateway,
      rawParams: parsed
    };
  }

  return {
    ...parsed,
    hasSignature: Boolean(parsed.vnp_SecureHash),
    fromApiGateway
  };
}

export function buildInvoiceEmailHtml(invoiceData) {
  const { txnRef, credits = 0, amount = 0, orderInfo = 'Nâng cấp AI Credits VIP', paidAt } = invoiceData;
  const formattedAmount = Number(amount).toLocaleString('vi-VN');
  const formattedTime = paidAt ? new Date(paidAt).toLocaleString('vi-VN') : new Date().toLocaleString('vi-VN');

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
    </head>
    <body style="margin:0;padding:0;background:#f1f5f9;font-family:'Segoe UI',sans-serif;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:36px 0;">
        <tr>
          <td align="center">
            <table width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
              <tr>
                <td style="background:linear-gradient(135deg,#059669,#2563eb);padding:28px 36px;text-align:center;">
                  <div style="font-size:24px;font-weight:800;color:#fff;">✈️ TravelShare</div>
                  <div style="color:rgba(255,255,255,0.9);font-size:13px;margin-top:6px;">Biên lai Thanh toán Điện tử (Amazon SES)</div>
                </td>
              </tr>
              <tr>
                <td style="padding:32px 36px;">
                  <h2 style="margin:0 0 12px;font-size:20px;color:#0f172a;">Xác nhận thanh toán thành công!</h2>
                  <p style="margin:0 0 20px;color:#475569;font-size:14px;line-height:1.6;">
                    Cảm ơn bạn đã sử dụng dịch vụ của TravelShare. Lượt sử dụng AI VIP đã được cộng tự động vào tài khoản của bạn.
                  </p>
                  <table width="100%" cellpadding="10" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;font-size:14px;color:#1e293b;">
                    <tr>
                      <td style="color:#64748b;">Mã giao dịch:</td>
                      <td align="right"><strong>#${txnRef}</strong></td>
                    </tr>
                    <tr>
                      <td style="color:#64748b;">Gói dịch vụ:</td>
                      <td align="right"><strong>${orderInfo}</strong></td>
                    </tr>
                    <tr>
                      <td style="color:#64748b;">Số AI Credits nhận:</td>
                      <td align="right"><strong style="color:#059669;">+${credits} lượt</strong></td>
                    </tr>
                    <tr>
                      <td style="color:#64748b;">Số tiền thanh toán:</td>
                      <td align="right"><strong style="color:#2563eb;">${formattedAmount}đ</strong></td>
                    </tr>
                    <tr>
                      <td style="color:#64748b;">Thời gian xác nhận:</td>
                      <td align="right">${formattedTime}</td>
                    </tr>
                  </table>
                  <p style="margin:24px 0 0;color:#94a3b8;font-size:12px;text-align:center;">
                    © 2026 TravelShare • Hóa đơn điện tử được phát hành tự động
                  </p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;
}

async function dispatchSesEmail(toEmail, invoiceData, deps = {}) {
  if (!toEmail) {
    return { skipped: true, reason: 'Missing recipient email' };
  }

  if (typeof deps.sendInvoiceEmail === 'function') {
    return deps.sendInvoiceEmail(toEmail, invoiceData);
  }

  const fromEmail = process.env.SES_FROM_EMAIL || (process.env.SES_DOMAIN ? `TravelShare <noreply@${process.env.SES_DOMAIN}>` : '');
  if (!fromEmail && !deps.sesClient) {
    return { skipped: true, reason: 'SES sender not configured' };
  }

  const region = process.env.AWS_REGION || 'ap-southeast-1';
  let sesClient = deps.sesClient;
  let SendEmailCommand = deps.SendEmailCommand;

  if (!sesClient || !SendEmailCommand) {
    const sesModule = await import('@aws-sdk/client-ses');
    if (!sesClient) sesClient = new sesModule.SESClient({ region });
    if (!SendEmailCommand) SendEmailCommand = sesModule.SendEmailCommand;
  }

  const subject = `[TravelShare] Hóa đơn giao dịch #${invoiceData.txnRef}`;
  const html = buildInvoiceEmailHtml(invoiceData);

  const response = await sesClient.send(
    new SendEmailCommand({
      Source: fromEmail || 'TravelShare <noreply@travelshare.local>',
      Destination: { ToAddresses: [toEmail] },
      Message: {
        Subject: { Data: subject, Charset: 'UTF-8' },
        Body: { Html: { Data: html, Charset: 'UTF-8' } }
      }
    })
  );

  return { mock: false, MessageId: response.MessageId, toEmail, subject };
}

/**
 * Process a single SQS FIFO record representing a VNPay IPN event (either direct from API Gateway
 * with raw HMAC-SHA512 signature or pre-validated internal payload).
 * Dependencies can be injected for local unit testing without live AWS/MongoDB.
 */
export async function processSqsPaymentRecord(record, deps = {}) {
  let payload;
  try {
    payload = parseRawPaymentPayload(record?.body);
  } catch {
    return { status: 'IGNORED', reason: 'Invalid JSON body' };
  }

  const { txnRef, responseCode = '00', bankCode = null, transactionNo = null } = payload || {};
  if (!txnRef) {
    return { status: 'IGNORED', reason: 'Missing txnRef' };
  }

  // Verify HMAC-SHA512 inside Lambda when payload comes raw from API Gateway -> SQS or includes vnp_SecureHash
  const requireSig = Boolean(deps.requireSignature || process.env.REQUIRE_VNPAY_SIGNATURE === 'true' || payload.fromApiGateway || payload.hasSignature);
  if (requireSig) {
    const hashSecret = deps.vnpayHashSecret ?? process.env.VNPAY_HASH_SECRET;
    const isSignatureValid = verifyVnpaySignature(payload.rawParams || payload, hashSecret);
    if (!isSignatureValid) {
      return { status: 'INVALID_SIGNATURE', txnRef };
    }
  }

  if (responseCode !== '00') {
    if (typeof deps.onPaymentFailed === 'function') {
      await deps.onPaymentFailed(payload);
    } else if (process.env.MONGODB_URI) {
      const mongoose = await ensureDbConnection(process.env.MONGODB_URI);
      await mongoose.connection.collection('payments').updateOne(
        { txn_ref: txnRef, status: 'pending' },
        { $set: { status: 'failed', vnp_response_code: responseCode, updatedAt: new Date() } }
      );
    }
    return { status: 'FAILED', txnRef, responseCode };
  }

  let settlement;
  if (typeof deps.onSettlePayment === 'function') {
    settlement = await deps.onSettlePayment(payload);
  } else {
    const mongoose = await ensureDbConnection(process.env.MONGODB_URI);
    const paymentsCol = mongoose.connection.collection('payments');
    const usersCol = mongoose.connection.collection('users');

    const pendingFilter = { txn_ref: txnRef, status: 'pending' };
    if (payload.paidAmountVnd !== null && payload.paidAmountVnd !== undefined) {
      pendingFilter.amount = payload.paidAmountVnd;
    }

    const now = new Date();
    const result = await paymentsCol.findOneAndUpdate(
      pendingFilter,
      {
        $set: {
          status: 'success',
          vnp_response_code: '00',
          bank_code: bankCode,
          vnp_transaction_no: transactionNo,
          paid_at: now,
          updatedAt: now
        }
      },
      { returnDocument: 'after' }
    );

    const updatedPayment = result?.value !== undefined ? result.value : result;
    if (!updatedPayment) {
      const existing = await paymentsCol.findOne({ txn_ref: txnRef });
      if (existing && payload.paidAmountVnd != null && Number(existing.amount) !== Number(payload.paidAmountVnd)) {
        return { status: 'AMOUNT_MISMATCH', txnRef };
      }
      return {
        status: existing?.status === 'success' ? 'ALREADY_PROCESSED' : 'NOT_FOUND',
        txnRef
      };
    }

    const credits = Number(updatedPayment.credits_purchased ?? updatedPayment.credits_granted ?? 0);
    if (credits > 0 && updatedPayment.user_id) {
      await usersCol.updateOne(
        { _id: updatedPayment.user_id },
        { $inc: { ai_credits: credits }, $set: { is_vip: true, updatedAt: now } }
      );
    }

    const user = updatedPayment.user_id ? await usersCol.findOne({ _id: updatedPayment.user_id }) : null;
    settlement = {
      settled: true,
      alreadyProcessed: false,
      payment: updatedPayment,
      userEmail: user?.email || payload.userEmail || null
    };
  }

  if (settlement?.status === 'AMOUNT_MISMATCH') {
    return { status: 'AMOUNT_MISMATCH', txnRef };
  }

  if (settlement?.alreadyProcessed || !settlement?.settled) {
    return {
      status: settlement?.alreadyProcessed ? 'ALREADY_PROCESSED' : 'SKIPPED',
      txnRef
    };
  }

  const payment = settlement.payment || {};
  const recipientEmail = settlement.userEmail || payment.user_id?.email || payload.userEmail || null;
  const emailResult = await dispatchSesEmail(
    recipientEmail,
    {
      txnRef,
      credits: payment.credits_purchased ?? payment.credits_granted ?? payload.credits ?? 0,
      amount: payment.amount ?? payload.amount ?? 0,
      orderInfo: payment.order_info ?? payload.orderInfo ?? 'Nâng cấp AI Credits VIP',
      paidAt: payment.paid_at || new Date()
    },
    deps
  );

  return {
    status: 'SETTLED',
    txnRef,
    emailResult
  };
}

/**
 * AWS Lambda entrypoint triggered by SQS FIFO (`VNPayPaymentQueue`).
 * Supports SQS partial batch responses (`ReportBatchItemFailures`).
 */
export async function handler(event, _context = {}, deps = {}) {
  const records = Array.isArray(event?.Records) ? event.Records : [];
  const batchItemFailures = [];
  const results = [];

  for (const record of records) {
    try {
      const outcome = await processSqsPaymentRecord(record, deps);
      results.push({ messageId: record?.messageId, ...outcome });
    } catch (error) {
      console.error('[paymentWorker] Failed to process SQS record:', record?.messageId, error);
      if (record?.messageId) {
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
  }

  return {
    batchItemFailures,
    processedCount: results.length,
    failedCount: batchItemFailures.length,
    results
  };
}
