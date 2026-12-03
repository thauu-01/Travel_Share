# TravelShare Phase 1 - Infrastructure Provisioning Script (PowerShell)
param (
    [string]$StackName = "travelshare-infra-production",
    [string]$Region = "ap-southeast-1",
    [string]$Environment = "production",
    [string]$CustomDomainName = "",
    [string]$CloudFrontAcmCertificateArn = "",
    [string]$Route53HostedZoneId = ""
)

$ErrorActionPreference = "Stop"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " [TravelShare] Deploying CloudFormation Base Infrastructure " -ForegroundColor Cyan
Write-Host " Stack Name  : $StackName" -ForegroundColor Yellow
Write-Host " Region      : $Region" -ForegroundColor Yellow
Write-Host " Environment : $Environment" -ForegroundColor Yellow
Write-Host "==========================================================" -ForegroundColor Cyan

$TemplateFile = Join-Path $PSScriptRoot "..\cloudformation\travelshare-phase1-base-infra.yml"

if (-not (Test-Path $TemplateFile)) {
    Write-Error "Template file not found at: $TemplateFile"
    exit 1
}

Write-Host "--> Validating CloudFormation template..." -ForegroundColor Green
aws cloudformation validate-template --template-body "file://$TemplateFile" --region $Region

Write-Host "--> Deploying CloudFormation stack (this may take 5-10 minutes)..." -ForegroundColor Green
$ParamOverrides = @("Environment=$Environment")
if ($CustomDomainName) {
    $ParamOverrides += "CustomDomainName=$CustomDomainName"
    $ParamOverrides += "SesDomain=$CustomDomainName"
    $ParamOverrides += "AppUrl=https://$CustomDomainName"
}
if ($CloudFrontAcmCertificateArn) { $ParamOverrides += "CloudFrontAcmCertificateArn=$CloudFrontAcmCertificateArn" }
if ($Route53HostedZoneId) { $ParamOverrides += "Route53HostedZoneId=$Route53HostedZoneId" }

aws cloudformation deploy `
    --template-file "$TemplateFile" `
    --stack-name "$StackName" `
    --parameter-overrides @ParamOverrides `
    --capabilities CAPABILITY_NAMED_IAM `
    --region "$Region"

Write-Host "--> Stack deployment complete! Fetching stack outputs..." -ForegroundColor Green
aws cloudformation describe-stacks `
    --stack-name "$StackName" `
    --region "$Region" `
    --query "Stacks[0].Outputs[*].[OutputKey,OutputValue]" `
    --output table

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Base Infrastructure Provisioned Successfully! " -ForegroundColor Green
Write-Host " Next steps: " -ForegroundColor Yellow
Write-Host "  1. Update credentials in AWS Secrets Manager: travelshare/$Environment/credentials"
Write-Host "  2. Deploy Backend using .\deploy-backend.ps1"
Write-Host "  3. Deploy Frontend using .\deploy-frontend.ps1"
Write-Host "==========================================================" -ForegroundColor Cyan
