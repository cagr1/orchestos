# Lectura de secretos en tareas de CLI

NAT.2.1 aplica las rutas de lectura denegada de Claude a las tareas de Codex
y OpenCode. Codex declara la denegación en su perfil de permisos y conserva
la escritura en el directorio de trabajo y en el home.

OpenCode usa `sandbox-exec` en macOS para sus tareas, incluido el proceso
servidor. Puede leer `~/.local/share/opencode/auth.json` para autenticarse.
En Linux y Windows, OpenCode arranca sin este bloqueo del sistema operativo.
Si falta `sandbox-exec` en macOS, también arranca sin el bloqueo y emite un aviso.
