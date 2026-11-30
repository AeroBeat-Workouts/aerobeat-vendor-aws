#!/usr/bin/env bash
# Create or update the EC2 launch template the API uses to start a GPU worker.
#   AWS_PROFILE=aerobeat ops/worker-template.sh <ami-id>
# The instance writes its env file from user data, starts the worker, and the worker
# shuts the machine down after 10 idle minutes (shutdown => terminate, so billing stops).
set -euo pipefail
export AWS_REGION=us-east-1 AWS_PAGER=""
AWS="${AWS:-aws}"; AMI="${1:?ami id}"
ACCT="$($AWS sts get-caller-identity --query Account --output text)"
SG="$($AWS ec2 describe-security-groups --filters Name=group-name,Values=aerobeat-worker --query 'SecurityGroups[0].GroupId' --output text)"
USERDATA=$(cat << EOT | base64 -w0
#!/bin/bash
cat > /etc/aerobeat-worker.env << ENV
AWS_REGION=us-east-1
BUCKET=aerobeat-charts-$ACCT
TABLE_PREFIX=aerobeat-
IDLE_MINUTES=10
STABLE_VERSION=1.5.3
STABLE_WEIGHTS=9616d0e03c4e370e68a45b9d247322a814e54dc9d121a448c67b0dc7198f235c
CONVERTER_VERSION=web-content-authoring@0.1.0
HOME=/home/ubuntu
ENV
command -v zip >/dev/null || apt-get -qq install -y zip unzip >/dev/null 2>&1
# Pull the current service code so fixes ship without a new AMI.
if aws s3 cp s3://aerobeat-charts-$ACCT/worker-code/src.tgz /tmp/src.tgz --region us-east-1 2>/dev/null; then
  sudo -u ubuntu tar xzf /tmp/src.tgz -C /opt/aerobeat/src
fi
systemctl start aerobeat-worker
# Safety net: never run longer than 6 hours whatever happens.
shutdown -h +360
EOT
)
DATA=$(python3 -c "import json,sys;print(json.dumps({'ImageId':sys.argv[1],'InstanceType':'g6.xlarge','IamInstanceProfile':{'Name':'aerobeat-worker'},
 'SecurityGroupIds':[sys.argv[2]],'InstanceInitiatedShutdownBehavior':'terminate','UserData':sys.argv[3],
 'BlockDeviceMappings':[{'DeviceName':'/dev/sda1','Ebs':{'VolumeSize':100,'VolumeType':'gp3','DeleteOnTermination':True}}],
 'MetadataOptions':{'HttpTokens':'required'}}))" "$AMI" "$SG" "$USERDATA")
if $AWS ec2 describe-launch-templates --launch-template-names aerobeat-worker >/dev/null 2>&1; then
  V=$($AWS ec2 create-launch-template-version --launch-template-name aerobeat-worker --launch-template-data "$DATA" --query LaunchTemplateVersion.VersionNumber --output text)
  $AWS ec2 modify-launch-template --launch-template-name aerobeat-worker --default-version "$V" >/dev/null; echo "template version $V"
else
  $AWS ec2 create-launch-template --launch-template-name aerobeat-worker --launch-template-data "$DATA" \
    --tag-specifications 'ResourceType=launch-template,Tags=[{Key=project,Value=aerobeat}]' --query LaunchTemplate.LaunchTemplateId --output text
fi
