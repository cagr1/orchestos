import { useEffect, useState } from 'react'
import type { RunItem } from '../../types/orchestos'

// Un <img src> no lleva el token del dashboard; la captura se pide con fetch y se muestra como blob.
function RunScreenshot({ name, url }: { name: string; url: string }) {
  const [image, setImage] = useState<{ source: string; url: string } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    let blobUrl: string | undefined
    void fetch(url, { signal: controller.signal })
      .then(async (response) => (response.ok ? response.blob() : null))
      .then((blob) => {
        if (!blob || controller.signal.aborted) return
        blobUrl = URL.createObjectURL(blob)
        setImage({ source: url, url: blobUrl })
      })
      .catch(() => {})
    return () => {
      controller.abort()
      if (blobUrl) URL.revokeObjectURL(blobUrl)
    }
  }, [url])
  return image?.source === url ? (
    <img
      src={image.url}
      alt={name}
      data-screenshot-source={url}
      loading="lazy"
      className="max-w-full w-[240px] rounded-control border border-app"
    />
  ) : null
}

export function RunScreenshots({ screenshots }: Pick<RunItem, 'screenshots'>) {
  if (!screenshots?.length) return null
  return (
    <div className="flex flex-wrap items-start gap-2">
      {screenshots.map(({ name, url }) => (
        <RunScreenshot key={url} name={name} url={url} />
      ))}
    </div>
  )
}
