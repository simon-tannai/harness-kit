#!/usr/bin/env bash
# Conductor setup script: runs in each new workspace, from the workspace directory.
# In Conductor: Settings > <this repository> > Scripts > Setup script: ./conductor/setup.sh
# Keep the logic here (committed) so every teammate's Conductor runs the same thing.
set -euo pipefail

if ! command -v node >/dev/null 2>&1; then
  echo "conductor/setup.sh: node is not on PATH. The hooks of the harness plugin need it." >&2
  exit 1
fi

if [ -f .nvmrc ]; then
  want="$(tr -d 'v \n' < .nvmrc)"
  have="$(node -v | tr -d 'v')"
  # Names such as lts/iron can't be compared with a version number.
  if [[ "$want" =~ ^[0-9] ]] && [ "${want%%.*}" != "${have%%.*}" ]; then
    echo "conductor/setup.sh: .nvmrc asks for Node ${want}, this workspace has ${have}. Switch Node before working here." >&2
  fi
fi

if ! command -v python3 >/dev/null 2>&1; then
  echo "conductor/setup.sh: python3 is not on PATH, so the ui-ux-pro-max searches won't run. The UI roles then work from the rules they can read without it." >&2
fi

pnpm install --frozen-lockfile
