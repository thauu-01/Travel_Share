# TravelShare Phase 1 - Frontend Deployment Script (PowerShell)
param (
    [string]$StackName = "travelshare-infra-production",
    [string]$Region = "ap-southeast-1"
)

$ErrorActionPreference = "Stop"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " [TravelShare] Deploying Frontend to S3 & CloudFront CDN  " -ForegroundColor Cyan
Write-Host " Stack Name : $StackName" -ForegroundColor Yellow
Write-Host " Region     : $Region" -ForegroundColor Yellow
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Fetch CloudFormation Stack Outputs
Write-Host "--> Reading infrastructure outputs from CloudFormation..." -ForegroundColor Green
$OutputsJson = aws cloudformation describe-stacks `
    --stack-name "$StackName" `
    --region "$Region" `
    --query "Stacks[0].Outputs" `
    --output json | ConvertFrom-Json

$FrontendBucket = ($OutputsJson | Where-Object { $_.OutputKey -eq "FrontendBucketName" }).OutputValue
$DistributionId = ($OutputsJson | Where-Object { $_.OutputKey -eq "CloudFrontDistributionId" }).OutputValue
$CloudFrontDomain = ($OutputsJson | Where-Object { $_.OutputKey -eq "CloudFrontDomainName" }).OutputValue

if (-not $FrontendBucket -or -not $DistributionId) {
    Write-Error "Could not retrieve required resources (FrontendBucket, DistributionId) from stack $StackName."
    exit 1
}

Write-Host "  S3 Frontend Bucket : $FrontendBucket" -ForegroundColor Gray
Write-Host "  CloudFront Dist ID : $DistributionId" -ForegroundColor Gray
Write-Host "  Domain URL         : https://$CloudFrontDomain" -ForegroundColor Yellow

# 2. Build Frontend
Write-Host "--> Building Frontend production bundle (Vite)..." -ForegroundColor Green
$FrontendDir = Join-Path $PSScriptRoot "..\..\frontend"
Push-Location "$FrontendDir"
try {
    npm run build
} finally {
    Pop-Location
}

# 3. Sync to S3 Bucket
Write-Host "--> Synchronizing static files to S3 bucket..." -ForegroundColor Green
$DistDir = Join-Path $FrontendDir "dist"
aws s3 sync "$DistDir" "s3://$FrontendBucket" --delete

# 4. Invalidate CloudFront Cache
Write-Host "--> Creating CloudFront CDN cache invalidation..." -ForegroundColor Green
$InvalidationResult = aws cloudfront create-invalidation `
    --distribution-id "$DistributionId" `
    --paths "/*" `
    --output json | ConvertFrom-Json

$InvalidationId = $InvalidationResult.Invalidation.Id
Write-Host "  Invalidation ID: $InvalidationId" -ForegroundColor Gray

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Frontend Deployment Successfully Completed! " -ForegroundColor Green
Write-Host " Access your website at: https://$CloudFrontDomain" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
