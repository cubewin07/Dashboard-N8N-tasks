import type { PoseKey } from './poses'

/**
 * Small pure rules for how people behave towards each other. The director owns
 * the state; nothing here reads a clock or draws a random number.
 */

const TWO_PI = Math.PI * 2

/** Shortest signed angle from `from` to `to`, in (-π, π]. */
export function angleBetween(from: number, to: number): number {
  let diff = (to - from) % TWO_PI
  if (diff > Math.PI) diff -= TWO_PI
  if (diff < -Math.PI) diff += TWO_PI
  return diff
}

/** Turn from the desk heading towards a visitor, no further than a chair swivels. */
export function swivelTowards(deskHeading: number, toVisitor: number, maxSwivel: number): number {
  const diff = angleBetween(deskHeading, toVisitor)
  return deskHeading + Math.max(-maxSwivel, Math.min(maxSwivel, diff))
}

/** The pose of one side of a conversation (the renderer seats it when the body is seated). */
export function conversationPose(speaking: boolean): PoseKey {
  return speaking ? 'talk' : 'listen'
}

/** Someone asleep or in the middle of a game is left alone. */
export function canBeInterrupted(pose: PoseKey): boolean {
  return pose !== 'nap_desk' && pose !== 'sleep_bed' && !pose.startsWith('play_') && pose !== 'karaoke'
}
