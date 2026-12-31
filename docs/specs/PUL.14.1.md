# PUL.14.1 — Toda la interfaz en el idioma elegido

Estado: GO de Carlos (2026-12-31): 9 idiomas (en, es, fr, de, pt-BR, ja, ko, zh-Hans, ru); sin elección, arranca siempre en inglés. UI: `docs/reference/ui-criterios.md`.

## Hoy (medido el 2026-12-31, `d290f2ce`)
- ~810 textos visibles distintos (~2.000 palabras) en 75 archivos de `src/dashboard/app/src`; 359 apariciones en `OrchestSettingsView.tsx`. Conteo por AST, aproximado.
- El idioma es `'en' | 'es'` en `App.tsx:492` (localStorage `orchestos-language`) y baja por props a 5 vistas; el resto no lo recibe.
- El servidor solo traduce los avisos de actualización (`handlers/dashboard-build.ts:63`, `server.ts:922`).

## Referencias (2026-12-31)
- T3 (`apps/web/src/i18n`): inglés como texto fuente, un JSON por idioma cargado al elegirlo. en, de, es, fr, ja, ko, pl, pt-BR, ru, sv, zh.
- Orca (`config/i18n-translation-source.md`): i18next; lo que falta cae a inglés; extracción automática. en, de, es, fr, ja, ko, pt-BR, ru, tr, zh-Hans, zh-Hant (móvil).

## Decisión
- Módulo propio `app/src/i18n/`, sin dependencia: `useT()` → `t('Save changes')`, `t('{count} files', { count })`; plurales con `Intl.PluralRules`; `msg('…')` marca textos
  de constantes de módulo, que se traducen al pintar. Se suscribe con `useSyncExternalStore`: cambiar de idioma no recarga ni pierde borradores o terminales.
- **La clave es el texto en inglés**: el inglés no cambia y los flujos de `ui:gate` que buscan texto siguen valiendo.
- `locales/<idioma>.json`, carga diferida; si falta un texto, sale en inglés.
- Mensajes fijos del servidor: la interfaz los busca en el catálogo; detalle técnico, salida de comandos y nombres propios quedan igual. Se quita `?language=`.
- Fechas y números con el idioma elegido. `<html lang>` se actualiza.
- Language pasa de botones a menú, cada idioma con su propio nombre.
- **No cambia**: el idioma en que responden los agentes, prompts, CLI, contenido del usuario, dictado.

## Check (`scripts/check-i18n.ts`, dentro de `bun run lint`)
Falla si: un texto visible no pasa por `t`/`msg` (excepciones declaradas: marcas, comandos); falta una clave en algún idioma; sobra una clave; los `{huecos}` no coinciden.
Probado en rojo y verde con un caso por regla.

## Pasos (un commit cada uno)
1. `PUL.14.1.1` base, menú, check (con presupuesto que solo baja) y Settings completo, en inglés y español.
2. `PUL.14.1.2` resto de la interfaz y mensajes del servidor; presupuesto a cero.
3. `PUL.14.1.3` los demás idiomas; revisión de cada catálogo por otro modelo.
4. `PUL.14.1.4` en vivo: recorrer las vistas en cada idioma, oscuro y claro en español y alemán (textos largos) y japonés (fuente); nada cortado ni desbordado.

## Verificación
Tests de `t` (huecos, plural, caída a inglés, cambio en caliente), check a cero, `ui:gate` de Settings y shell, dashboard real.

## Riesgo
Nadie nativo revisa los idiomas que Carlos no lee: la traducción es de modelo, revisada por otro modelo.
