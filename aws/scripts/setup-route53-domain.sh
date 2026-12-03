#!/usr/bin/env bash
# TravelShare Module 6 - Amazon Route 53 Custom Domain, ACM SSL (us-east-1) & SES DNS Setup
set -euo pipefail

DOMAIN_NAME="${1:-}"
ENVIRONMENT="${2:-production}"
MAIN_STACK_NAME="${3:-travelshare-infra-${ENVIRONMENT}}"
DNS_STACK_NAME="${4:-travelshare-dns-${ENVIRONMENT}}"
MAIN_REGION="${5:-ap-southeast-1}"
EXISTING_ZONE_ID="${6:-}"

if [ -z "${DOMAIN_NAME}" ]; then
  echo "Usage: $0 <domain-name> [environment] [main-stack] [dns-stack] [main-region] [existing-zone-id]"
  exit 1
fi

CLEAN_DOMAIN="${DOMAIN_NAME#http://}"
CLEAN_DOMAIN="${CLEAN_DOMAIN#https://}"
CLEAN_DOMAIN="${CLEAN_DOMAIN%/}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DNS_TEMPLATE="${SCRIPT_DIR}/../cloudformation/travelshare-route53-dns.yml"
MAIN_TEMPLATE="${SCRIPT_DIR}/../cloudformation/travelshare-phase1-base-infra.yml"

echo "=================================================================="
echo " [TravelShare Module 6] Amazon Route 53 + ACM + SES Custom Domain "
echo " Domain      : ${CLEAN_DOMAIN}"
echo " Environment : ${ENVIRONMENT}"
echo " ACM Region  : us-east-1 (Required for CloudFront)"
echo " App Region  : ${MAIN_REGION}"
echo "=================================================================="

echo "--> [1/4] Validating Route 53 + ACM template in us-east-1..."
aws cloudformation validate-template --template-body "file://${DNS_TEMPLATE}" --region us-east-1 >/dev/null

echo "--> [2/4] Deploying Route 53 Hosted Zone & ACM Certificate (us-east-1)..."
aws cloudformation deploy \
  --template-file "${DNS_TEMPLATE}" \
  --stack-name "${DNS_STACK_NAME}" \
  --parameter-overrides \
    Environment="${ENVIRONMENT}" \
    DomainName="${CLEAN_DOMAIN}" \
    ExistingHostedZoneId="${EXISTING_ZONE_ID}" \
  --region us-east-1

HOSTED_ZONE_ID="$(aws cloudformation describe-stacks --stack-name "${DNS_STACK_NAME}" --region us-east-1 --query "Stacks[0].Outputs[?OutputKey=='HostedZoneId'].OutputValue" --output text)"
CERT_ARN="$(aws cloudformation describe-stacks --stack-name "${DNS_STACK_NAME}" --region us-east-1 --query "Stacks[0].Outputs[?OutputKey=='CertificateArn'].OutputValue" --output text)"
NAME_SERVERS="$(aws cloudformation describe-stacks --stack-name "${DNS_STACK_NAME}" --region us-east-1 --query "Stacks[0].Outputs[?OutputKey=='NameServers'].OutputValue" --output text)"

echo "   HostedZoneId  : ${HOSTED_ZONE_ID}"
echo "   CertificateArn: ${CERT_ARN}"
echo "   NameServers   : ${NAME_SERVERS}"

echo "--> [3/4] Requesting Amazon SES verification & DKIM in ${MAIN_REGION}..."
SES_TOKEN="$(aws ses verify-domain-identity --domain "${CLEAN_DOMAIN}" --region "${MAIN_REGION}" --query "VerificationToken" --output text)"
DKIM_TOKENS="$(aws ses verify-domain-dkim --domain "${CLEAN_DOMAIN}" --region "${MAIN_REGION}" --query "DkimTokens[]" --output text)"

CHANGE_BATCH_FILE="$(mktemp)"
cat > "${CHANGE_BATCH_FILE}" <<EOF
{
  "Comment": "TravelShare SES verification & DKIM",
  "Changes": [
    {
      "Action": "UPSERT",
      "ResourceRecordSet": {
        "Name": "_amazonses.${CLEAN_DOMAIN}",
        "Type": "TXT",
        "TTL": 300,
        "ResourceRecords": [{ "Value": "\"${SES_TOKEN}\"" }]
      }
    }$(for t in ${DKIM_TOKENS}; do printf ',
    {
      "Action": "UPSERT",
      "ResourceRecordSet": {
        "Name": "%s._domainkey.%s",
        "Type": "CNAME",
        "TTL": 300,
        "ResourceRecords": [{ "Value": "%s.dkim.amazonses.com" }]
      }
    }' "$t" "${CLEAN_DOMAIN}" "$t"; done)
  ]
}
EOF

aws route53 change-resource-record-sets --hosted-zone-id "${HOSTED_ZONE_ID}" --change-batch "file://${CHANGE_BATCH_FILE}" >/dev/null
rm -f "${CHANGE_BATCH_FILE}"

echo "--> [4/4] Updating main infrastructure stack (${MAIN_STACK_NAME} in ${MAIN_REGION})..."
aws cloudformation deploy \
  --template-file "${MAIN_TEMPLATE}" \
  --stack-name "${MAIN_STACK_NAME}" \
  --parameter-overrides \
    Environment="${ENVIRONMENT}" \
    CustomDomainName="${CLEAN_DOMAIN}" \
    CloudFrontAcmCertificateArn="${CERT_ARN}" \
    Route53HostedZoneId="${HOSTED_ZONE_ID}" \
    SesDomain="${CLEAN_DOMAIN}" \
    AppUrl="https://${CLEAN_DOMAIN}" \
  --capabilities CAPABILITY_NAMED_IAM \
  --region "${MAIN_REGION}"

echo "=================================================================="
echo " Route 53 Custom Domain Setup Complete! "
echo " Name Servers: ${NAME_SERVERS}"
echo " Check health: curl -I https://${CLEAN_DOMAIN}/api/health"
echo "=================================================================="
