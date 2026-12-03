#!/usr/bin/env bash
# TravelShare Phase 1 - Infrastructure Provisioning Script (Bash)
set -euo pipefail

STACK_NAME="${1:-travelshare-infra-production}"
REGION="${2:-ap-southeast-1}"
ENVIRONMENT="${3:-production}"
CUSTOM_DOMAIN="${4:-}"
ACM_CERT_ARN="${5:-}"
HOSTED_ZONE_ID="${6:-}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE_FILE="${SCRIPT_DIR}/../cloudformation/travelshare-phase1-base-infra.yml"

echo "=========================================================="
echo " [TravelShare] Deploying CloudFormation Base Infrastructure "
echo " Stack Name  : ${STACK_NAME}"
echo " Region      : ${REGION}"
echo " Environment : ${ENVIRONMENT}"
echo "=========================================================="

if [ ! -f "${TEMPLATE_FILE}" ]; then
    echo "ERROR: Template file not found: ${TEMPLATE_FILE}"
    exit 1
fi

echo "--> Validating CloudFormation template..."
aws cloudformation validate-template --template-body "file://${TEMPLATE_FILE}" --region "${REGION}"

echo "--> Deploying CloudFormation stack (this may take 5-10 minutes)..."
PARAM_OVERRIDES=( "Environment=${ENVIRONMENT}" )
if [ -n "${CUSTOM_DOMAIN}" ]; then
    PARAM_OVERRIDES+=( "CustomDomainName=${CUSTOM_DOMAIN}" "SesDomain=${CUSTOM_DOMAIN}" "AppUrl=https://${CUSTOM_DOMAIN}" )
fi
if [ -n "${ACM_CERT_ARN}" ]; then
    PARAM_OVERRIDES+=( "CloudFrontAcmCertificateArn=${ACM_CERT_ARN}" )
fi
if [ -n "${HOSTED_ZONE_ID}" ]; then
    PARAM_OVERRIDES+=( "Route53HostedZoneId=${HOSTED_ZONE_ID}" )
fi

aws cloudformation deploy \
    --template-file "${TEMPLATE_FILE}" \
    --stack-name "${STACK_NAME}" \
    --parameter-overrides "${PARAM_OVERRIDES[@]}" \
    --capabilities CAPABILITY_NAMED_IAM \
    --region "${REGION}"

echo "--> Stack deployment complete! Fetching outputs..."
aws cloudformation describe-stacks \
    --stack-name "${STACK_NAME}" \
    --region "${REGION}" \
    --query "Stacks[0].Outputs[*].[OutputKey,OutputValue]" \
    --output table

echo "=========================================================="
echo " Base Infrastructure Provisioned Successfully! "
echo "=========================================================="
