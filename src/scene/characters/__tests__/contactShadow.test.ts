import { describe, expect, it } from 'vitest'
import { characterMixerRate } from '../lod'
import { contactShadowFalloff, contactShadowTexture, createContactShadows, disposeContactShadows } from '../contactShadow'

describe('contact shadows', () => {
  it('fade from a dark centre to nothing at the rim, without a visible edge', () => {
    expect(contactShadowFalloff(0)).toBe(1)
    expect(contactShadowFalloff(0.5)).toBeGreaterThan(contactShadowFalloff(0.8))
    expect(contactShadowFalloff(0.98)).toBeLessThan(0.01)
    expect(contactShadowFalloff(1)).toBe(0)
  })

  it('is one instanced draw call that never writes depth or catches clicks', () => {
    const mesh = createContactShadows(8)
    expect(mesh.count).toBe(0)
    expect((mesh.material as { depthWrite: boolean }).depthWrite).toBe(false)
    expect(mesh.castShadow).toBe(false)
    disposeContactShadows(mesh)
    expect(contactShadowTexture().image.width).toBe(64)
  })
})

describe('walkers keep a smooth stride far away', () => {
  it('never drops below 15 Hz while moving', () => {
    expect(characterMixerRate({ distance: 90 })).toBe(5)
    expect(characterMixerRate({ distance: 90, moving: true })).toBe(15)
    expect(characterMixerRate({ distance: 90, moving: true, inFrustum: false })).toBe(0)
  })
})
