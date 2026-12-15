export function render(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{([\s\S]*?)\}\}/g, (placeholder, name: string) => {
    if (!/^[A-Za-z_]\w*$/.test(name))
      throw new Error(`Unresolved prompt placeholder: ${placeholder}`)
    const value = vars[name]
    if (!Object.hasOwn(vars, name) || value === undefined)
      throw new Error(`Missing prompt variable: ${name}`)
    return value
  })
}
