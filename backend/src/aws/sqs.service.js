import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { isAWSEnabled, awsConfig } from './aws.config.js';
import ApiError from '../utils/apiError.js';

/**
 * Push a verified VNPay IPN event into Amazon SQS FIFO queue for fault-tolerant async processing.
 * Uses txnRef as MessageDeduplicationId to guarantee idempotency.
 * When running locally without AWS/SQS_VNPAY_QUEUE_URL, runs optional localWorker immediately.
 */
export async function enqueuePaymentEvent(payload, localWorker = null) {
  if (!payload || !payload.txnRef) {
    throw ApiError.badRequest('Thiếu mã giao dịch txnRef khi đưa vào hàng đợi thanh toán');
  }

  if (!isAWSEnabled() || !awsConfig.sqsVnpayQueueUrl) {
    console.info('[SQS Mock] Payment event enqueued (mock):', payload.txnRef);
    let workerResult = null;
    if (typeof localWorker === 'function') {
      workerResult = await localWorker(payload);
    }
    return {
      mock: true,
      MessageId: `mock-sqs-${Date.now()}`,
      processedLocally: typeof localWorker === 'function',
      workerResult
    };
  }

  const client = new SQSClient({ region: awsConfig.region });
  const command = new SendMessageCommand({
    QueueUrl: awsConfig.sqsVnpayQueueUrl,
    MessageBody: JSON.stringify(payload),
    MessageGroupId: 'vnpay-payments',
    MessageDeduplicationId: String(payload.txnRef)
  });

  const response = await client.send(command);
  return {
    mock: false,
    MessageId: response.MessageId,
    SequenceNumber: response.SequenceNumber,
    processedLocally: false
  };
}

export default {
  enqueuePaymentEvent
};
