## resume
El worktree ya contiene tu intento anterior.

## resume-files
Archivos que cambió: {{files}}{{more}}

## resume-accepted
Ya aceptado, no lo toques:
{{accepted}}

## resume-project-changed
El proyecto cambió desde tu intento y esta copia ya lo trae: {{files}}{{more}}. Vuelve a leer esos archivos antes de editarlos.

## resume-conflicts
Esos cambios chocan con tu trabajo en: {{files}}. Resuélvelo primero conservando ambos; entre marcadores va antes lo tuyo y después lo del proyecto. No uses git.

## saved-attempt
Intento anterior guardado en {{path}}. {{reason}}

## saved-note
; rechazado guardado en {{path}}

## roadmap-missing
Roadmap checks missing (not pass): {{checks}}

## missing-outputs
missing declared output(s): {{paths}}

## outputs-not-created
Declarado, no creado: {{paths}}

## integrity-reexport
{{path}} ({{detail}}): implementa el código en el archivo declarado.

## integrity-minified
{{path}} ({{detail}}): divide el código en líneas legibles.

## integrity-test-tamper
{{path}} ({{detail}}): conserva los tests y sus asserts salvo que la tarea pida cambiarlos.

## integrity-check-tamper
{{path}} ({{detail}}): conserva la configuración de checks salvo que la tarea pida cambiarla.

## qa-opinion
Opinión del juez QA ({{model}}): {{reason}}

## qa-unavailable
QA no pudo revisar: {{error}}

## qa-format
Tu respuesta anterior no se pudo leer: {{error}}
Responde otra vez solo con el JSON en el formato pedido.

## qa-unreadable
la revisión no se pudo leer

## absent-outputs
faltan estos archivos declarados: {{paths}}

## unchanged-outputs
todos los outputs declarados existen, pero no hubo cambios

## verifier-unavailable
no pude verificar: {{error}}

## integration-blocked
No la integré porque tienes cambios sin guardar en: {{paths}}. Apply cuando quieras.

## integration-base-moved
No la integré porque el proyecto cambió mientras se verificaba. Apply cuando quieras.

## unexpected
unexpected: {{message}}

## not-saved
{{reason}}; no se pudo guardar el intento: {{error}}

## rate-limit-requeue
rate_limit — requeue once with backoff

## no-overwrite
No se sobrescribieron cambios del usuario: {{conflicts}}; intento guardado en {{path}}
