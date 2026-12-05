#!/usr/bin/env bash
set -euo pipefail

# `--show-toplevel`, no `--git-dir/..`: en un worktree `--git-dir` apunta al gitdir interno del repo principal.
cd "$(git rev-parse --show-toplevel)"

# 2026-08-17 — el hook instalado en .git/hooks/ (NO versionado por git) estuvo
# 11 días desincronizado de esta fuente (18 jul → 29 jul) sin que nadie lo
# notara: el paso de security:secrets se agregó acá pero nunca se recopió a
# .git/hooks/pre-commit, así que ningún commit en esa ventana pasó por el
# chequeo de secretos, en silencio, sin error. Este check se autodetecta a
# partir de la PRÓXIMA vez que alguien edite este archivo sin reinstalar.
echo "🧭 Verificando protocolo de agentes y hooks..."
bun run hooks:check

# 2026-10-20 AT.18 — Codex interactivo no tiene PreToolUse; el incidente AT.15 arrastró
# archivos de CI.17 desde el índice compartido, así que el commit comprueba el candado del árbol.
echo "🔒 Verificando candado de un escritor por árbol..."
if ! node scripts/writer-lock.mjs check "$PWD"; then
  echo "✗ Commit rechazado: otro agente tiene el candado de este árbol (AGENTS.md § Un árbol, un escritor)." >&2
  exit 1
fi

echo "🔍 Running pre-commit typecheck..."
bun run typecheck

echo "🔐 Verificando secretos en cambios staged..."
bun run security:secrets

echo "🚪 Verificando presupuesto de parseo sin validar..."
bun run scripts/boundary-budget.ts

echo "🧪 Verificando presupuesto de mock.module..."
bun run scripts/check-mock-module.ts

echo "🎨 Verificando presupuesto de CSS..."
bun run scripts/check-css-budget.ts

echo "🪪 Verificando nombre propio en src/..."
bun run scripts/check-proper-name.ts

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

if git diff --cached --name-only --diff-filter=ACMRTUXB | grep -Fxq 'PLAN.md'; then
  staged_plan="$(mktemp)"
  trap 'rm -f "$staged_plan"' EXIT
  git show :PLAN.md > "$staged_plan"
  echo "🧩 Verificando PLAN.md staged contra la DB..."
  if ! PLAN_RENDER_SOURCE="$staged_plan" bun run plan:render --check; then
    echo "✗ PLAN.md staged no coincide con render(DB); ejecuta: bun run plan:reconcile" >&2
    exit 1
  fi
  bun run scripts/plan-gate.ts
  rm -f "$staged_plan"
  trap - EXIT
fi

echo "🖥️ Verificando evidencia en vivo para dashboard/config..."
bun run agent:live-gate

echo "🔤 Verificando declaración de texto visible nuevo..."
bun run ui:text-gate

# .orchestos/feature-status.json deriva de PLAN.md; función pura, segura también en worktrees.
echo "🗺️  Regenerando .orchestos/feature-status.json desde PLAN.md..."
bun run plan:status
git add .orchestos/feature-status.json

# H.4.1 (PLAN.md § Bloque H) — mecaniza el scope-lock, hoy solo narrativo. Si
# nadie declaró scope con `agent:preflight --scope`, es no-op (no fuerza
# retrofits). Si hay scope declarado, exige justificación en PLAN.md para
# cualquier path staged fuera del glob — no bloquea trabajo transversal
# legítimo, exige que quede documentado en el mismo commit.
echo "🔒 Verificando scope-lock declarado..."
bun run scope:check
