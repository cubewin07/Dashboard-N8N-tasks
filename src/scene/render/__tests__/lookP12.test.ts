import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import type { EmployeeId } from '@/domain/primitives'
import { CONTACT_SHADOW, ContactShadows, contactShadowFor } from '../ContactShadows'
import { applyDayLight, NIGHT_GLOW } from '../DayNight'
import type { PersonVisualInput } from '../PersonVisual'
import { updateSkyColors } from '../sky'

function person(over: Partial<PersonVisualInput> = {}): PersonVisualInput {
  return {
    id: 'emp_a' as EmployeeId,
    x: 1,
    y: 4,
    z: -2,
    yaw: 0,
    pose: 'stand',
    seated: false,
    speed01: 0,
    carrying: null,
    tintSwatch: 'cs',
    status: null,
    platformKey: null,
    emote: null,
    saturation: 1,
    floorIndex: 1,
    hovered: false,
    selected: false,
    followed: false,
    opacity: 1,
    lod: 0,
    ...over,
  }
}

function freshSky() {
  return { zenith: new THREE.Color(), horizon: new THREE.Color(), ground: new THREE.Color() }
}

describe('updateSkyColors', () => {
  const bg = new THREE.Color('#e2e8f0')

  it('lifts the horizon and blues the zenith by day', () => {
    const out = freshSky()
    updateSkyColors(bg, 1, out)
    const lum = (c: THREE.Color) => c.r + c.g + c.b
    expect(lum(out.horizon)).toBeGreaterThan(lum(bg))
    // Bluer overhead: blue leads red more than in the background.
    expect(out.zenith.b - out.zenith.r).toBeGreaterThan(bg.b - bg.r)
  })

  it('adds no blue glow at night (the sky darkens with the background)', () => {
    const night = new THREE.Color('#1e1b4b')
    const out = freshSky()
    updateSkyColors(night, 0, out)
    expect(out.zenith.equals(night)).toBe(true)
    const day = freshSky()
    updateSkyColors(night, 1, day)
    expect(out.horizon.r).toBeLessThan(day.horizon.r)
  })

  it('clamps daylight', () => {
    const a = freshSky()
    const b = freshSky()
    updateSkyColors(bg, 5, a)
    updateSkyColors(bg, 1, b)
    expect(a.zenith.equals(b.zenith)).toBe(true)
  })
})

describe('contactShadowFor', () => {
  it('is fainter and wider when seated', () => {
    const standing = contactShadowFor(person())
    const seated = contactShadowFor(person({ seated: true }))
    expect(seated.alpha).toBeLessThan(standing.alpha)
    expect(seated.scaleX).toBeGreaterThan(standing.scaleX)
  })

  it('stretches along the direction of travel at walking speed', () => {
    const still = contactShadowFor(person())
    const walking = contactShadowFor(person({ moveSpeed: 1.3 }))
    expect(still.scaleZ).toBeCloseTo(still.scaleX)
    expect(walking.scaleZ).toBeCloseTo(walking.scaleX * (1 + CONTACT_SHADOW.stretch))
    // Faster than walking does not stretch further.
    expect(contactShadowFor(person({ moveSpeed: 6 })).scaleZ).toBeCloseTo(walking.scaleZ)
  })

  it('fades with the person', () => {
    expect(contactShadowFor(person({ opacity: 0.5 })).alpha).toBeCloseTo(0.5)
    expect(contactShadowFor(person({ opacity: 0 })).alpha).toBe(0)
  })
})

describe('ContactShadows', () => {
  it('draws one instance per visible person and skips hidden ones', () => {
    const shadows = new ContactShadows(8)
    const used = shadows.sync([person(), person({ opacity: 0 }), person({ x: 3 })], 3)
    expect(used).toBe(2)
    expect(shadows.object.count).toBe(2)
    const m = new THREE.Matrix4()
    shadows.object.getMatrixAt(1, m)
    const pos = new THREE.Vector3().setFromMatrixPosition(m)
    expect(pos.x).toBeCloseTo(3)
    expect(pos.y).toBeCloseTo(4 + CONTACT_SHADOW.lift)
    expect(shadows.object.castShadow).toBe(false)
    shadows.dispose()
  })

  it('never draws more than its capacity', () => {
    const shadows = new ContactShadows(2)
    expect(shadows.sync([person(), person(), person()], 3)).toBe(2)
    shadows.dispose()
  })
})

describe('applyDayLight night glow', () => {
  it('brightens lamps and screens at night and lights windows faintly', () => {
    const emissive = new THREE.MeshStandardMaterial()
    const glass = new THREE.MeshStandardMaterial()
    const base = { background: null, hemi: null, sun: null, glow: { emissive, glass } }
    applyDayLight({ daylight: 1, warmth: 0 }, base)
    expect(emissive.emissiveIntensity).toBeCloseTo(NIGHT_GLOW.emissiveDay)
    expect(glass.emissiveIntensity).toBe(0)
    applyDayLight({ daylight: 0, warmth: 0 }, base)
    expect(emissive.emissiveIntensity).toBeCloseTo(NIGHT_GLOW.emissiveNight)
    expect(glass.emissiveIntensity).toBeCloseTo(NIGHT_GLOW.glassNight)
  })

  it('updates the sky colours from the tinted background', () => {
    const background = new THREE.Color()
    const sky = freshSky()
    applyDayLight({ daylight: 0, warmth: 0 }, { background, hemi: null, sun: null, sky })
    const night = sky.horizon.clone()
    applyDayLight({ daylight: 1, warmth: 0 }, { background, hemi: null, sun: null, sky })
    expect(night.r).toBeLessThan(sky.horizon.r)
  })
})
