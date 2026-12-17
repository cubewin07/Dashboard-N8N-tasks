import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import faceAtlasJson from '@/content/catalog/face-atlas.json'
import {
  applyFaceCells,
  BLINK_MAX_INTERVAL_S,
  BROW_MAX_LIFT_PX,
  BROW_MIN_LIFT_PX,
  createBrowState,
  stepBrows,
  BLINK_MIN_INTERVAL_S,
  createBlinkState,
  createFaceRegions,
  createMouthState,
  DEFAULT_FACE_ATLAS,
  MOUTH_CELLS,
  mouthModeForClip,
  stepBlink,
  stepMouth,
  type EyeState,
} from '../faceAnim'

function makeUvAndColorAttributes() {
  // 2 body vertices (region 0/2 -> low R) + 4 eye (1,0,0) + 4 brow (0,1,0) + 4 mouth (0,0,1)
  const total = 14
  const uvs = new Float32Array(total * 2)
  const colors = new Float32Array(total * 3)

  // Body vertices at skin_01 cell center (0.5/16, 7.5/16)
  for (let i = 0; i < 2; i += 1) {
    uvs[i * 2] = 0.5 / 16
    uvs[i * 2 + 1] = 7.5 / 16
    colors[i * 3] = 0.01 // not > 0.5
  }

  const writeQuad = (start: number, col: number, row: number, r: number, g: number, b: number) => {
    const u0 = col / 8
    const u1 = (col + 1) / 8
    const v0 = row / 8
    const v1 = (row + 1) / 8
    const coords = [
      [u0, v1],
      [u1, v1],
      [u1, v0],
      [u0, v0],
    ]
    for (let k = 0; k < 4; k += 1) {
      const vi = start + k
      uvs[vi * 2] = coords[k]![0]!
      uvs[vi * 2 + 1] = coords[k]![1]!
      colors[vi * 3] = r
      colors[vi * 3 + 1] = g
      colors[vi * 3 + 2] = b
    }
  }

  writeQuad(2, 0, 0, 1, 0, 0) // eyes (verts 2..5)
  writeQuad(6, 0, 4, 0, 1, 0) // brows (verts 6..9)
  writeQuad(10, 0, 5, 0, 0, 1) // mouth (verts 10..13)

  return {
    uvAttr: new THREE.Float32BufferAttribute(uvs, 2),
    colorAttr: new THREE.Float32BufferAttribute(colors, 3),
  }
}

describe('faceAnim (P07b-T10)', () => {
  it('rewrites ONLY face vertices UVs in-place and preserves non-face UVs', () => {
    const { uvAttr, colorAttr } = makeUvAndColorAttributes()
    const bodyU0 = uvAttr.getX(0)
    const bodyV0 = uvAttr.getY(0)
    const bodyU1 = uvAttr.getX(1)
    const bodyV1 = uvAttr.getY(1)

    const regions = createFaceRegions(uvAttr, colorAttr, {
      startVertex: 2,
      vertexCount: 12,
      eyes: 'eyes_02',
      brows: 'brows_02',
      mouth: 'mouth_03',
    })

    expect(Array.from(regions.eyes.indices)).toEqual([2, 3, 4, 5])
    expect(Array.from(regions.brows.indices)).toEqual([6, 7, 8, 9])
    expect(Array.from(regions.mouth.indices)).toEqual([10, 11, 12, 13])

    const versionBefore = uvAttr.version
    applyFaceCells(uvAttr, regions, {
      eyes: 'eyes_02',
      brows: 'brows_02',
      mouth: 'mouth_03',
      eyeState: 'closed',
    })

    expect(uvAttr.version).toBeGreaterThan(versionBefore)

    // Non-face body vertices must not change
    expect(uvAttr.getX(0)).toBeCloseTo(bodyU0, 6)
    expect(uvAttr.getY(0)).toBeCloseTo(bodyV0, 6)
    expect(uvAttr.getX(1)).toBeCloseTo(bodyU1, 6)
    expect(uvAttr.getY(1)).toBeCloseTo(bodyV1, 6)

    // eyes_02 = [0, 1], closed offset = 2 -> cell [2, 1] on 8x8 grid
    const grid = faceAtlasJson.grid
    expect(uvAttr.getX(2)).toBeCloseTo(2 / grid, 6)
    expect(uvAttr.getX(3)).toBeCloseTo(3 / grid, 6)
    expect(uvAttr.getY(2)).toBeCloseTo(2 / grid, 6)
    expect(uvAttr.getY(4)).toBeCloseTo(1 / grid, 6)

    // brows_02 = [1, 4]
    expect(uvAttr.getX(6)).toBeCloseTo(1 / grid, 6)
    expect(uvAttr.getX(7)).toBeCloseTo(2 / grid, 6)
    expect(uvAttr.getY(6)).toBeCloseTo(5 / grid, 6)

    // mouth_03 = [2, 5]
    expect(uvAttr.getX(10)).toBeCloseTo(2 / grid, 6)
    expect(uvAttr.getX(11)).toBeCloseTo(3 / grid, 6)
    expect(uvAttr.getY(10)).toBeCloseTo(6 / grid, 6)
  })

  it('triggers blinks every 3.0–6.0 s cycling open -> half -> closed -> half -> open', () => {
    const state = createBlinkState('emp-01')
    expect(state.timeLeft).toBeGreaterThanOrEqual(BLINK_MIN_INTERVAL_S)
    expect(state.timeLeft).toBeLessThanOrEqual(BLINK_MAX_INTERVAL_S)

    const dt = 0.02
    let elapsed = 0
    const sequence: EyeState[] = []
    let firstBlinkStart = -1

    // Step 15 seconds with deterministic dt
    while (elapsed < 15) {
      const prev = state.current
      const next = stepBlink(state, dt)
      elapsed += dt
      if (prev === 'open' && next !== 'open' && firstBlinkStart < 0) {
        firstBlinkStart = elapsed
      }
      if (sequence.length === 0 || sequence[sequence.length - 1] !== next) {
        sequence.push(next)
      }
    }

    expect(firstBlinkStart).toBeGreaterThanOrEqual(BLINK_MIN_INTERVAL_S)
    expect(firstBlinkStart).toBeLessThanOrEqual(BLINK_MAX_INTERVAL_S + dt)
    // Verify at least 2 full blink cycles occurred with exact half -> closed -> half -> open progression
    const joined = sequence.join('>')
    expect(joined).toContain('open>half>closed>half>open')
  })

  it('forces closed eyes for sleep clips and happy eyes for celebrate', () => {
    const state = createBlinkState('emp-sleep')
    expect(stepBlink(state, 0.5, { eyesOverride: 'closed' })).toBe('closed')
    expect(stepBlink(state, 4.5, { eyesOverride: 'closed' })).toBe('closed')
    expect(stepBlink(state, 0.1, { eyesOverride: 'happy' })).toBe('happy')
    // Returning to normal resumes open
    expect(stepBlink(state, 0.01)).toBe('open')
  })

  it('is deterministic for the same seed and varies across different seeds', () => {
    const a1 = createBlinkState('alice')
    const a2 = createBlinkState('alice')
    const b = createBlinkState('bob')
    expect(a1.timeLeft).toBe(a2.timeLeft)
    expect(a1.timeLeft).not.toBe(b.timeLeft)
  })
})

describe('mouth (P12)', () => {
  it('maps clips to mouth modes', () => {
    expect(mouthModeForClip('stand_talk_a')).toBe('talk')
    expect(mouthModeForClip('sit_phone')).toBe('talk')
    expect(mouthModeForClip('karaoke')).toBe('sing')
    expect(mouthModeForClip('celebrate')).toBe('grin')
    expect(mouthModeForClip('frustrated')).toBe('frown')
    expect(mouthModeForClip('idle')).toBeNull()
  })

  it('flaps through real atlas cells while talking, with pauses, deterministically', () => {
    const a = createMouthState('emp_1')
    const b = createMouthState('emp_1')
    const seen = new Set<string | null>()
    const seq: (string | null)[] = []
    for (let i = 0; i < 300; i += 1) {
      const cell = stepMouth(a, 1 / 30, 'talk')
      seen.add(cell)
      seq.push(cell)
      expect(stepMouth(b, 1 / 30, 'talk')).toBe(cell)
      if (cell) expect(DEFAULT_FACE_ATLAS.cells[cell]).toBeDefined()
    }
    expect(seen.has(MOUTH_CELLS.talkOpen)).toBe(true)
    expect(seen.has(MOUTH_CELLS.talkSmall)).toBe(true)
    expect(seen.has(null)).toBe(true)
    // It changes shape many times in 10 s, but not every frame.
    const changes = seq.filter((c, i) => i > 0 && c !== seq[i - 1]).length
    expect(changes).toBeGreaterThan(30)
    expect(changes).toBeLessThan(200)
  })

  it('holds expressions, returns to the own mouth, and freezes at dt 0', () => {
    const m = createMouthState('emp_2')
    expect(stepMouth(m, 0.1, 'grin')).toBe(MOUTH_CELLS.grin)
    expect(stepMouth(m, 0.1, 'frown')).toBe(MOUTH_CELLS.frown)
    expect(DEFAULT_FACE_ATLAS.cells[MOUTH_CELLS.frown]).toBeDefined()
    expect(stepMouth(m, 0.1, null)).toBeNull()
    const t = createMouthState('emp_3')
    const first = stepMouth(t, 0.01, 'talk')
    for (let i = 0; i < 20; i += 1) expect(stepMouth(t, 0, 'talk')).toBe(first)
  })
})

describe('brows (P12-T12)', () => {
  it('a brow lift shifts only the brow UVs, by whole atlas pixels, and sticks', () => {
    const { uvAttr, colorAttr } = makeUvAndColorAttributes()
    const regions = createFaceRegions(uvAttr, colorAttr, { startVertex: 2, vertexCount: 12, brows: 'brows_02' })
    applyFaceCells(uvAttr, regions, { brows: 'brows_02', eyeState: 'open' })
    const browV = uvAttr.getY(6)
    const eyeV = uvAttr.getY(2)
    applyFaceCells(uvAttr, regions, { browLift: 8 })
    expect(uvAttr.getY(6)).toBeCloseTo(browV + 8 / faceAtlasJson.size, 6)
    expect(uvAttr.getY(2)).toBeCloseTo(eyeV, 6)
    // A later blink keeps the lift; changing brows style keeps it too.
    applyFaceCells(uvAttr, regions, { eyeState: 'closed' })
    expect(uvAttr.getY(6)).toBeCloseTo(browV + 8 / faceAtlasJson.size, 6)
    applyFaceCells(uvAttr, regions, { browLift: 0 })
    expect(uvAttr.getY(6)).toBeCloseTo(browV, 6)
  })

  it('talkers lift their brows now and then; grin raises, frown lowers, idle rests', () => {
    const st = createBrowState('emp_a')
    let raised = 0
    let max = 0
    let changes = 0
    let last = 0
    for (let i = 0; i < 600; i += 1) {
      const lift = stepBrows(st, 1 / 60, 'talk')
      if (lift > 3) raised += 1
      if (lift !== last) changes += 1
      last = lift
      max = Math.max(max, lift)
    }
    expect(max).toBeLessThanOrEqual(BROW_MAX_LIFT_PX)
    expect(max).toBeGreaterThanOrEqual(6)
    expect(raised / 600).toBeGreaterThan(0.05)
    expect(raised / 600).toBeLessThan(0.6)
    expect(changes).toBeGreaterThan(6)

    const g = createBrowState('emp_b')
    let lift = 0
    for (let i = 0; i < 60; i += 1) lift = stepBrows(g, 1 / 60, 'grin')
    expect(lift).toBeGreaterThanOrEqual(8)
    for (let i = 0; i < 60; i += 1) lift = stepBrows(g, 1 / 60, 'frown')
    expect(lift).toBeLessThan(0)
    expect(lift).toBeGreaterThanOrEqual(BROW_MIN_LIFT_PX)
    for (let i = 0; i < 60; i += 1) lift = stepBrows(g, 1 / 60, null)
    expect(lift).toBe(0)
  })

  it('is frozen at dt 0 and the same for the same person', () => {
    const a = createBrowState('emp_c')
    const b = createBrowState('emp_c')
    const seqA: number[] = []
    const seqB: number[] = []
    for (let i = 0; i < 200; i += 1) {
      seqA.push(stepBrows(a, 1 / 30, 'talk'))
      seqB.push(stepBrows(b, 1 / 30, 'talk'))
    }
    expect(seqA).toEqual(seqB)
    const frozen = { ...a }
    stepBrows(a, 0, 'talk')
    expect(a).toEqual(frozen)
  })
})
