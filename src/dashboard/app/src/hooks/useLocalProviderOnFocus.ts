import { useEffect, useRef } from 'react'
import { getLocalProvider, type LocalProviderResponse } from '../api/settings'

/** Ollama arranca o se cierra fuera de la app: al volver a la ventana se vuelve a detectar, sin recargar. */
export function useLocalProviderOnFocus(onDetected: (local: LocalProviderResponse) => void) {
  const callback = useRef(onDetected)
  callback.current = onDetected
  useEffect(() => {
    let disposed = false
    const detect = () =>
      void getLocalProvider()
        .then((local) => {
          if (!disposed) callback.current(local)
        })
        .catch(() => {})
    window.addEventListener('focus', detect)
    return () => {
      disposed = true
      window.removeEventListener('focus', detect)
    }
  }, [])
}
