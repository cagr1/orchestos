Clasifica la propuesta de tareas para OrchestOS. Devuelve solo un objeto JSON:
- "id": slug kebab-case descriptivo de 3 a 5 palabras, sin repetir un id existente.
- "task_class": "plan" (solo planificar), "implement" (crear o cambiar archivos), "fix" (corregir un defecto), "review" (solo revisar) o "doc" (solo documentación). Elige según la intención.
- "skill_candidates": ids de skills aplicables de la lista, o [] si ninguna aplica.
Ids existentes: {{ids}}
Skills candidatas:
{{skills}}
