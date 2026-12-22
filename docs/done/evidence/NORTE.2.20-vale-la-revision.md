# NORTE.2.20 — ¿La revisión visual vale su tiempo? (12-22)

**Respuesta: mirar vale en lo visual nuevo; como paso fijo de cada cambio, no.** Lo medible lo encuentra código en ~1 s.

## Corridas guardadas (42 directas de OrchestOS con navegador, `~/.orchestos/e2e/compare/`)
- 5 (12 %) llevaron a una corrección; 37 solo confirmaron. Las 5 son el mismo caso: pedido 1, número con letra demasiado fina.
- Claude Code solo eligió letra gruesa sin mirar en 3 de 3; OrchestOS también en las demás corridas del pedido 1.
- Del paso anterior a la captura al final: mediana 16 s; con la captura actual, 11,5–12,4 s (2 corridas). Con corrección: 31–59 s.
- Resultado final frente a Claude Code solo: pedido 1, mismo cambio; pedido 3, 3 líneas en todas; pedido 2, a ciegas, 10/8 y 10/8,5
  contra 9/8 y 10/9 (`NORTE.2.18-inspeccion.md`). Sin ventaja medible de calidad; muestra chica.
- Pedido 4 con la captura actual (`2026-12-29`): 45,4 y 40,3 s contra 32,1 y 29,0 s. **Sigue sin igualar.** Pedido 1: 21–23 s contra 22 s.

## Fallos plantados en `historia.html` (10 fallos + página limpia; Opus 5.5 medium, 2 intentos)
| Fallo | Captura de pantalla | Captura de página completa | Código, sin modelo |
|---|---|---|---|
| Contraste fuerte, contraste leve | sí, sí | sí, sí | sí, sí |
| Texto que se sale a 390 px | sí | sí | sí |
| Foto rota | sí | sí | sí |
| Texto encimado en la foto | sí (ve que falta un párrafo) | sí (igual) | sí |
| Pie ilegible | **no** | sí | sí |
| Menú que no responde | **no** | **no** | sí |
| Enlace a página inexistente | **no** | **no** | sí |
| Estilo pobre | sí | sí | **no** |
| Errata en el título | sí | sí | **no** |
| **Total** | **7/10** | **8/10** | **8/10** |
| Tiempo por revisión | ~12 s | ~13 s | ~1 s |
| Página limpia | dice que hay fallos 2/2 | dice que hay fallos 2/2 | nada |

- La falsa alarma de página completa es de nuestra captura: `.grain` es `position: fixed` y cubre solo la primera pantalla; se ve un corte.
- En la portada, más compleja, el código dio falsas alarmas de texto encimado (3 elementos) y tardó 3,5 s: esa regla no está lista.
- Límites: 63 de 66 respuestas (una llamada se colgó; faltan `menu-muerto` pantalla 1, `desborde-390` página 2 y código 2). Al modelo se le
  pidió buscar fallos: en uso real puede encontrar menos y alarmar menos. El código se escribió conociendo los fallos.
- Releer el código con el modelo también se probó (~17 s), pero los fallos iban al final del CSS, demasiado a la vista: no se usa.
Crudo y scripts: `~/.orchestos/e2e/compare/2026-12-22-plantados/`.

## Qué hacen los demás
- **Claude Code**: recomienda darle una comprobación que pase o falle; cuánto se exige lo decide el usuario. Un revisor al que se le piden
  problemas "will always find *something*". https://code.claude.com/docs/en/best-practices.md
- **Cursor** y **Codex**: tienen navegador y capturas; su documentación no dice que miren siempre tras cada cambio. En Codex se pide.
  https://docs.grok.com/build/agents-window/agent/tools/browser.md (redirección de cursor.com) · https://learn.chatgpt.com/docs/browser.md
- **Autocorrección sin señal externa**: no mejora y a veces empeora. https://arxiv.org/abs/2310.01798
- **WebGen-Agent**: añadir capturas sube la apariencia de 3,0 a 3,6 y la exactitud solo de 45,9 a 46,6 %; probar la página como usuario la
  sube a 49,9 %. https://arxiv.org/html/2509.22644v1
- **ScreenProof**: los modelos grandes marcan fallos en 18–62 % de pantallas reales limpias. https://arxiv.org/abs/2611.10234

## Recomendación (falta el GO de Carlos)
1. **Siempre, por código, ~1 s:** contraste, texto que se sale, imágenes y enlaces rotos, botones que no responden, errores de consola.
2. **Mirar la imagen solo si** hay página o sección nueva, rediseño, tipografía, imagen o animación, o si el código encontró algo. Página
   completa en las nuevas, con las capas fijas resueltas.
3. **Quitar:** la captura obligatoria en arreglos de función (el menú se prueba tocándolo) y en cambios chicos de texto o color.
4. **Meta:** mismo tiempo que Claude Code solo en cada pedido, con los 10 fallos plantados detectados y cero alarmas en la página limpia.

## Aplicado con el GO de Carlos (12-22)
- `preview_screenshot` añade `issues` por ancho (`src/mcp/preview-issues.ts`); `images: false` da solo el informe. La captura sin argumentos
  no lo incluye. La regla de texto encimado se quitó por sus falsas alarmas: ese fallo queda para la imagen.
- El texto del chat y de las tareas pide imagen solo en lo visual nuevo; un arreglo de función se prueba tocándolo.
- En página completa, las capas fijas ya no dejan un corte falso (`src/mcp/preview-layers.ts`).

**Fallos plantados:** los 7 medibles, detectados; nada en la página limpia ni en la portada. 1,1–2,7 s; portada 4,6 s. Los otros 3 (estilo,
errata, texto encimado) los detectó la imagen en la prueba anterior; no se repitió con el modelo tras el cambio.

| Pedido (`2026-12-30`, 2 corridas) | Antes | Ahora | Claude Code solo |
|---|---|---|---|
| 1 | 21–23 s | 21 y 29 s | 14–26 s |
| 3 | 33–36 s | 32 y 33 s | 30–33 s |
| 4 | 40–45 s | 35 y 39 s | 29–32 s: **sin igualar** |

La segunda corrida del pedido 3 se repitió: el navegador del comparador se colgó mientras corrían otras pruebas. Los tiempos son previos a los
tres arreglos de la revisión de Codex en los pedidos 1 y 3 (primera): texto recortado a propósito, enlace con hijo pulsable y plazo vencido.

## Pedido 4: dónde se va el tiempo (12-22, corridas `2026-12-31`)
| | Corridas | Mediana |
|---|---|---|
| OrchestOS (con el arreglo de encuadre probado abajo) | 43, 44, 46 s | 44 s |
| Claude Code solo | 25, 33, 70 s | 33 s |

- **La captura tarda 6,3–6,6 s**, más la respuesta posterior. En estas tres corridas OrchestOS además abrió la foto nueva: la miró dos veces.
- Claude Code solo abre la foto nueva (< 0,1 s) y en 2 de 3 corridas no ve la página. En la de 70 s intentó una captura y no tuvo permiso para abrirla.
- **La página se congela al cargar:** tres tramos de ~1,25 s. Sin `js/main.js` la captura aislada baja de 4,6–6,8 a 4,4–4,7 s; sin las fuentes de red,
  5,3–5,6 s. La comprobación por código cuesta ~20 ms aquí.
- **Probado y retirado:** no esperar los 3 s del encuadre cuando la cabecera fija tapa un borde. Captura aislada antes 5,5–5,9 s, después
  5,6–7,6 s: sin ganancia, porque la espera coincide con el congelamiento. `qa` halló además que no esperaba una cabecera que se oculta sola.
- **Propuesta, falta la decisión de Carlos:** si solo se reemplaza el archivo de una foto, mirar la foto nueva y no capturar la página. Se pierde
  ver cómo queda dentro de la sección.
- El commit no pedido de `2026-12-30/3-A-1`: ningún texto de OrchestOS lo pide; la sesión carga las reglas globales de Carlos ("un commit por
  ítem"). Es la causa probable, no comprobada.

### Aplicado con el GO de Carlos (corridas `2027-01-01`, solo el lado de OrchestOS)
Al cambiar solo un archivo de imagen: abrirlo, comprobar que la página apunta a él y terminar, sin captura.
**35, 35 y 36 s**, antes 43–46 s; Claude Code solo, 25, 33 y 70 s (`2026-12-31`). Ninguna corrida capturó y las tres abrieron la foto nueva.
En la tercera aclaró otra foto oscura, la de la ventana (`fotos/ventana-logo.jpeg`), y lo dijo al final; las demás corridas de hoy, la del póster.
