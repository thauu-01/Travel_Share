#!/usr/bin/env bash
# TravelShare Phase 1 - Backend Deployment Script (Bash)
set -euo pipefail

STACK_NAME="${1:-travelshare-infra-production}"
REGION="${2:-ap-southeast-1}"
IMAGE_TAG="${3:-$(git rev-parse --short HEAD 2>/dev/null || date +%s)}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="${SCRIPT_DIR}/../../backend"

echo "=========================================================="
echo " [TravelShare] Deploying Backend to AWS ECS Fargate       "
echo " Stack Name : ${STACK_NAME}"
echo " Region     : ${REGION}"
echo " Image Tag  : ${IMAGE_TAG}"
echo "=========================================================="

echo "--> Reading infrastructure outputs from CloudFormation..."
OUTPUTS=$(aws cloudformation describe-stacks \
    --stack-name "${STACK_NAME}" \
    --region "${REGION}" \
    --query "Stacks[0].Outputs" \
    --output json)

ECR_URI=$(echo "${OUTPUTS}" | jq -r '.[] | select(.OutputKey=="ECRRepositoryUri") | .OutputValue')
CLUSTER_NAME=$(echo "${OUTPUTS}" | jq -r '.[] | select(.OutputKey=="ECSClusterName") | .OutputValue')
SERVICE_NAME=$(echo "${OUTPUTS}" | jq -r '.[] | select(.OutputKey=="ECSServiceName") | .OutputValue')

REGISTRY_URL=$(echo "${ECR_URI}" | cut -d/ -f1)

echo "--> Logging into Amazon ECR..."
aws ecr get-login-password --region "${REGION}" | docker login --username AWS --password-stdin "${REGISTRY_URL}"

echo "--> Building Docker image for backend..."
docker build -t "travelshare-backend:${IMAGE_TAG}" -t "travelshare-backend:latest" "${BACKEND_DIR}"

echo "--> Tagging and pushing Docker image to ECR..."
docker tag "travelshare-backend:${IMAGE_TAG}" "${ECR_URI}:${IMAGE_TAG}"
docker tag "travelshare-backend:latest" "${ECR_URI}:latest"

docker push "${ECR_URI}:${IMAGE_TAG}"
docker push "${ECR_URI}:latest"

echo "--> Triggering ECS Service rolling deployment..."
aws ecs update-service \
    --cluster "${CLUSTER_NAME}" \
    --service "${SERVICE_NAME}" \
    --force-new-deployment \
    --region "${REGION}" > /dev/null

echo "=========================================================="
echo " Backend Deployment Successfully Triggered! "
echo "=========================================================="
