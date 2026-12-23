/** Pure URL policy shared by the dashboard and the MCP browser. */
export function localPreviewUrl(input: string): string | null {
  const value = input.trim()
  if (!value) return null
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(value)
  const hostWithPort = /^[^\s/:?#]+:\d+(?:[/?#]|$)/.test(value)
  try {
    const url = new URL(hasScheme && !hostWithPort ? value : `http://${value}`)
    const host = url.hostname
    return (url.protocol === 'http:' || url.protocol === 'https:') &&
      (host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '[::1]' ||
        host.endsWith('.localhost'))
      ? url.href
      : null
  } catch {
    return null
  }
}

/** `URL.port` queda vacío con el puerto por defecto del esquema. */
export function urlPort(value: string): number {
  const { port, protocol } = new URL(value)
  return Number(port) || (protocol === 'https:' ? 443 : 80)
}

export function referenceUrl(input: string): string | null {
  const value = input.trim()
  // Sin esquema ("www.exosat.com") se lee como https, igual que la barra de un navegador.
  const url = URL.parse(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`)
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return null

  const host = url.hostname.replace(/\.$/, '')
  if (/\.(local|lan|internal|home\.arpa)$/i.test(host)) return null
  // Reject IPv6 literals outside the global unicast prefix.
  if (host.startsWith('[')) return /^\[[23][\da-f]{3}:/.test(host) ? url.href : null
  if (host !== 'localhost' && !host.includes('.')) return null

  // URL normalizes alternate IPv4 spellings to dotted decimal before the range check.
  const ipv4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host)
  if (ipv4) {
    const first = Number(ipv4[1])
    const second = Number(ipv4[2])
    if (
      first === 0 ||
      first === 10 ||
      (first === 100 && second >= 64 && second <= 127) ||
      first === 127 ||
      (first === 169 && second === 254) ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168) ||
      first >= 224
    )
      return null
  }
  return url.href
}
