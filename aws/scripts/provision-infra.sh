#!/usr/bin/env bash
# TravelShare Phase 1 - Infrastructure Provisioning Script (Bash)
set -euo pipefail

STACK_NAME="${1:-travelshare-infra-production}"
REGION="${2:-ap-southeast-1}"
ENVIRONMENT="${3:-production}"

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
aws cloudformation deploy \
    --template-file "${TEMPLATE_FILE}" \
    --stack-name "${STACK_NAME}" \
    --parameter-overrides Environment="${ENVIRONMENT}" \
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
