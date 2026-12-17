#!/usr/bin/env bash
set -euo pipefail

# Bloquean hooks, candado, tsc, secretos, Biome y cierres sin podar; el resto avisa.
cd "$(git rev-parse --show-toplevel)"

# Evita que el hook instalado diverja de esta fuente versionada.
echo "🧭 Verificando protocolo de agentes y hooks..."
bun run hooks:check

# Evita que otra sesión escriba en el mismo árbol.
echo "🔒 Verificando candado de un escritor por árbol..."
if ! node scripts/writer-lock.mjs check "$PWD"; then
  echo "✗ Commit rechazado: otro agente tiene el candado de este árbol (AGENTS.md § Un árbol, un escritor)." >&2
  exit 1
fi

echo "🔍 Running pre-commit typecheck..."
bun run typecheck

echo "🔐 Verificando secretos en cambios staged..."
bun run security:secrets

echo "🎨 Verificando Biome en archivos staged..."
biome_files=()
while IFS= read -r -d '' file; do
  case "$file" in
    *.ts|*.tsx|*.js|*.mjs|*.json|*.jsonc|*.css) biome_files+=("$file") ;;
  esac
done < <(git diff --cached --name-only --diff-filter=ACMR -z)
if ((${#biome_files[@]})); then
  if ! bunx biome check --diagnostic-level=error --no-errors-on-unmatched --files-ignore-unknown=true "${biome_files[@]}"; then
    for file in "${biome_files[@]}"; do
      if ! git diff --quiet -- "$file"; then
        printf '✗ biome: cambios sin stagear en %q; formatea y stagea antes de commitear\n' "$file" >&2
        exit 1
      fi
    done
    for file in "${biome_files[@]}"; do
      if ! bunx biome check --write --diagnostic-level=error --no-errors-on-unmatched --files-ignore-unknown=true "$file"; then
        printf '✗ biome: errores no autoformateables en %q\n' "$file" >&2
        exit 1
      fi
      git add -- "$file"
      printf '🎨 Biome formateó %q\n' "$file"
    done
    if ! bunx biome check --diagnostic-level=error --no-errors-on-unmatched --files-ignore-unknown=true "${biome_files[@]}"; then
      printf '✗ biome: el check sigue fallando tras autoformatear\n' >&2
      exit 1
    fi
  fi
fi

bun run scripts/plan-gate.ts --closed-only

if git diff --cached --name-only --diff-filter=ACMRTUXB | grep -Fxq 'PLAN.md'; then
  # PLAN.md es la fuente de verdad; la DB se reconcilia desde él.
  echo "🧩 Reconciliando DB desde PLAN.md..."
  bun run plan:reconcile
fi

# Estos controles informan problemas sin bloquear el commit.
if git diff --cached --name-only --diff-filter=ACMRTUXB | grep -Fxq 'PLAN.md'; then
  if ! bun run scripts/plan-gate.ts; then echo "⚠ plan-gate: aviso, no bloquea" >&2; fi
fi
if ! bun run agent:live-gate; then echo "⚠ agent:live-gate: aviso, no bloquea" >&2; fi
if ! bun run ui:text-gate; then echo "⚠ ui:text-gate: aviso, no bloquea" >&2; fi

# .orchestos/feature-status.json deriva de PLAN.md; función pura, segura también en worktrees.
echo "🗺️  Regenerando .orchestos/feature-status.json desde PLAN.md..."
bun run plan:status
git add .orchestos/feature-status.json

