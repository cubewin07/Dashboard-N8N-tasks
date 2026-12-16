import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { skyColors } from './sky'

const VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const FRAGMENT = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
varying vec3 vDir;
void main() {
  float h = vDir.y;
  // Above: haze at the horizon fading into the zenith colour; below: a soft band.
  vec3 up = mix(uHorizon, uZenith, smoothstep(0.0, 0.62, h));
  // Below the horizon stays haze until well under the ground's far edge.
  vec3 down = mix(uHorizon, uGround, smoothstep(-0.3, -0.75, h));
  gl_FragColor = vec4(h >= 0.0 ? up : down, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

/** Inside the camera's far plane (320 m) wherever the camera is: the dome follows it. */
const RADIUS = 220

/**
 * P12: a gradient sky instead of a flat clear colour. Drawn first, writes no depth,
 * follows the camera, and takes its colours from `skyColors` (day/night aware).
 */
export function SkyDome() {
  const mesh = useMemo(() => {
    const geometry = new THREE.SphereGeometry(RADIUS, 32, 16)
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uZenith: { value: skyColors.zenith },
        uHorizon: { value: skyColors.horizon },
        uGround: { value: skyColors.ground },
      },
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
    })
    const dome = new THREE.Mesh(geometry, material)
    dome.name = 'sky-dome'
    dome.renderOrder = -1000
    dome.frustumCulled = false
    dome.matrixAutoUpdate = false
    dome.raycast = () => {}
    dome.onBeforeRender = (_renderer, _scene, camera) => {
      dome.position.copy(camera.position)
      dome.updateMatrix()
      dome.updateMatrixWorld()
    }
    return dome
  }, [])

  useEffect(
    () => () => {
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
    },
    [mesh],
  )

  return <primitive object={mesh} />
}
