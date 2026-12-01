#!/usr/bin/env bash
# Upload toàn bộ file cẩm nang du lịch lên S3 Bucket cho Bedrock Knowledge Base
set -euo pipefail

BUCKET_NAME="${1:-travelshare-rag-knowledge-ap-southeast-1}"
REGION="${2:-ap-southeast-1}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAG_DIR="${SCRIPT_DIR}/../rag-data"

if [ ! -d "${RAG_DIR}" ]; then
  echo "ERROR: RAG data directory not found: ${RAG_DIR}"
  exit 1
fi

echo "--> Syncing travel guide RAG data to s3://${BUCKET_NAME}/travel-guides/..."
aws s3 sync "${RAG_DIR}" "s3://${BUCKET_NAME}/travel-guides/" --region "${REGION}" --delete

echo "--> Done! Now trigger Data Source Sync in AWS Bedrock Console > Knowledge Bases."
