import fs from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearHeldPropCache,
  HELD_PROP_MODELS,
  heldPropOrientation,
  loadHeldProp,
  registerHeldPropModel,
  resolveHeldProp,
  resolveOffHandProp,
  syncHeldProp,
} from '../props'

function buildRigWithHandR(): {
  root: THREE.Group
  skeleton: THREE.Skeleton
  rightArm: THREE.Bone
  rightForeArm: THREE.Bone
  rightHand: THREE.Bone
  attachHandR: THREE.Bone
} {
  const root = new THREE.Group()
  const hips = new THREE.Bone()
  hips.name = 'Hips'
  hips.position.set(0, 0.94, 0)

  const spine = new THREE.Bone()
  spine.name = 'Spine'
  spine.position.set(0, 0.09, 0)

  const rightArm = new THREE.Bone()
  rightArm.name = 'RightArm'
  rightArm.position.set(-0.155, 0.335, 0)

  const rightForeArm = new THREE.Bone()
  rightForeArm.name = 'RightForeArm'
  rightForeArm.position.set(-0.19, -0.19, 0)

  const rightHand = new THREE.Bone()
  rightHand.name = 'RightHand'
  rightHand.position.set(-0.175, -0.175, 0)

  const attachHandR = new THREE.Bone()
  attachHandR.name = 'Attach_HandR'
  attachHandR.position.set(-0.05, -0.05, 0.03)

  hips.add(spine)
  spine.add(rightArm)
  rightArm.add(rightForeArm)
  rightForeArm.add(rightHand)
  rightHand.add(attachHandR)
  root.add(hips)

  const skeleton = new THREE.Skeleton([hips, spine, rightArm, rightForeArm, rightHand, attachHandR])
  root.updateMatrixWorld(true)
  skeleton.calculateInverses()

  return { root, skeleton, rightArm, rightForeArm, rightHand, attachHandR }
}

describe('props', () => {
  beforeEach(() => {
    clearHeldPropCache()
  })

  afterEach(() => {
    clearHeldPropCache()
    vi.restoreAllMocks()
  })

  it('maps all held prop kinds to existing GLB files', () => {
    const assetsRoot = path.resolve(process.cwd(), 'public/assets')
    for (const [kind, relPath] of Object.entries(HELD_PROP_MODELS)) {
      expect(
        fs.existsSync(path.join(assetsRoot, relPath)),
        `Missing held prop GLB for "${kind}": ${relPath}`,
      ).toBe(true)
    }
  })

  it('hides laptop, document, and phone when seated at desk-surface clips', () => {
    for (const kind of ['laptop', 'document', 'phone']) {
      expect(resolveHeldProp('walk', kind, false)).toBe(kind)
      expect(resolveHeldProp('sit_idle', kind, true)).toBe(kind)
      for (const clip of ['sit_type', 'sleep_desk', 'sit_work', 'nap_desk']) {
        expect(resolveHeldProp(clip, kind, true)).toBeNull()
      }
      // Reading and calling show what they are about.
      expect(resolveHeldProp('sit_read', kind, true)).toBe('document')
      expect(resolveHeldProp('sit_phone', kind, true)).toBe('phone')
      // When not seated, desk-named clips do not hide the carried prop.
      expect(resolveHeldProp('sit_read', kind, false)).toBe(kind)
    }

    // Box/camera are not desk-hidden, unless sleeping.
    expect(resolveHeldProp('sit_type', 'box', true)).toBe('box')
    expect(resolveHeldProp('sleep_bed', 'box', false)).toBeNull()

    // Leisure props resolve from pose/clip.
    expect(resolveHeldProp('play_pingpong', null, false)).toBe('paddle')
    expect(resolveHeldProp('karaoke', null, false)).toBe('mic')
    expect(resolveHeldProp('coffee', null, false)).toBe('cup')
    expect(resolveHeldProp('tea', null, false)).toBe('cup')
    expect(resolveHeldProp('tea', null, true)).toBeNull()
    expect(resolveHeldProp('sit_phone', null, true)).toBe('phone')
    expect(resolveHeldProp('sit_read', null, true)).toBe('document')
  })

  it('attaches prop to propRoot and follows Attach_HandR world transform after skeleton pose update', () => {
    const fakeProp = new THREE.Group()
    fakeProp.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.02)))
    registerHeldPropModel('document', fakeProp)

    const rig = buildRigWithHandR()
    rig.root.position.set(4, 2, -3)
    rig.root.rotation.y = Math.PI / 4
    rig.root.scale.setScalar(1.06)

    const propRoot = new THREE.Group()
    rig.root.add(propRoot)

    // Pose the right arm & hand, then update skeleton & world matrices.
    rig.rightArm.rotation.set(0.8, 0.2, -0.3)
    rig.rightForeArm.rotation.set(-1.1, 0, 0.1)
    rig.rightHand.rotation.set(0.15, -0.4, 0.2)
    rig.root.updateMatrixWorld(true)
    rig.skeleton.update()

    const visible = syncHeldProp(propRoot, 'document', rig.attachHandR)
    expect(visible).toBe(true)
    expect(propRoot.visible).toBe(true)
    expect(propRoot.children.length).toBe(1)

    const handWorldPos = new THREE.Vector3()
    const handWorldQuat = new THREE.Quaternion()
    rig.attachHandR.getWorldPosition(handWorldPos)
    rig.attachHandR.getWorldQuaternion(handWorldQuat)

    const propWorldPos = new THREE.Vector3()
    const propWorldQuat = new THREE.Quaternion()
    propRoot.getWorldPosition(propWorldPos)
    propRoot.getWorldQuaternion(propWorldQuat)

    expect(propWorldPos.distanceTo(handWorldPos)).toBeLessThan(1e-5)
    expect(Math.abs(propWorldQuat.dot(handWorldQuat))).toBeCloseTo(1, 5)

    // Move the arm again on a subsequent frame and verify prop tracks the new bone world transform.
    rig.rightArm.rotation.set(-0.3, 0.5, 0.4)
    rig.root.updateMatrixWorld(true)
    rig.skeleton.update()
    syncHeldProp(propRoot, 'document', rig.attachHandR)

    rig.attachHandR.getWorldPosition(handWorldPos)
    propRoot.getWorldPosition(propWorldPos)
    expect(propWorldPos.distanceTo(handWorldPos)).toBeLessThan(1e-5)

    // Hiding when resolved prop is null.
    const hidden = syncHeldProp(propRoot, null, rig.attachHandR)
    expect(hidden).toBe(false)
    expect(propRoot.visible).toBe(false)
  })

  it('caches loaded held prop GLTFs so repeated requests hit loader once', async () => {
    const loadAsync = vi.fn(async (url: string) => {
      const scene = new THREE.Group()
      scene.name = url
      return {
        scene,
        scenes: [scene],
        animations: [],
        cameras: [],
        asset: { version: '2.0' },
        parser: {} as GLTF['parser'],
        userData: {},
      }
    })

    const [a, b] = await Promise.all([
      loadHeldProp('cup', { loader: { loadAsync }, baseUrl: '/' }),
      loadHeldProp('cup', { loader: { loadAsync }, baseUrl: '/' }),
    ])
    expect(a).toBe(b)
    expect(loadAsync).toHaveBeenCalledTimes(1)
    expect(loadAsync).toHaveBeenCalledWith('/assets/models/props/held_cup_01.glb')
  })
})

describe('lunch bowl (2026-12-03)', () => {
  it('the bowl rides on the left hand only while eating seated; the right hand is free', () => {
    expect(resolveOffHandProp('sit_eat', true)).toBe('bowl')
    expect(resolveOffHandProp('eat', false)).toBeNull()
    expect(resolveOffHandProp('sit_type', true)).toBeNull()
    expect(resolveHeldProp('sit_eat', 'document', true)).toBeNull()
  })
})

describe('held props are oriented by the body, not the hand bone (2026-12-03)', () => {
  it('keeps a cup upright and tilts a phone screen toward the eyes, however the hand is turned', () => {
    const rig = buildRigWithHandR()
    rig.rightHand.rotation.set(1.3, -0.7, 0.9)
    rig.root.updateMatrixWorld(true)
    const propRoot = new THREE.Group()
    rig.root.add(propRoot)
    registerHeldPropModel('cup', new THREE.Group())
    syncHeldProp(propRoot, 'cup', rig.attachHandR, undefined, heldPropOrientation('cup', 'drink'))
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(propRoot.quaternion)
    expect(up.y).toBeCloseTo(1, 5)
    // Position still follows the grip.
    const grip = new THREE.Vector3().setFromMatrixPosition(rig.attachHandR.matrixWorld)
    expect(propRoot.getWorldPosition(new THREE.Vector3()).distanceTo(grip)).toBeLessThan(1e-6)

    registerHeldPropModel('phone', new THREE.Group())
    syncHeldProp(propRoot, 'phone', rig.attachHandR, undefined, heldPropOrientation('phone', 'sit_phone'))
    const screen = new THREE.Vector3(0, 0, -1).applyQuaternion(propRoot.quaternion)
    expect(screen.y).toBeGreaterThan(0.6) // faces up toward the face
    expect(screen.z).toBeLessThan(0) // and back toward the person
  })

  it('a paper goes between the hands as they come together, without a jump', () => {
    const body = new THREE.Group()
    const right = new THREE.Object3D()
    const left = new THREE.Object3D()
    const propRoot = new THREE.Group()
    body.add(right, left, propRoot)
    // Somebody walking the other way at the far end of the floor.
    body.position.set(7, 3, -2)
    body.rotation.y = 2
    registerHeldPropModel('document', new THREE.Group())
    const at = (apart: number) => {
      right.position.set(-apart / 2, 1.17, 0.38)
      left.position.set(apart / 2, 1.17, 0.38)
      syncHeldProp(propRoot, 'document', right, undefined, heldPropOrientation('document', 'carry_walk'), left)
      return { p: propRoot.position.clone(), q: propRoot.quaternion.clone() }
    }
    // Apart: in the right hand alone.
    expect(at(0.32).p.distanceTo(right.position)).toBeLessThan(1e-6)
    // Together: level between the hands, its page up and back to the eyes.
    const held = at(0.18)
    const middle = new THREE.Vector3(-0.063, 0.118, -0.029).applyQuaternion(held.q).add(held.p)
    expect(middle.x).toBeCloseTo(0, 2)
    expect(middle.distanceTo(new THREE.Vector3(0, 1.17, 0.38))).toBeLessThan(0.08)
    const page = new THREE.Vector3(0, 0, -1).applyQuaternion(held.q)
    expect(page.y).toBeGreaterThan(0.6)
    expect(page.z).toBeLessThan(0)
    for (let d = 0.34, last = at(0.35); d > 0.1; d -= 0.002) {
      const next = at(d)
      expect(next.p.distanceTo(last.p)).toBeLessThan(0.02)
      last = next
    }
  })

  it('carried papers hang at the side; unknown kinds keep the hand rotation', () => {
    expect(heldPropOrientation('document', 'carry_walk')).toMatchObject({ pitch: 0, yaw: 90 })
    expect(heldPropOrientation('document', 'sit_read')).toEqual({ pitch: 50, yaw: 0 })
    expect(heldPropOrientation(null, 'walk')).toBeNull()
    expect(heldPropOrientation('banana', 'walk')).toBeNull()
  })
})
