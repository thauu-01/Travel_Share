# Upload toàn bộ file cẩm nang du lịch lên S3 Bucket cho Bedrock Knowledge Base
param (
    [string]$BucketName = "travelshare-rag-knowledge-ap-southeast-1",
    [string]$Region = "ap-southeast-1"
)

$ErrorActionPreference = "Stop"
$RagDir = Join-Path $PSScriptRoot "..\rag-data"

if (-not (Test-Path $RagDir)) {
    Write-Error "RAG data directory not found: $RagDir"
    exit 1
}

Write-Host "--> Syncing travel guide RAG data to s3://$BucketName/travel-guides/..." -ForegroundColor Green
aws s3 sync "$RagDir" "s3://$BucketName/travel-guides/" --region "$Region" --delete

Write-Host "--> Done! Now trigger Data Source Sync in AWS Bedrock Console > Knowledge Bases." -ForegroundColor Cyan
