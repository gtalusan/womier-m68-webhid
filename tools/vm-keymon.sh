#!/bin/bash
# Watch the M68's key events inside the Parallels VM (DKS verification).
# Run one of these in a second terminal while uploading with vm-run.sh.
set -e
VM_HOST="${M68_VM_HOST:-10.211.55.47}"
VM_USER="${M68_VM_USER:-parallels}"
KEY="$(dirname "$0")/vm_key"

ssh -t -i "$KEY" "$VM_USER@$VM_HOST" \
  "sudo python3 -u /home/$VM_USER/m68/keymon.py $*"
