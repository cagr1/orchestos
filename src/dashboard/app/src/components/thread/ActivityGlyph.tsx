import { motion } from 'motion/react'
import type { ReactNode } from 'react'

export type GlyphVerb =
  | 'Reading'
  | 'Searching'
  | 'Writing'
  | 'Editing'
  | 'Running'
  | 'Browsing'
  | 'Fetching'
  | 'Thinking'
  | 'Working'

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const

const loop = (duration: number, ease: 'linear' | 'easeInOut' = 'easeInOut') =>
  ({ duration, ease, repeat: Infinity }) as const

// Cada glifo anima solo su pieza móvil; la silueta estática ya distingue al verbo.
function art(verb: GlyphVerb, on: boolean): ReactNode {
  switch (verb) {
    case 'Reading':
      return (
        <>
          <path {...stroke} d="M3.5 1.75h5.75l3.25 3.25v9.25h-9z M9.25 1.75V5h3.25" />
          <motion.path
            {...stroke}
            d="M5.5 7.5h5"
            animate={on ? { y: [0, 5, 5], opacity: [1, 1, 0] } : {}}
            transition={{ ...loop(0.9, 'linear'), times: [0, 0.8, 1] }}
          />
        </>
      )
    case 'Searching':
      return (
        <motion.g
          animate={on ? { x: [0, 1.5, 0, -1.5, 0], y: [0, 1, 0, -1, 0] } : {}}
          transition={loop(1)}
        >
          <circle {...stroke} cx="6.75" cy="6.75" r="4.25" />
          <path {...stroke} d="M10 10l4 4" />
        </motion.g>
      )
    case 'Writing':
      return (
        <>
          <path {...stroke} d="M2.5 5.5h6 M2.5 10.5h8" />
          <motion.path
            {...stroke}
            d="M12.5 3.5v9"
            animate={on ? { x: [-4, -4, -2, -2, 0, 0] } : {}}
            transition={{ ...loop(0.7, 'linear'), times: [0, 0.3, 0.35, 0.65, 0.7, 1] }}
          />
        </>
      )
    case 'Editing':
      return (
        <>
          <path {...stroke} d="M10.5 1.75l3.25 3.25L6 12.75H2.75V9.5z" />
          <motion.path
            {...stroke}
            d="M7.5 14.25h6"
            animate={on ? { pathLength: [0, 1, 1], opacity: [1, 1, 0] } : {}}
            transition={{ ...loop(0.85, 'linear'), times: [0, 0.7, 1] }}
          />
        </>
      )
    case 'Running':
      return (
        <>
          <path {...stroke} d="M2.5 3.5l4.5 4.5-4.5 4.5" />
          <motion.path
            {...stroke}
            d="M8.5 12.5h5"
            animate={on ? { opacity: [1, 1, 0, 0] } : {}}
            transition={{ ...loop(1, 'linear'), times: [0, 0.5, 0.51, 1] }}
          />
        </>
      )
    case 'Browsing':
    case 'Fetching':
      return (
        <>
          <circle {...stroke} cx="8" cy="8" r="4.5" />
          <path {...stroke} d="M3.5 8h9 M8 3.5c-2 2.5-2 6.5 0 9 M8 3.5c2 2.5 2 6.5 0 9" />
          <motion.circle
            {...stroke}
            cx="8"
            cy="8"
            r="6.9"
            pathLength={100}
            strokeDasharray="22 78"
            animate={on ? { rotate: 360 } : {}}
            transition={loop(1.2, 'linear')}
          />
        </>
      )
    default:
      return (
        <>
          {[4, 7, 11, 8, 5].map((height, index) => (
            <motion.rect
              key={height}
              x={2.25 + index * 2.75}
              y={8 - height / 2}
              width="1.5"
              height={height}
              rx="0.75"
              fill="currentColor"
              animate={on ? { scaleY: [0.65, 1, 0.65], opacity: [0.55, 1, 0.55] } : {}}
              transition={{ ...loop(1.4), delay: index * 0.1 }}
            />
          ))}
        </>
      )
  }
}

/** `animate` ya incorpora reduced-motion y el estado: falso deja la silueta quieta. */
export function ActivityGlyph({ verb, animate }: { verb: GlyphVerb; animate: boolean }) {
  return (
    <motion.svg
      aria-hidden="true"
      data-glyph={verb}
      data-animated={animate ? '' : undefined}
      viewBox="0 0 16 16"
      className="size-4 shrink-0 text-app-accent"
      initial={animate ? { opacity: 0 } : false}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.12 }}
    >
      {art(verb, animate)}
    </motion.svg>
  )
}
