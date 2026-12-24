#!/usr/bin/env bash
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
PLUGIN="$(cd "$(dirname "$0")/../.." && pwd)"
python3 "$(dirname "$0")/test_agent_rules_setup.py" "$PLUGIN/scripts/agent-rules-setup.py"
