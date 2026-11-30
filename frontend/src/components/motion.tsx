import { useLayoutEffect, useRef } from "react"
import { animate, useReducedMotion } from "motion/react"
import { ease } from "@/lib/motion"


/** Counts up to value when it first renders or changes; plain text under reduced motion. */
export function CountUp({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const from = useRef(0)
  const reduce = useReducedMotion()
  // Layout effect so the starting number is in place before the first paint.
  useLayoutEffect(() => {
    const node = ref.current
    if (!node || reduce) return
    node.textContent = Math.round(from.current).toLocaleString()
    const controls = animate(from.current, value, {
      duration: 0.9,
      ease,
      onUpdate: (v) => {
        from.current = v // an interrupted count resumes from where it stopped
        node.textContent = Math.round(v).toLocaleString()
      },
    })
    return () => controls.stop()
  }, [value, reduce])
  return <span ref={ref} className="tabular-nums">{value.toLocaleString()}</span>
}
