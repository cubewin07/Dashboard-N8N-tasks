/**
 * Names never print over each other (P13-T06). Labels are offered most important
 * first; one that would cover an accepted label is left out this frame. Pure: boxes
 * in screen units, no three.js.
 */

export interface LabelBox {
  /** Bottom centre of the text. */
  x: number
  y: number
  halfWidth: number
  height: number
}

/** A label that was hidden needs this much more room to come back, so it does not flicker. */
const RETURN_MARGIN = 1.25

/** Rough width of the label font: average glyph advance per em. */
export const GLYPH_EM = 0.56

/** Longest line and number of lines of a label text. */
export function textExtent(text: string): { chars: number; lines: number } {
  let chars = 0
  let lines = 0
  for (const line of text.split('\n')) {
    lines += 1
    if (line.length > chars) chars = line.length
  }
  return { chars, lines }
}

export class LabelSpace {
  private readonly boxes: LabelBox[] = []
  /** Whose each box is: nobody's name has to keep clear of their own icon. */
  private readonly owners: string[] = []
  private used = 0

  clear(): void {
    this.used = 0
  }

  /** Takes the space without asking (the hovered or selected person, a status icon). */
  reserve(box: LabelBox, owner = ''): void {
    const slot = this.boxes[this.used] ?? (this.boxes[this.used] = { x: 0, y: 0, halfWidth: 0, height: 0 })
    slot.x = box.x
    slot.y = box.y
    slot.halfWidth = box.halfWidth
    slot.height = box.height
    this.owners[this.used] = owner
    this.used += 1
  }

  /** Takes the space if it is free. `wasShown`: the label was drawn last frame. */
  claim(box: LabelBox, wasShown: boolean, owner = ''): boolean {
    const grow = wasShown ? 1 : RETURN_MARGIN
    for (let i = 0; i < this.used; i += 1) {
      if (owner !== '' && this.owners[i] === owner) continue
      const o = this.boxes[i]!
      if (Math.abs(box.x - o.x) >= (box.halfWidth + o.halfWidth) * grow) continue
      const gap = Math.abs(box.y + box.height / 2 - (o.y + o.height / 2))
      if (gap < ((box.height + o.height) / 2) * grow) return false
    }
    this.reserve(box, owner)
    return true
  }
}
