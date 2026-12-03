# TravelShare Module 6 - Amazon Route 53 Custom Domain, ACM SSL (us-east-1) & SES DNS Setup
param (
    [Parameter(Mandatory = $true)]
    [string]$DomainName,
    [string]$Environment = "production",
    [string]$MainStackName = "travelshare-infra-production",
    [string]$DnsStackName = "travelshare-dns-production",
    [string]$MainRegion = "ap-southeast-1",
    [string]$ExistingHostedZoneId = "",
    [switch]$IncludeWww = $true,
    [switch]$ConfigureSesDns = $true,
    [switch]$SkipMainStack = $false,
    [switch]$VerifyOnly = $false
)

$ErrorActionPreference = "Stop"
$CleanDomain = ($DomainName -replace '^https?://', '').TrimEnd('/').ToLower()

Write-Host "==================================================================" -ForegroundColor Cyan
Write-Host " [TravelShare Module 6] Amazon Route 53 + ACM + SES Custom Domain " -ForegroundColor Cyan
Write-Host " Domain      : $CleanDomain" -ForegroundColor Yellow
Write-Host " Environment : $Environment" -ForegroundColor Yellow
Write-Host " ACM Region  : us-east-1 (Required for CloudFront)" -ForegroundColor Yellow
Write-Host " App Region  : $MainRegion" -ForegroundColor Yellow
Write-Host "==================================================================" -ForegroundColor Cyan

if ($VerifyOnly) {
    Write-Host "--> Checking DNS resolution for $CleanDomain..." -ForegroundColor Green
    nslookup $CleanDomain
    Write-Host "--> Checking HTTPS endpoint https://$CleanDomain/api/health..." -ForegroundColor Green
    curl.exe -I "https://$CleanDomain/api/health"
    exit 0
}

$DnsTemplate = Join-Path $PSScriptRoot "..\cloudformation\travelshare-route53-dns.yml"
$MainTemplate = Join-Path $PSScriptRoot "..\cloudformation\travelshare-phase1-base-infra.yml"

if (-not (Test-Path $DnsTemplate) -or -not (Test-Path $MainTemplate)) {
    Write-Error "CloudFormation templates not found under aws\cloudformation\"
    exit 1
}

Write-Host "--> [1/4] Validating Route 53 + ACM template in us-east-1..." -ForegroundColor Green
aws cloudformation validate-template --template-body "file://$DnsTemplate" --region us-east-1 | Out-Null

Write-Host "--> [2/4] Deploying Route 53 Hosted Zone & ACM Certificate (us-east-1)..." -ForegroundColor Green
$WwwFlag = if ($IncludeWww) { "true" } else { "false" }
aws cloudformation deploy `
    --template-file "$DnsTemplate" `
    --stack-name "$DnsStackName" `
    --parameter-overrides `
        Environment="$Environment" `
        DomainName="$CleanDomain" `
        IncludeWwwSubdomain="$WwwFlag" `
        ExistingHostedZoneId="$ExistingHostedZoneId" `
    --region us-east-1

$DnsOutputsRaw = aws cloudformation describe-stacks `
    --stack-name "$DnsStackName" `
    --region us-east-1 `
    --query "Stacks[0].Outputs" `
    --output json | ConvertFrom-Json

$HostedZoneId = ($DnsOutputsRaw | Where-Object { $_.OutputKey -eq "HostedZoneId" }).OutputValue
$CertArn = ($DnsOutputsRaw | Where-Object { $_.OutputKey -eq "CertificateArn" }).OutputValue
$NameServers = ($DnsOutputsRaw | Where-Object { $_.OutputKey -eq "NameServers" }).OutputValue

Write-Host "   HostedZoneId  : $HostedZoneId" -ForegroundColor Yellow
Write-Host "   CertificateArn: $CertArn" -ForegroundColor Yellow
Write-Host "   NameServers   : $NameServers" -ForegroundColor Yellow

if ($ConfigureSesDns) {
    Write-Host "--> [3/4] Requesting Amazon SES domain verification & DKIM in $MainRegion..." -ForegroundColor Green
    $SesToken = aws ses verify-domain-identity --domain "$CleanDomain" --region "$MainRegion" --query "VerificationToken" --output text
    $DkimTokens = aws ses verify-domain-dkim --domain "$CleanDomain" --region "$MainRegion" --query "DkimTokens" --output json | ConvertFrom-Json

    $Changes = @(
        @{
            Action = "UPSERT"
            ResourceRecordSet = @{
                Name = "_amazonses.$CleanDomain"
                Type = "TXT"
                TTL = 300
                ResourceRecords = @(@{ Value = "`"$SesToken`"" })
            }
        }
    )

    foreach ($token in $DkimTokens) {
        $Changes += @{
            Action = "UPSERT"
            ResourceRecordSet = @{
                Name = "$token._domainkey.$CleanDomain"
                Type = "CNAME"
                TTL = 300
                ResourceRecords = @(@{ Value = "$token.dkim.amazonses.com" })
            }
        }
    }

    $ChangeBatchPath = Join-Path $env:TEMP "travelshare-ses-dns-$Environment.json"
    @{ Comment = "TravelShare SES verification & DKIM"; Changes = $Changes } | ConvertTo-Json -Depth 6 | Set-Content -Path $ChangeBatchPath -Encoding UTF8
    aws route53 change-resource-record-sets --hosted-zone-id "$HostedZoneId" --change-batch "file://$ChangeBatchPath" | Out-Null
    Remove-Item $ChangeBatchPath -ErrorAction SilentlyContinue
    Write-Host "   SES verification TXT + 3 DKIM CNAME records upserted to Route 53." -ForegroundColor Green
}

if (-not $SkipMainStack) {
    Write-Host "--> [4/4] Updating main infrastructure stack ($MainStackName in $MainRegion)..." -ForegroundColor Green
    aws cloudformation deploy `
        --template-file "$MainTemplate" `
        --stack-name "$MainStackName" `
        --parameter-overrides `
            Environment="$Environment" `
            CustomDomainName="$CleanDomain" `
            EnableWwwAlias="$WwwFlag" `
            CloudFrontAcmCertificateArn="$CertArn" `
            Route53HostedZoneId="$HostedZoneId" `
            SesDomain="$CleanDomain" `
            AppUrl="https://$CleanDomain" `
        --capabilities CAPABILITY_NAMED_IAM `
        --region "$MainRegion"
}

Write-Host "==================================================================" -ForegroundColor Cyan
Write-Host " Route 53 Custom Domain Setup Complete! " -ForegroundColor Green
Write-Host " If using a new Hosted Zone, set these 4 NS records at your registrar:" -ForegroundColor Yellow
Write-Host "   $NameServers" -ForegroundColor White
Write-Host " Verify propagation anytime with:" -ForegroundColor Yellow
Write-Host "   .\aws\scripts\setup-route53-domain.ps1 -DomainName $CleanDomain -VerifyOnly" -ForegroundColor White
Write-Host "==================================================================" -ForegroundColor Cyan
