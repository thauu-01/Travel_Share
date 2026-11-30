# TravelShare Phase 1 - Backend Deployment Script (PowerShell)
param (
    [string]$StackName = "travelshare-infra-production",
    [string]$Region = "ap-southeast-1",
    [string]$ImageTag = ""
)

$ErrorActionPreference = "Stop"

if (-not $ImageTag) {
    try {
        $ImageTag = (git rev-parse --short HEAD).Trim()
    } catch {
        $ImageTag = (Get-Date -Format "yyyyMMddHHmmss")
    }
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " [TravelShare] Deploying Backend to AWS ECS Fargate       " -ForegroundColor Cyan
Write-Host " Stack Name : $StackName" -ForegroundColor Yellow
Write-Host " Region     : $Region" -ForegroundColor Yellow
Write-Host " Image Tag  : $ImageTag" -ForegroundColor Yellow
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Fetch CloudFormation Stack Outputs
Write-Host "--> Reading infrastructure outputs from CloudFormation..." -ForegroundColor Green
$OutputsJson = aws cloudformation describe-stacks `
    --stack-name "$StackName" `
    --region "$Region" `
    --query "Stacks[0].Outputs" `
    --output json | ConvertFrom-Json

$EcrUri = ($OutputsJson | Where-Object { $_.OutputKey -eq "ECRRepositoryUri" }).OutputValue
$ClusterName = ($OutputsJson | Where-Object { $_.OutputKey -eq "ECSClusterName" }).OutputValue
$ServiceName = ($OutputsJson | Where-Object { $_.OutputKey -eq "ECSServiceName" }).OutputValue

if (-not $EcrUri -or -not $ClusterName -or -not $ServiceName) {
    Write-Error "Could not retrieve required resources (ECR, Cluster, Service) from stack $StackName."
    exit 1
}

Write-Host "  ECR Repository : $EcrUri" -ForegroundColor Gray
Write-Host "  ECS Cluster    : $ClusterName" -ForegroundColor Gray
Write-Host "  ECS Service    : $ServiceName" -ForegroundColor Gray

# 2. Login to Amazon ECR
Write-Host "--> Logging into Amazon ECR..." -ForegroundColor Green
$RegistryUrl = $EcrUri.Split('/')[0]
aws ecr get-login-password --region "$Region" | docker login --username AWS --password-stdin "$RegistryUrl"

# 3. Build Docker Image
Write-Host "--> Building Docker image for backend..." -ForegroundColor Green
$BackendDir = Join-Path $PSScriptRoot "..\..\backend"
docker build -t "travelshare-backend:$ImageTag" -t "travelshare-backend:latest" "$BackendDir"

# 4. Tag Image for ECR
Write-Host "--> Tagging Docker image for ECR..." -ForegroundColor Green
docker tag "travelshare-backend:$ImageTag" "$EcrUri:$ImageTag"
docker tag "travelshare-backend:latest" "$EcrUri:latest"

# 5. Push Image to ECR
Write-Host "--> Pushing Docker image to ECR..." -ForegroundColor Green
docker push "$EcrUri:$ImageTag"
docker push "$EcrUri:latest"

# 6. Force ECS New Deployment
Write-Host "--> Triggering ECS Service rolling deployment..." -ForegroundColor Green
aws ecs update-service `
    --cluster "$ClusterName" `
    --service "$ServiceName" `
    --force-new-deployment `
    --region "$Region" | Out-Null

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Backend Deployment Successfully Triggered! " -ForegroundColor Green
Write-Host " Monitor deployment status using: " -ForegroundColor Yellow
Write-Host "  aws ecs describe-services --cluster $ClusterName --services $ServiceName --region $Region"
Write-Host "==========================================================" -ForegroundColor Cyan
