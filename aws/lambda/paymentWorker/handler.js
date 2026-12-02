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
 * Process a single SQS FIFO record representing a verified VNPay IPN event.
 * Dependencies can be injected for local unit testing without live AWS/MongoDB.
 */
export async function processSqsPaymentRecord(record, deps = {}) {
  let payload;
  try {
    payload = typeof record?.body === 'string' ? JSON.parse(record.body) : record?.body;
  } catch {
    return { status: 'IGNORED', reason: 'Invalid JSON body' };
  }

  const { txnRef, responseCode = '00', bankCode = null, transactionNo = null } = payload || {};
  if (!txnRef) {
    return { status: 'IGNORED', reason: 'Missing txnRef' };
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

    const now = new Date();
    const result = await paymentsCol.findOneAndUpdate(
      { txn_ref: txnRef, status: 'pending' },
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
      return {
        status: existing?.status === 'success' ? 'ALREADY_PROCESSED' : 'NOT_FOUND',
        txnRef
      };
    }

    const credits = Number(updatedPayment.credits_purchased ?? updatedPayment.credits_granted ?? 0);
    if (credits > 0 && updatedPayment.user_id) {
      await usersCol.updateOne(
        { _id: updatedPayment.user_id },
        { $inc: { ai_credits: credits }, $set: { updatedAt: now } }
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
