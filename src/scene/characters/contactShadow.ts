import * as THREE from 'three'

/**
 * Soft contact shadows under people, one instanced draw call for everybody.
 *
 * The sun's shadow map is cached and redrawn only when the building or the sun
 * changes (`render/shadowCache.ts`), so people moving through it would leave
 * frozen shadows behind. They cast nothing into it; this dark, soft disc keeps
 * them grounded instead and follows them every frame.
 */

const SIZE = 64

/** Radial falloff as an alpha map (green channel): dark centre, soft edge. */
export function contactShadowTexture(): THREE.DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4)
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const dx = (x + 0.5) / SIZE - 0.5
      const dy = (y + 0.5) / SIZE - 0.5
      const r = Math.min(1, Math.hypot(dx, dy) * 2)
      const a = Math.round(255 * contactShadowFalloff(r))
      const i = (y * SIZE + x) * 4
      data[i] = a
      data[i + 1] = a
      data[i + 2] = a
      data[i + 3] = 255
    }
  }
  const texture = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat)
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

/** 1 at the centre, 0 at the rim, eased so the edge never shows. */
export function contactShadowFalloff(r: number): number {
  if (r >= 1) return 0
  const t = 1 - r * r
  return t * t
}

export function createContactShadows(capacity: number): THREE.InstancedMesh {
  const geometry = new THREE.PlaneGeometry(1, 1)
  const material = new THREE.MeshBasicMaterial({
    color: 0x1b1f2a,
    alphaMap: contactShadowTexture(),
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
  })
  const mesh = new THREE.InstancedMesh(geometry, material, capacity)
  mesh.name = 'character-contact-shadows'
  mesh.count = 0
  mesh.frustumCulled = false
  mesh.renderOrder = -1
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.raycast = () => {}
  return mesh
}

export function disposeContactShadows(mesh: THREE.InstancedMesh): void {
  mesh.geometry.dispose()
  const material = mesh.material as THREE.MeshBasicMaterial
  material.alphaMap?.dispose()
  material.dispose()
  mesh.dispose()
}
