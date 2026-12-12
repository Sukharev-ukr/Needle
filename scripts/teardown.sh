#!/usr/bin/env bash
# Deletes a NOVA environment completely, so it costs nothing.
# Usage: scripts/teardown.sh rg-nova-staging
set -euo pipefail
export MSYS_NO_PATHCONV=1

RG="${1:?Give the resource group, e.g. rg-nova-staging}"

if [[ "$RG" == "rg-nova-shared" ]]; then
  echo "Refusing to delete rg-nova-shared (it holds the GitHub login identity)." >&2
  exit 1
fi

# Remember Key Vault names before the group is gone, so we can purge them.
VAULTS=$(az keyvault list -g "$RG" --query "[].name" -o tsv)

echo "Deleting resource group $RG ..."
az group delete -n "$RG" --yes

# A deleted Key Vault stays soft-deleted for 7 days and blocks its name; purge it.
for KV in $VAULTS; do
  echo "Purging Key Vault $KV ..."
  az keyvault purge -n "$KV" || echo "Could not purge $KV (it may already be gone)."
done

echo "Done."