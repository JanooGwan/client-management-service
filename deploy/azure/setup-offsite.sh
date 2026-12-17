#!/usr/bin/env bash
# Run once in Azure Cloud Shell as the subscription owner, not on the VM.
set -euo pipefail
[[ $# == 3 && "$3" =~ ^[a-z0-9]{3,24}$ ]] || {
  echo "Usage: setup-offsite.sh VM_RESOURCE_GROUP VM_NAME NEW_STORAGE_ACCOUNT (3-24 lowercase letters and digits)" >&2
  exit 2
}
vm_group=$1 vm=$2 account=$3
# A separate group survives deletion of the VM's group.
group=meetly-backup
role="Meetly Backup Uploader"

location=$(az vm show -g "$vm_group" -n "$vm" --query location -o tsv)
group_id=$(az group create -n "$group" -l "$location" --query id -o tsv)
account_id=$(az storage account create -g "$group" -n "$account" -l "$location" --sku Standard_LRS --kind StorageV2 \
  --https-only true --min-tls-version TLS1_2 --allow-blob-public-access false --allow-shared-key-access false \
  --query id -o tsv)
az storage container-rm create -g "$group" --storage-account "$account" -n backups --public-access off -o none
az storage account management-policy create -g "$group" --account-name "$account" -o none --policy '{
  "rules": [{"name": "expire-backups", "enabled": true, "type": "Lifecycle", "definition": {
    "filters": {"blobTypes": ["blockBlob"], "prefixMatch": ["backups/"]},
    "actions": {"baseBlob": {"delete": {"daysAfterCreationGreaterThan": 14}}}}}]}'

# Adding is the only permission. Someone who takes over the VM cannot read, replace or delete earlier backups.
if [[ -z $(az role definition list --name "$role" --scope "$group_id" --query '[].roleName' -o tsv) ]]; then
  az role definition create -o none --role-definition "{
    \"Name\": \"$role\", \"Description\": \"Add new Meetly backups without reading or changing existing ones\",
    \"Actions\": [], \"DataActions\": [\"Microsoft.Storage/storageAccounts/blobServices/containers/blobs/add/action\"],
    \"AssignableScopes\": [\"$group_id\"]}"
fi
az vm identity assign -g "$vm_group" -n "$vm" -o none
vm_identity=$(az vm show -g "$vm_group" -n "$vm" --query identity.principalId -o tsv)
me=$(az ad signed-in-user show --query id -o tsv)
container="$account_id/blobServices/default/containers/backups"

# A new role or identity can take a few minutes to become visible.
grant() {
  for _ in {1..20}; do
    if az role assignment create --assignee-object-id "$1" --assignee-principal-type "$2" --role "$3" \
      --scope "$container" -o none; then return; fi
    sleep 15
  done
  echo "Could not assign: $3" >&2
  exit 1
}
grant "$vm_identity" ServicePrincipal "$role"
grant "$me" User "Storage Blob Data Reader"

echo "Ready. Run this on the VM:"
echo "  echo https://$account.blob.core.windows.net/backups | sudo tee /etc/meetly/offsite.url"
