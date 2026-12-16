import { motion } from 'motion/react'
import { type ReactNode, useEffect, useState } from 'react'
import { exitFallbackMs, spring } from '../../lib/springs'

export function SlidePane({
  side,
  open,
  toggles,
  unmountClosed = false,
  className,
  children,
}: {
  side: 'left' | 'right'
  open: boolean
  /** Bumped in the same event as an explicit toggle; any other change of `open` applies without motion. */
  toggles: number
  unmountClosed?: boolean
  className?: string
  children: ReactNode
}) {
  const [state, setState] = useState({ open, toggles, animated: false, exited: !open })
  if (state.open !== open || state.toggles !== toggles) {
    const animated =
      state.open !== open &&
      state.toggles !== toggles &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    setState({ open, toggles, animated, exited: !open && !animated })
  }
  const closed = !open && state.exited
  const closing = !open && !state.exited
  const finishExit = () =>
    setState((current) => (current.open ? current : { ...current, exited: true }))

  // A throttled tab can stall the animation and never report completion.
  useEffect(() => {
    if (!closing) return
    const timer = setTimeout(
      () => setState((current) => (current.open ? current : { ...current, exited: true })),
      exitFallbackMs(spring.moderate),
    )
    return () => clearTimeout(timer)
  }, [closing])

  const { exit, ...enter } = spring.moderate
  return (
    <motion.div
      className={
        closed ? 'hidden' : `flex shrink-0 ${closing ? '[&_hr]:invisible' : ''} ${className ?? ''}`
      }
      inert={!open}
      initial={false}
      animate={open ? { x: 0, opacity: 1 } : { x: side === 'left' ? -16 : 16, opacity: 0 }}
      transition={state.animated ? (open ? enter : exit) : { duration: 0 }}
      onAnimationComplete={finishExit}
    >
      {unmountClosed && closed ? null : children}
    </motion.div>
  )
}
