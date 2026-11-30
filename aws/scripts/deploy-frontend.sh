#!/usr/bin/env bash
# TravelShare Phase 1 - Frontend Deployment Script (Bash)
set -euo pipefail

STACK_NAME="${1:-travelshare-infra-production}"
REGION="${2:-ap-southeast-1}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FRONTEND_DIR="${SCRIPT_DIR}/../../frontend"

echo "=========================================================="
echo " [TravelShare] Deploying Frontend to S3 & CloudFront CDN  "
echo " Stack Name : ${STACK_NAME}"
echo " Region     : ${REGION}"
echo "=========================================================="

echo "--> Reading infrastructure outputs from CloudFormation..."
OUTPUTS=$(aws cloudformation describe-stacks \
    --stack-name "${STACK_NAME}" \
    --region "${REGION}" \
    --query "Stacks[0].Outputs" \
    --output json)

FRONTEND_BUCKET=$(echo "${OUTPUTS}" | jq -r '.[] | select(.OutputKey=="FrontendBucketName") | .OutputValue')
DIST_ID=$(echo "${OUTPUTS}" | jq -r '.[] | select(.OutputKey=="CloudFrontDistributionId") | .OutputValue')
CF_DOMAIN=$(echo "${OUTPUTS}" | jq -r '.[] | select(.OutputKey=="CloudFrontDomainName") | .OutputValue')

echo "--> Building Frontend production bundle..."
cd "${FRONTEND_DIR}"
npm run build

echo "--> Synchronizing static files to S3 bucket..."
aws s3 sync "${FRONTEND_DIR}/dist" "s3://${FRONTEND_BUCKET}" --delete

echo "--> Creating CloudFront CDN cache invalidation..."
aws cloudfront create-invalidation --distribution-id "${DIST_ID}" --paths "/*" > /dev/null

echo "=========================================================="
echo " Frontend Deployment Successfully Completed! "
echo " Access URL: https://${CF_DOMAIN}"
echo "=========================================================="
