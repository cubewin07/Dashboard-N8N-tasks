import fs from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import palette3d from '@/content/palette3d.json'
import { paletteCell } from '@/scene/render/assets/paletteCells'
import {
  CHAR_SURFACE,
  applyHairHighlight,
  assembleCharacter,
  softenHairHighlights,
  skinCellSet,
  surfaceForSlot,
  tagSurface,
  bakeMorphGeometry,
  bakeTintColors,
  filterHiddenBodyTriangles,
  getSharedCharacterMaterial,
  mergeRigidPart,
  remapCellUvsInPlace,
  type CharacterAppearanceInput,
  type WardrobePartMeta,
} from '../assemble'
import bodyMeta from '../__fixtures__/body_fixture.meta.json'
import glassesMeta from '../__fixtures__/glasses_fixture.meta.json'
import hairMeta from '../__fixtures__/hair_fixture.meta.json'
import topMeta from '../__fixtures__/top_fixture.meta.json'

const FIXTURES_DIR = path.resolve(import.meta.dirname, '../__fixtures__')

async function loadGlbFixture(filename: string) {
  const buf = fs.readFileSync(path.join(FIXTURES_DIR, filename))
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  const loader = new GLTFLoader()
  return loader.parseAsync(ab, '')
}

function triCount(geom: THREE.BufferGeometry): number {
  return geom.index
    ? geom.index.count / 3
    : geom.getAttribute('position').count / 3
}

function makeAppearance(
  overrides: Partial<CharacterAppearanceInput> = {},
): CharacterAppearanceInput {
  return {
    base: 'female',
    body: { height: 0.5, build: 0.5, muscle: 0, chest: 0, hips: 0, shoulders: 0 },
    skin: 'skin_03',
    face: {
      eyes: 'eyes_02',
      brows: 'brows_01',
      mouth: 'mouth_01',
      eyeColor: 'eye_blue',
      blush: true,
    },
    hair: {
      item: 'hair_fixture',
      color: 'hair_auburn',
    },
    colors: {
      top_fixture: { primary: 'c_red', secondary: 'c_navy' },
      glasses_fixture: { primary: 'c_jade' },
    },
    ...overrides,
  }
}

describe('assemble (P07b-T05, T06, T07)', () => {
  it('T05: bakes morphs, drops morphAttributes, culls hidden tris, merges to 1 SkinnedMesh with valid skinIndices', async () => {
    const [bodyGltf, topGltf, glassesGltf, hairGltf] = await Promise.all([
      loadGlbFixture('body_fixture.glb'),
      loadGlbFixture('top_fixture.glb'),
      loadGlbFixture('glasses_fixture.glb'),
      loadGlbFixture('hair_fixture.glb'),
    ])

    // Direct bakeMorphGeometry test: Heavy = 0.5 moves chest vertices by +0.025 on X and tilts normal
    const bodyMesh = bodyGltf.scene.getObjectByName('body_fixture_mesh_1') as THREE.SkinnedMesh
    const origChestX = bodyMesh.geometry.getAttribute('position').getX(8)
    const baked = bakeMorphGeometry(
      bodyMesh.geometry,
      { Heavy: 0.5, Chest: 0.5 },
      bodyMesh.morphTargetDictionary,
    )
    expect(Object.keys(baked.morphAttributes)).toHaveLength(0)
    expect(baked.getAttribute('position').getX(8)).toBeCloseTo(origChestX + 0.025, 5)
    const bakedNorm = baked.getAttribute('normal')
    const nLen = Math.hypot(bakedNorm.getX(8), bakedNorm.getY(8), bakedNorm.getZ(8))
    expect(nLen).toBeCloseTo(1.0, 5)
    baked.dispose()

    // Direct filterHiddenBodyTriangles test: region 2 ('chest') hides 2 of 6 body triangles
    const culled = filterHiddenBodyTriangles(bodyMesh.geometry, [2])
    expect(triCount(culled)).toBe(4)
    culled.dispose()

    // Full assembleCharacter
    const assembled = assembleCharacter({
      appearance: makeAppearance({
        body: { height: 1.0, build: 1.0, muscle: 0, chest: 0.5, hips: 0, shoulders: 0 },
      }),
      body: { scene: bodyGltf.scene },
      bodyRegions: bodyMeta.regions,
      parts: [
        {
          id: 'top_fixture',
          slot: 'top',
          asset: topGltf.scene,
          meta: topMeta as WardrobePartMeta,
        },
        {
          id: 'glasses_fixture',
          slot: 'glasses',
          asset: glassesGltf.scene,
          meta: glassesMeta as WardrobePartMeta,
        },
        {
          id: 'hair_fixture',
          slot: 'hair',
          asset: hairGltf.scene,
          meta: hairMeta as WardrobePartMeta,
        },
      ],
    })

    // body 6 − 2 hidden + top 4 + glasses 2 + face 6, plus hair 4 × 4 (P12-T13: rigid hair
    // gets one level of curved subdivision) = 4 + 4 + 2 + 6 + 16 = 32.
    expect(triCount(assembled.mesh.geometry)).toBe(32)

    // P12-T16: the close-up copy splits body, top and glasses in four, and hair once more
    // (P12-T19); the face stays.
    const coarse = assembled.mesh.geometry
    const uvBefore = coarse.getAttribute('uv')
    const lastFaceVertex = uvBefore.count - 1
    uvBefore.setXY(lastFaceVertex, 0.123, 0.456)
    ;(coarse.getAttribute('aFade').array as Float32Array).fill(0.4)
    assembled.setRounded(true)
    expect(triCount(assembled.mesh.geometry)).toBe((4 + 4 + 2 + 16) * 4 + 6)
    // The face as it is now and the fade carry over, both ways.
    const uvNow = assembled.mesh.geometry.getAttribute('uv')
    expect(uvNow.getX(lastFaceVertex)).toBeCloseTo(0.123, 6)
    const fade = assembled.mesh.geometry.getAttribute('aFade')
    expect(fade.getX(fade.count - 1)).toBeCloseTo(0.4, 6)
    uvNow.setXY(lastFaceVertex, 0.3, 0.6)
    assembled.setRounded(false)
    expect(assembled.mesh.geometry).toBe(coarse)
    expect(coarse.getAttribute('uv').getX(lastFaceVertex)).toBeCloseTo(0.3, 6)
    // P12-T19: under a hat the hair stays as it was cut, or it would grow through.
    const withHat = assembleCharacter({
      appearance: makeAppearance(),
      body: { scene: bodyGltf.scene },
      bodyRegions: bodyMeta.regions,
      parts: [
        { id: 'hair_fixture', slot: 'hair', asset: hairGltf.scene, meta: hairMeta as WardrobePartMeta },
        {
          id: 'hat_fixture',
          slot: 'hat',
          asset: glassesGltf.scene,
          meta: { ...(glassesMeta as WardrobePartMeta), hairClip: 'crown' },
        },
      ],
    })
    const hatted = triCount(withHat.mesh.geometry)
    withHat.setRounded(true)
    expect(triCount(withHat.mesh.geometry)).toBe((hatted - 4 - 6) * 4 + 4 + 6)
    expect(assembled.mesh).toBeInstanceOf(THREE.SkinnedMesh)
    expect(assembled.mesh.geometry.groups).toHaveLength(0)
    expect(Object.keys(assembled.mesh.geometry.morphAttributes)).toHaveLength(0)
    expect(assembled.extraMeshes).toHaveLength(0)
    expect(assembled.heightScale).toBeCloseTo(1.08, 5)
    expect(assembled.morphSummary.Heavy).toBeCloseTo(0.8, 5)
    expect(assembled.mesh.geometry.boundingSphere?.center.toArray()).toEqual([0, 0.9, 0])
    expect(assembled.mesh.geometry.boundingSphere?.radius).toBe(1.2)

    // Verify all skinIndex < 31 and skinWeight sums == 1
    const skinIndex = assembled.mesh.geometry.getAttribute('skinIndex')
    const skinWeight = assembled.mesh.geometry.getAttribute('skinWeight')
    for (let i = 0; i < skinIndex.count; i += 1) {
      for (const idx of [
        skinIndex.getX(i),
        skinIndex.getY(i),
        skinIndex.getZ(i),
        skinIndex.getW(i),
      ]) {
        expect(idx).toBeGreaterThanOrEqual(0)
        expect(idx).toBeLessThan(31)
      }
      const wSum =
        skinWeight.getX(i) +
        skinWeight.getY(i) +
        skinWeight.getZ(i) +
        skinWeight.getW(i)
      expect(wSum).toBeCloseTo(1.0, 4)
    }

    // The renderer hangs a bone texture on the skeleton; it goes with the body.
    assembled.skeleton.computeBoneTexture()
    assembled.dispose()
    expect(assembled.skeleton.boneTexture).toBeNull()
  })

  it('T05: fullbody hides top and bottom parts', async () => {
    const [bodyGltf, topGltf] = await Promise.all([
      loadGlbFixture('body_fixture.glb'),
      loadGlbFixture('top_fixture.glb'),
    ])

    const assembled = assembleCharacter({
      appearance: makeAppearance(),
      body: { scene: bodyGltf.scene },
      parts: [
        { id: 'top_fixture', slot: 'top', asset: topGltf.scene, meta: topMeta as { kind: 'skinned' } },
        {
          id: 'fullbody_dress_01',
          slot: 'fullbody',
          asset: topGltf.scene,
          hides: ['top', 'bottom'],
        },
      ],
    })

    // Only body (6, no hideRegions on mock fullbody) + fullbody (4) + face (6) = 16 (top was skipped)
    expect(triCount(assembled.mesh.geometry)).toBe(16)
    assembled.dispose()
  })

  it('T06: bakes tint swatch colors, remaps skin/hair UVs, and shares ONE material instance across 10 characters', async () => {
    const [bodyGltf, topGltf, glassesGltf, hairGltf] = await Promise.all([
      loadGlbFixture('body_fixture.glb'),
      loadGlbFixture('top_fixture.glb'),
      loadGlbFixture('glasses_fixture.glb'),
      loadGlbFixture('hair_fixture.glb'),
    ])

    // Direct bakeTintColors check
    const topGeom = (topGltf.scene.getObjectByName('top_fixture_geo') as THREE.Mesh).geometry.clone()
    bakeTintColors(topGeom, { primary: 'c_red', secondary: 'c_navy' })
    const colAttr = topGeom.getAttribute('color')
    const uvAttr = topGeom.getAttribute('uv')
    const expectedRed = new THREE.Color('#C8322F')
    const expectedNavy = new THREE.Color('#1F2D4D')
    // Primary vertex 0 (shade 1.0)
    expect(colAttr.getX(0)).toBeCloseTo(expectedRed.r, 5)
    expect(colAttr.getY(0)).toBeCloseTo(expectedRed.g, 5)
    expect(colAttr.getZ(0)).toBeCloseTo(expectedRed.b, 5)
    // Tinted UV moved onto `white` cell (col 11, row 1)
    expect(Math.floor(uvAttr.getX(0) * 16)).toBe(11)
    expect(Math.floor(uvAttr.getY(0) * 16)).toBe(1)
    // Secondary vertex 4 (shade 0.8)
    expect(colAttr.getX(4)).toBeCloseTo(expectedNavy.r * 0.8, 4)
    expect(colAttr.getY(4)).toBeCloseTo(expectedNavy.g * 0.8, 4)
    expect(colAttr.getZ(4)).toBeCloseTo(expectedNavy.b * 0.8, 4)
    topGeom.dispose()

    // Direct remapCellUvsInPlace check for skin & hair
    const testUv = new THREE.Float32BufferAttribute(
      [0.5 / 16, 7.5 / 16, 2.5 / 16, 7.5 / 16, 0.5 / 16, 9.5 / 16, 1.5 / 16, 9.5 / 16],
      2,
    )
    remapCellUvsInPlace(testUv, [
      ['skin_01', 'skin_06'],
      ['skin_01_blush', 'skin_06'],
      ['hair_black', 'hair_blonde'],
      ['hair_black_hi', 'hair_blonde_hi'],
    ])
    const skin06 = palette3d.swatches.find((s) => s.key === 'skin_06')!
    const blonde = palette3d.swatches.find((s) => s.key === 'hair_blonde')!
    const blondeHi = palette3d.swatches.find((s) => s.key === 'hair_blonde_hi')!
    expect(Math.floor(testUv.getX(0) * 16)).toBe(skin06.col)
    expect(Math.floor(testUv.getY(0) * 16)).toBe(skin06.row)
    expect(Math.floor(testUv.getX(1) * 16)).toBe(skin06.col)
    expect(Math.floor(testUv.getY(1) * 16)).toBe(skin06.row)
    expect(Math.floor(testUv.getX(2) * 16)).toBe(blonde.col)
    expect(Math.floor(testUv.getY(2) * 16)).toBe(blonde.row)
    expect(Math.floor(testUv.getX(3) * 16)).toBe(blondeHi.col)
    expect(Math.floor(testUv.getY(3) * 16)).toBe(blondeHi.row)

    // 10 assembled characters share === identical single material instance
    const shared = getSharedCharacterMaterial()
    const skins = ['skin_01', 'skin_02', 'skin_03', 'skin_04', 'skin_05']
    const swatches = ['c_red', 'c_navy', 'c_jade', 'c_yellow', 'c_purple']
    const chars = Array.from({ length: 10 }, (_, idx) =>
      assembleCharacter({
        appearance: makeAppearance({
          skin: skins[idx % skins.length]!,
          colors: {
            top_fixture: { primary: swatches[idx % swatches.length]!, secondary: 'c_white' },
            glasses_fixture: { primary: swatches[(idx + 2) % swatches.length]! },
          },
        }),
        body: { scene: bodyGltf.scene },
        parts: [
          { id: 'top_fixture', slot: 'top', asset: topGltf.scene, meta: topMeta as { kind: 'skinned' } },
          { id: 'glasses_fixture', slot: 'glasses', asset: glassesGltf.scene, meta: glassesMeta as { kind: 'rigid'; bone: string; merge: boolean } },
          { id: 'hair_fixture', slot: 'hair', asset: hairGltf.scene, meta: hairMeta as { kind: 'rigid'; bone: string; merge: boolean } },
        ],
      }),
    )

    for (const c of chars) {
      expect(c.mesh.material).toBe(shared)
      // Check per-object fade/sat sync via onBeforeRender
      c.mesh.userData.fade = 0.5
      c.mesh.userData.sat = 0.25
      c.mesh.onBeforeRender(
        null as unknown as THREE.WebGLRenderer,
        null as unknown as THREE.Scene,
        null as unknown as THREE.Camera,
        c.mesh.geometry,
        shared,
        null as unknown as THREE.Group,
      )
      expect(c.mesh.geometry.getAttribute('aFade').getX(0)).toBeCloseTo(0.5, 5)
      expect(c.mesh.geometry.getAttribute('aSat').getX(0)).toBeCloseTo(0.25, 5)
      c.dispose()
    }

    // Verify blush: false remaps skin_01_blush (verts 4..7) to skin_03 instead of skin_03_blush
    const noBlush = assembleCharacter({
      appearance: makeAppearance({
        skin: 'skin_03',
        face: { eyes: 'eyes_01', brows: 'brows_01', mouth: 'mouth_01', eyeColor: 'eye_brown', blush: false },
      }),
      body: { scene: bodyGltf.scene },
    })
    const skin03 = palette3d.swatches.find((s) => s.key === 'skin_03')!
    const noBlushUv = noBlush.mesh.geometry.getAttribute('uv')
    expect(Math.floor(noBlushUv.getX(4) * 16)).toBe(skin03.col)
    expect(Math.floor(noBlushUv.getY(4) * 16)).toBe(skin03.row)
    noBlush.dispose()
  })

  it('P12-T10: tags every vertex with a surface kind (skin by palette cell, hair and gloss by slot)', async () => {
    expect(surfaceForSlot('hair')).toBe(CHAR_SURFACE.hair)
    expect(surfaceForSlot('facial_hair')).toBe(CHAR_SURFACE.hair)
    expect(surfaceForSlot('shoes')).toBe(CHAR_SURFACE.gloss)
    expect(surfaceForSlot('glasses')).toBe(CHAR_SURFACE.gloss)
    expect(surfaceForSlot('top')).toBe(CHAR_SURFACE.cloth)

    const skin = palette3d.swatches.find((sw) => sw.key === 'skin_04')!
    const cells = skinCellSet('skin_04')
    expect(cells.has(skin.row * 16 + skin.col)).toBe(true)
    expect(cells.size).toBeGreaterThanOrEqual(2)

    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3))
    g.setAttribute(
      'uv',
      new THREE.Float32BufferAttribute([(skin.col + 0.5) / 16, (skin.row + 0.5) / 16, 11.5 / 16, 1.5 / 16], 2),
    )
    tagSurface(g, CHAR_SURFACE.gloss, cells)
    expect(g.getAttribute('aSurf').getX(0)).toBe(CHAR_SURFACE.skin)
    expect(g.getAttribute('aSurf').getX(1)).toBe(CHAR_SURFACE.gloss)

    const [bodyGltf, hairGltf] = await Promise.all([
      loadGlbFixture('body_fixture.glb'),
      loadGlbFixture('hair_fixture.glb'),
    ])
    const assembled = assembleCharacter({
      appearance: makeAppearance({ skin: 'skin_04' }),
      body: { scene: bodyGltf.scene },
      parts: [
        { id: 'hair_fixture', slot: 'hair', asset: hairGltf.scene, meta: hairMeta as { kind: 'rigid'; bone: string; merge: boolean } },
      ],
    })
    const surf = assembled.mesh.geometry.getAttribute('aSurf')
    expect(surf.count).toBe(assembled.mesh.geometry.getAttribute('position').count)
    const kinds = new Set<number>()
    for (let i = 0; i < surf.count; i += 1) kinds.add(surf.getX(i))
    expect(kinds.has(CHAR_SURFACE.skin)).toBe(true)
    expect(kinds.has(CHAR_SURFACE.hair)).toBe(true)
    assembled.dispose()
  })

  it('T07: rigid glasses follow Head bone rotation in world space and attach bones exist', async () => {
    const [bodyGltf, glassesGltf] = await Promise.all([
      loadGlbFixture('body_fixture.glb'),
      loadGlbFixture('glasses_fixture.glb'),
    ])

    // Verify mergeRigidPart helper assigns boneIndex & [1,0,0,0] weights
    let rawGlassesMesh: THREE.Mesh | null = null
    glassesGltf.scene.traverse((obj) => {
      if (!rawGlassesMesh && obj instanceof THREE.Mesh) rawGlassesMesh = obj
    })
    const rawGlasses = rawGlassesMesh!.geometry
    const rigidMerged = mergeRigidPart(rawGlasses, 6, { offset: [0, 0.02, 0], scale: 1 })
    expect(rigidMerged.getAttribute('skinIndex').getX(0)).toBe(6)
    expect(rigidMerged.getAttribute('skinWeight').getX(0)).toBe(1)
    expect(rigidMerged.getAttribute('position').getY(0)).toBeCloseTo(
      rawGlasses.getAttribute('position').getY(0) + 0.02,
      5,
    )
    rigidMerged.dispose()

    const assembled = assembleCharacter({
      appearance: makeAppearance(),
      body: { scene: bodyGltf.scene },
      parts: [
        {
          id: 'glasses_fixture',
          slot: 'glasses',
          asset: glassesGltf.scene,
          meta: glassesMeta as WardrobePartMeta,
        },
      ],
    })

    expect(assembled.attach.handR?.name).toBe('Attach_HandR')
    expect(assembled.attach.handL?.name).toBe('Attach_HandL')
    expect(assembled.attach.head?.name).toBe('Attach_Head')

    // Glasses vertices start right after body vertices (body has 12 verts)
    const glassesVertIndex = 12
    const restPos = new THREE.Vector3()
    restPos.fromBufferAttribute(assembled.mesh.geometry.getAttribute('position'), glassesVertIndex)
    expect(restPos.z).toBeCloseTo(0.14, 4)

    // Rotate Head bone +90 deg around Y (local +Z moves toward +X)
    const headBone = assembled.skeleton.bones.find((b) => b.name === 'Head')!
    headBone.rotation.y = Math.PI / 2
    assembled.mesh.updateMatrixWorld(true)
    assembled.skeleton.update()

    const posedPos = new THREE.Vector3().copy(restPos)
    assembled.mesh.applyBoneTransform(glassesVertIndex, posedPos)

    // After +90 deg Y rotation around Head at (0, 1.48, 0):
    // old (x = -0.06, z = 0.14) -> new (x = +0.14, z = +0.06), y unchanged at 1.57
    expect(posedPos.x).toBeCloseTo(0.14, 4)
    expect(posedPos.y).toBeCloseTo(restPos.y, 4)
    expect(posedPos.z).toBeCloseTo(0.06, 4)

    assembled.dispose()
  })

  it('T07: supports opt-out merge:false rigid accessory as extraMesh on Head bone', async () => {
    const [bodyGltf, glassesGltf] = await Promise.all([
      loadGlbFixture('body_fixture.glb'),
      loadGlbFixture('glasses_fixture.glb'),
    ])

    const assembled = assembleCharacter({
      appearance: makeAppearance(),
      body: { scene: bodyGltf.scene },
      parts: [
        {
          id: 'glasses_fixture',
          slot: 'glasses',
          asset: glassesGltf.scene,
          meta: { kind: 'rigid', bone: 'Head', merge: false },
        },
      ],
    })

    expect(assembled.extraMeshes).toHaveLength(1)
    const extra = assembled.extraMeshes[0]!
    expect(extra.material).toBe(assembled.mesh.material)

    const headBone = assembled.skeleton.bones.find((b) => b.name === 'Head')!
    headBone.rotation.y = Math.PI / 2
    assembled.mesh.updateMatrixWorld(true)

    const localVert = new THREE.Vector3().fromBufferAttribute(extra.geometry.getAttribute('position'), 0)
    const worldVert = localVert.clone().applyMatrix4(extra.matrixWorld)
    expect(worldVert.x).toBeCloseTo(0.14, 4)
    expect(worldVert.y).toBeCloseTo(1.57, 4)
    expect(worldVert.z).toBeCloseTo(0.06, 4)

    assembled.dispose()
  })

  it('P12-T13: hair highlight cells become a soft highlight weight, coloured per hair colour', () => {
    const grid = palette3d.cell || 16
    const cellUv = (key: string): [number, number] => {
      const c = paletteCell(key)!
      return [(c.col + 0.5) / grid, (c.row + 0.5) / grid]
    }
    // Two triangles sharing an edge, nearly flat: the left on the base cell, the right on the highlight cell.
    const g = new THREE.BufferGeometry()
    g.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0, 0, 0, 0, 1, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0.1, 0, 1, 0], 3),
    )
    g.computeVertexNormals()
    const base = cellUv('hair_black')
    const hi = cellUv('hair_black_hi')
    g.setAttribute('uv', new THREE.Float32BufferAttribute([...base, ...base, ...base, ...hi, ...hi, ...hi], 2))
    softenHairHighlights(g)
    const w = g.getAttribute('aHairHi')
    expect(w.getX(2)).toBe(0) // far corner of the base face
    expect(w.getX(4)).toBe(1) // far corner of the highlight face
    expect(w.getX(0)).toBeGreaterThan(0.2) // on the shared edge: in between
    expect(w.getX(0)).toBeLessThan(0.8)
    // Every face now samples the base cell.
    const uv = g.getAttribute('uv')
    expect(uv.getX(4)).toBeCloseTo(base[0], 6)
    expect(uv.getY(4)).toBeCloseTo(base[1], 6)

    g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(18).fill(0.8), 3))
    applyHairHighlight(g, 'hair_brown')
    const c = g.getAttribute('color')
    const ratio = new THREE.Color(palette3d.swatches.find((sw) => sw.key === 'hair_brown_hi')!.hex).r /
      new THREE.Color(palette3d.swatches.find((sw) => sw.key === 'hair_brown')!.hex).r
    expect(c.getX(2)).toBeCloseTo(0.8, 6)
    expect(c.getX(4)).toBeCloseTo(0.8 * ratio, 5)
  })
})
