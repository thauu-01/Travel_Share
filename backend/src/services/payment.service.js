import qs from 'qs';
import vnpayConfig from '../config/vnpay.config.js';
import { sortObject, computeHmacFromSorted, getVNPayDateFormat } from '../utils/vnpay.util.js';
import paymentRepository from '../repositories/payment.repository.js';
import userRepository from '../repositories/user.repository.js';
import appEventEmitter from '../events/eventEmitter.js';
import eventTypes from '../events/eventTypes.js';
import { enqueuePaymentEvent } from '../aws/sqs.service.js';
import { sendInvoiceEmail } from '../aws/ses.service.js';
import ApiError from '../utils/apiError.js';

class PaymentService {
  async createPaymentUrl(userId, packageId = 'ai_5credits', clientIp = '127.0.0.1') {
    const pkg = vnpayConfig.packages[packageId];
    if (!pkg) {
      throw ApiError.badRequest('Gói nâng cấp không hợp lệ');
    }

    const txn_ref = `TS${Date.now()}${userId}`;
    const createDate = getVNPayDateFormat();

    await paymentRepository.create({
      user_id: userId,
      txn_ref,
      amount: pkg.amount,
      credits_purchased: pkg.credits,
      order_info: pkg.description,
      status: 'pending'
    });

    let vnp_Params = {
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: vnpayConfig.tmnCode,
      vnp_Locale: 'vn',
      vnp_CurrCode: 'VND',
      vnp_TxnRef: txn_ref,
      vnp_OrderInfo: pkg.description,
      vnp_OrderType: 'other',
      vnp_Amount: pkg.amount * 100, // VNPay quy định nhân 100
      vnp_ReturnUrl: vnpayConfig.returnUrl,
      vnp_IpAddr: clientIp,
      vnp_CreateDate: createDate
    };

    vnp_Params = sortObject(vnp_Params);
    const signed = computeHmacFromSorted(vnp_Params, vnpayConfig.hashSecret);
    vnp_Params['vnp_SecureHash'] = signed;

    const paymentUrl = `${vnpayConfig.url}?${qs.stringify(vnp_Params, { encode: false })}`;
    return { paymentUrl, txn_ref };
  }

  /**
   * Idempotent settlement worker: atomically marks pending -> success, grants AI credits,
   * emits notification event, and dispatches e-invoice via Amazon SES (or local mock).
   */
  async processPaymentSettlement({ txnRef, responseCode = '00', bankCode = null, transactionNo = null }) {
    const settledPayment = await paymentRepository.markAsSuccessIfPending(txnRef, {
      vnp_response_code: responseCode,
      bank_code: bankCode,
      vnp_transaction_no: transactionNo
    });

    if (!settledPayment) {
      return { settled: false, alreadyProcessed: true, payment: null };
    }

    const targetUserId = settledPayment.user_id?._id || settledPayment.user_id;

    // Grant AI credits & VIP status
    await userRepository.addAiCredits(targetUserId, settledPayment.credits_purchased);

    // Emit internal real-time notification event
    appEventEmitter.emit(eventTypes.PAYMENT_SUCCESS, {
      userId: targetUserId,
      credits: settledPayment.credits_purchased,
      orderInfo: settledPayment.order_info
    });

    // Send e-invoice via Amazon SES (never block credit settlement if email lookup/dispatch fails)
    let emailResult = null;
    try {
      const user =
        settledPayment.user_id?.email
          ? settledPayment.user_id
          : await userRepository.findByIdWithoutPassword(targetUserId);
      if (user?.email) {
        emailResult = await sendInvoiceEmail(user.email, {
          txnRef: settledPayment.txn_ref,
          credits: settledPayment.credits_purchased,
          amount: settledPayment.amount,
          orderInfo: settledPayment.order_info,
          paidAt: new Date()
        });
      }
    } catch (emailErr) {
      console.warn('[SES] Failed to send invoice email:', emailErr.message);
    }

    return {
      settled: true,
      alreadyProcessed: false,
      payment: settledPayment,
      emailResult
    };
  }

  async verifyVnpayCallback(rawParams = {}) {
    const params = { ...rawParams };
    const secureHash = params['vnp_SecureHash'];
    delete params['vnp_SecureHash'];
    delete params['vnp_SecureHashType'];

    const sortedParams = sortObject(params);
    const signed = computeHmacFromSorted(sortedParams, vnpayConfig.hashSecret);

    const isSignatureValid = Boolean(secureHash) && secureHash === signed;
    const responseCode = params['vnp_ResponseCode'];
    const txn_ref = params['vnp_TxnRef'];

    if (!isSignatureValid) {
      return {
        isValid: false,
        isSuccess: false,
        queued: false,
        payment: null
      };
    }

    const payment = txn_ref ? await paymentRepository.findByTxnRef(txn_ref) : null;

    if (!payment) {
      return {
        isValid: false,
        isSuccess: false,
        queued: false,
        payment: null
      };
    }

    // Validate paid amount if provided by VNPay
    if (params['vnp_Amount'] !== undefined) {
      const paidAmountVnd = Number(params['vnp_Amount']) / 100;
      if (paidAmountVnd !== Number(payment.amount)) {
        return {
          isValid: false,
          isSuccess: false,
          queued: false,
          payment
        };
      }
    }

    const isSuccess = responseCode === '00';
    if (!isSuccess) {
      if (payment.status === 'pending') {
        await paymentRepository.markAsFailedIfPending(txn_ref, responseCode || null);
      }
      return {
        isValid: true,
        isSuccess: false,
        queued: false,
        payment
      };
    }

    // Decouple settlement via SQS FIFO (with immediate in-process execution in local mock mode)
    const sqsResult = await enqueuePaymentEvent(
      {
        txnRef: txn_ref,
        amount: payment.amount,
        userId: payment.user_id,
        credits: payment.credits_purchased,
        orderInfo: payment.order_info,
        responseCode: responseCode || '00',
        bankCode: params['vnp_BankCode'] || null,
        transactionNo: params['vnp_TransactionNo'] || null
      },
      (evt) => this.processPaymentSettlement(evt)
    );

    return {
      isValid: true,
      isSuccess: true,
      queued: !sqsResult.processedLocally,
      isMockSqs: Boolean(sqsResult.mock),
      payment: sqsResult.workerResult?.payment || payment
    };
  }

  async getPaymentStatus(txnRef, userId, userRole) {
    const payment = await paymentRepository.findByTxnRef(txnRef);
    if (!payment) {
      throw ApiError.notFound('Không tìm thấy giao dịch');
    }
    const ownerId = payment.user_id?._id || payment.user_id;
    if (String(ownerId) !== String(userId) && userRole !== 'admin') {
      throw ApiError.forbidden('Bạn không có quyền xem giao dịch này');
    }
    return payment;
  }

  async getUserPayments(userId) {
    return await paymentRepository.getUserPayments(userId);
  }
}

const serviceInstance = new PaymentService();
export { serviceInstance as PaymentService };
export default serviceInstance;
