import { AnimatePresence, motion } from 'motion/react'
import type { ReactNode } from 'react'
import { spring } from '@/lib/springs'

/**
 * Cruza dos iconos (Send/Stop, Copy/Check). Ambos ocupan la misma celda de grid mientras uno sale, así que el
 * botón no salta ni necesita posicionamiento propio.
 */
export function IconSwap({ active, on, off }: { active: boolean; on: ReactNode; off: ReactNode }) {
  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const motionProps = reducedMotion
    ? { initial: false as const, transition: { duration: 0 } }
    : {
        initial: { opacity: 0, scale: 0.6 },
        exit: { opacity: 0, scale: 0.6, transition: spring.fast.exit },
        transition: spring.fast,
      }
  return (
    <span className="grid place-items-center">
      <AnimatePresence initial={false}>
        <motion.span
          key={active ? 'on' : 'off'}
          className="flex [grid-area:1/1]"
          data-icon-swap={active ? 'on' : 'off'}
          animate={{ opacity: 1, scale: 1 }}
          {...motionProps}
        >
          {active ? on : off}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}
