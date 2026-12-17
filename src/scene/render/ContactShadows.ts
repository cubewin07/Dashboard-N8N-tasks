import * as THREE from 'three'
import { SCENE_PALETTE } from './palette'
import type { PersonVisualInput } from './PersonVisual'

/**
 * Soft contact shadows under people (P12), one instanced draw call for everyone.
 *
 * The sun's shadow map is cached and only re-rendered when the building changes
 * (`shadowCache.ts`), so a walking person cannot cast into it: their shadow stayed
 * where they stood when it was last drawn. People are therefore not shadow casters;
 * this blob grounds them instead, follows them every frame, stretches a little along
 * the direction of travel and fades with the person.
 */
export const CONTACT_SHADOW = {
  /** Radius (m) of the blob under a standing person. */
  radius: 0.46,
  /** Seated: the chair already shades the floor, so the blob is fainter and wider. */
  seatedAlpha: 0.65,
  seatedScale: 1.15,
  /** Longest stretch along the direction of travel at walking speed. */
  stretch: 0.28,
  /** Height above the feet (m), clear of the floor surface. */
  lift: 0.014,
  /** Peak darkness at the centre (0..1). */
  strength: 0.5,
} as const

const VERTEX = /* glsl */ `
attribute float aAlpha;
varying vec2 vUv;
varying float vAlpha;
void main() {
  vUv = uv;
  vAlpha = aAlpha;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
varying vec2 vUv;
varying float vAlpha;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  // Dense under the feet, a long soft tail: most of the centre is hidden by the body.
  float a = 1.0 - smoothstep(0.1, 1.0, d);
  a = pow(a, 1.4);
  if (a * vAlpha < 0.003) discard;
  gl_FragColor = vec4(uColor, a * uStrength * vAlpha);
}
`

const FLAT = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0))
const tmpQuat = new THREE.Quaternion()
const tmpYaw = new THREE.Quaternion()
const tmpPos = new THREE.Vector3()
const tmpScale = new THREE.Vector3()
const tmpMatrix = new THREE.Matrix4()
const UP = new THREE.Vector3(0, 1, 0)

/** Instance transform and alpha for one person (pure, for tests). */
export function contactShadowFor(
  p: Pick<PersonVisualInput, 'x' | 'y' | 'z' | 'yaw' | 'seated' | 'opacity' | 'moveSpeed' | 'speed01'>,
): { alpha: number; scaleX: number; scaleZ: number } {
  const speed = p.moveSpeed ?? p.speed01 * 1.3
  const walk = Math.min(1, Math.max(0, speed / 1.3))
  const base = p.seated ? CONTACT_SHADOW.radius * CONTACT_SHADOW.seatedScale : CONTACT_SHADOW.radius
  return {
    alpha: Math.max(0, Math.min(1, p.opacity)) * (p.seated ? CONTACT_SHADOW.seatedAlpha : 1),
    scaleX: base * 2,
    scaleZ: base * 2 * (1 + CONTACT_SHADOW.stretch * walk),
  }
}

export class ContactShadows {
  readonly object: THREE.InstancedMesh
  private readonly alpha: THREE.InstancedBufferAttribute
  private readonly capacity: number

  constructor(capacity = 256) {
    this.capacity = capacity
    const geometry = new THREE.PlaneGeometry(1, 1)
    this.alpha = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1)
    this.alpha.setUsage(THREE.DynamicDrawUsage)
    geometry.setAttribute('aAlpha', this.alpha)
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uColor: { value: SCENE_PALETTE.people.contactShadow.clone() },
        uStrength: { value: CONTACT_SHADOW.strength },
      },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
    this.object = new THREE.InstancedMesh(geometry, material, capacity)
    this.object.name = 'people-contact-shadows'
    this.object.count = 0
    this.object.frustumCulled = false
    this.object.castShadow = false
    this.object.receiveShadow = false
    this.object.renderOrder = -1
    this.object.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.object.raycast = () => {}
  }

  sync(inputs: readonly PersonVisualInput[], count: number): number {
    const n = Math.min(count, this.capacity)
    const alphas = this.alpha.array as Float32Array
    let used = 0
    for (let i = 0; i < n; i += 1) {
      const p = inputs[i]!
      if (p.opacity < 0.02) continue
      const s = contactShadowFor(p)
      if (s.alpha <= 0) continue
      tmpYaw.setFromAxisAngle(UP, p.yaw)
      tmpQuat.copy(tmpYaw).multiply(FLAT)
      tmpPos.set(p.x, p.y + CONTACT_SHADOW.lift, p.z)
      // Plane is XY before laying flat: X is across the body, Y becomes forward.
      tmpScale.set(s.scaleX, s.scaleZ, 1)
      tmpMatrix.compose(tmpPos, tmpQuat, tmpScale)
      this.object.setMatrixAt(used, tmpMatrix)
      alphas[used] = s.alpha
      used += 1
    }
    this.object.count = used
    if (used > 0) {
      this.object.instanceMatrix.needsUpdate = true
      this.alpha.needsUpdate = true
    }
    return used
  }

  dispose(): void {
    this.object.geometry.dispose()
    ;(this.object.material as THREE.Material).dispose()
    this.object.dispose()
  }
}
