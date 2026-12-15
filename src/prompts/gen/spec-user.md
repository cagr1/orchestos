{{context}}
## Task to spec
ID: {{taskId}}
Description: {{description}}

Generate the spec body markdown for this task. Use the template structure:

## Contexto
<explain the background>

## Descripción
<explain what must be done>

{{design}}## Criterios de aceptación
- [ ] WHEN <trigger/condition> THEN <observable result>

## Notas
<any relevant notes>

After the body, add a ---capabilities block. Investigate the existing specs above
to determine which existing specs (by their ID) are modified or removed.
Use the *spec IDs* from "Existing specs" for modified/removed entries.
