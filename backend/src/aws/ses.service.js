import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';
import { isAWSEnabled, awsConfig } from './aws.config.js';
import ApiError from '../utils/apiError.js';

export function buildInvoiceEmailHtml(invoiceData) {
  const { txnRef, credits, amount = 0, orderInfo = 'Nâng cấp AI Credits VIP', paidAt } = invoiceData;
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

/**
 * Send a transactional HTML email via Amazon SES (or local mock logger when AWS/SES is disabled).
 */
export async function sendTransactionalEmail({ toEmail, subject, html, logLabel = 'Transactional email' }) {
  if (!toEmail || typeof toEmail !== 'string' || !toEmail.includes('@')) {
    throw ApiError.badRequest('Email người nhận không hợp lệ');
  }
  if (!subject || !html) {
    throw ApiError.badRequest('Thiếu tiêu đề hoặc nội dung email');
  }

  if (!isAWSEnabled() || (!awsConfig.sesDomain && !awsConfig.sesFromEmail)) {
    console.info(`[SES Mock] ${logLabel} sent (mock) to:`, toEmail, '| subject:', subject);
    return {
      mock: true,
      MessageId: `mock-ses-${Date.now()}`,
      toEmail,
      subject,
      html
    };
  }

  const sourceAddress = awsConfig.sesFromEmail || `TravelShare <noreply@${awsConfig.sesDomain}>`;
  const client = new SESClient({ region: awsConfig.region });

  const command = new SendEmailCommand({
    Source: sourceAddress,
    Destination: { ToAddresses: [toEmail] },
    Message: {
      Subject: { Data: subject, Charset: 'UTF-8' },
      Body: {
        Html: { Data: html, Charset: 'UTF-8' }
      }
    }
  });

  const response = await client.send(command);
  return {
    mock: false,
    MessageId: response.MessageId,
    toEmail,
    subject
  };
}

/**
 * Send e-invoice confirmation email via Amazon SES (or local mock logger when AWS is not enabled).
 */
export async function sendInvoiceEmail(toEmail, invoiceData) {
  if (!toEmail || typeof toEmail !== 'string' || !toEmail.includes('@')) {
    throw ApiError.badRequest('Email người nhận hóa đơn không hợp lệ');
  }
  if (!invoiceData?.txnRef) {
    throw ApiError.badRequest('Thiếu mã giao dịch txnRef trong hóa đơn');
  }

  const subject = `[TravelShare] Hóa đơn giao dịch #${invoiceData.txnRef}`;
  const html = buildInvoiceEmailHtml(invoiceData);
  return await sendTransactionalEmail({
    toEmail,
    subject,
    html,
    logLabel: `Invoice email (#${invoiceData.txnRef})`
  });
}

export default {
  buildInvoiceEmailHtml,
  sendTransactionalEmail,
  sendInvoiceEmail
};
