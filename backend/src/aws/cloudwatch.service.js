import { CloudWatchClient, PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import { isAWSEnabled, awsConfig } from './aws.config.js';

/**
 * Publish a custom CloudWatch metric (used by Bedrock latency and Rekognition moderation alarms).
 * Safe no-op in local mock mode and non-blocking on metric failures.
 */
export async function publishMetric({
  namespace = 'TravelShare/AI',
  metricName,
  value = 1,
  unit = 'Count',
  dimensions = [],
  cloudwatchClient = null
}) {
  if (!metricName) return { skipped: true, reason: 'Missing metricName' };

  if (!isAWSEnabled() && !cloudwatchClient) {
    return { mock: true, namespace, metricName, value, unit };
  }

  try {
    const client = cloudwatchClient || new CloudWatchClient({ region: awsConfig.region });
    await client.send(
      new PutMetricDataCommand({
        Namespace: namespace,
        MetricData: [
          {
            MetricName: metricName,
            Value: Number(value),
            Unit: unit,
            Dimensions: dimensions
          }
        ]
      })
    );
    return { mock: false, namespace, metricName, value, unit };
  } catch (err) {
    console.warn(`[CloudWatch] Metric "${metricName}" publish failed:`, err.message);
    return { skipped: true, error: err.message };
  }
}

export default {
  publishMetric
};
