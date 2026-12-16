import type { RunItem } from '../../types/orchestos'

export function RunScreenshots({ screenshots }: Pick<RunItem, 'screenshots'>) {
  if (!screenshots?.length) return null
  return (
    <div className="flex flex-wrap gap-2">
      {screenshots.map(({ name, url }) => (
        <img
          key={url}
          src={url}
          alt={name}
          loading="lazy"
          className="max-w-full w-[240px] rounded-control border border-app"
        />
      ))}
    </div>
  )
}
