/** Un enlace relativo lo bloquea el lector de Markdown; como ruta en código, abre el archivo del proyecto. */
export const docLinks = (markdown: string) =>
  markdown.replace(
    /(?<!!)\[([^\]\n]+)\]\((?![a-z][a-z\d+.-]*:|#|\/\/)([^)\s]+)\)/gi,
    (_, label: string, path: string) => {
      const file = `\`${path}\``
      return label === path || label === file ? file : `${label} (${file})`
    },
  )
