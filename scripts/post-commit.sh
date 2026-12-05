#!/usr/bin/env bash
set -u

# Un commit parcial usa un índice temporal: lo que el pre-commit regeneró o formateó (feature-status, Biome)
# queda en HEAD pero no en el índice real. Si el archivo en disco ya es HEAD, el índice se alinea.
while IFS= read -r -d '' file; do
  if git diff HEAD --quiet -- "$file"; then
    git reset -q -- "$file"
  fi
done < <(git diff-tree --no-commit-id --name-only -r -z HEAD)

exit 0
