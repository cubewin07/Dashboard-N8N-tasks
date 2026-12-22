import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { BuildingLayout } from '@/scene/layout'
import { getSharedMaterials } from './assets/materials'
import { getModelParts, type ModelPart } from './assets/modelStore'
import { useArtLayout } from './assets/useArtLayout'
import type { Placement } from './assets/placements'
import { useModelsVersion } from './assets/useModels'
import { bodyNear, chairSeats, sitterTurnOf, wasPlacedIn, type ChairSeat } from './chairModel'
import { createChair, seatChair, stepChair, tuckIn, type ChairState } from './chairMotion'
import { peopleRuntime } from './peopleRuntime'
import { isCutAway } from './place'

const tmp = new THREE.Object3D()
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0)
/** A frame after a long pause must not fling every chair at once. */
const MAX_DT = 0.1

function writeChair(mesh: THREE.InstancedMesh, i: number, seat: ChairSeat, chair: ChairState, hidden: boolean) {
  if (hidden) {
    mesh.setMatrixAt(i, HIDDEN)
    return
  }
  const { placement: p, backX, backZ, sideX, sideZ } = seat
  tmp.position.set(
    p.position[0] + backX * chair.back + sideX * chair.side,
    p.position[1],
    p.position[2] + backZ * chair.back + sideZ * chair.side,
  )
  tmp.rotation.set(0, p.rotY + chair.turn, 0)
  tmp.updateMatrix()
  mesh.setMatrixAt(i, tmp.matrix)
}

/** A chair keeps its state when the building is rebuilt around it (a new hire). */
function stateOf(states: Map<string, ChairState>, key: string): ChairState {
  let chair = states.get(key)
  if (!chair) {
    chair = createChair()
    states.set(key, chair)
  }
  return chair
}

function commit(mesh: THREE.InstancedMesh) {
  mesh.instanceMatrix.needsUpdate = true
}

interface ChairBatchProps {
  parts: readonly ModelPart[]
  seats: readonly ChairSeat[]
  states: Map<string, ChairState>
  activeFloorIndex: number | null
  reducedMotion: boolean
}

function ChairBatch({ parts, seats, states, activeFloorIndex, reducedMotion }: ChairBatchProps) {
  const meshes = useRef<Array<THREE.InstancedMesh | null>>([])
  const invalidate = useThree((s) => s.invalidate)

  useLayoutEffect(() => {
    // Its owner left the company: nobody would ever pull it in again.
    for (const seat of seats) if (!seat.ownerId) tuckIn(stateOf(states, seat.key))
    for (const mesh of meshes.current) {
      if (!mesh) continue
      seats.forEach((seat, i) => {
        writeChair(mesh, i, seat, stateOf(states, seat.key), isCutAway(seat.placement.floorIndex, activeFloorIndex))
      })
      commit(mesh)
    }
    invalidate()
  }, [seats, states, parts, activeFloorIndex, invalidate])

  useFrame((_, delta) => {
    const director = peopleRuntime.director
    if (!director) return
    // A paused office is exactly still, but a reset may still put people in their seats.
    const paused = peopleRuntime.moveFactor <= 0
    const dt = Math.min(delta, MAX_DT)
    const motion = reducedMotion ? 0 : 1
    const people = director.people()
    for (let i = 0; i < seats.length; i += 1) {
      const seat = seats[i]!
      if (!seat.ownerId) continue
      const chair = stateOf(states, seat.key)
      const owner = director.person(seat.ownerId)
      const turn = sitterTurnOf(seat, owner)
      if (paused) {
        if (turn === null || !wasPlacedIn(seat, owner, turn, chair.occupied)) continue
        seatChair(chair, turn)
      } else {
        const body = turn === null && motion > 0 ? bodyNear(seat, people, chair) : null
        if (!stepChair(chair, turn, body, dt, seat.seed, motion)) continue
      }
      const hidden = isCutAway(seat.placement.floorIndex, activeFloorIndex)
      for (const mesh of meshes.current) {
        if (!mesh) continue
        writeChair(mesh, i, seat, chair, hidden)
        commit(mesh)
      }
    }
  })

  return parts.map((part, i) => (
    <instancedMesh
      key={part.kind}
      ref={(el: THREE.InstancedMesh | null) => {
        meshes.current[i] = el
      }}
      args={[part.geometry, getSharedMaterials()[part.kind], seats.length]}
      // The shadow map is baked and chairs move: a cast shadow would stay behind.
      castShadow={false}
      receiveShadow
      // Chairs move after the bounds are computed, and they stand on every floor anyway.
      frustumCulled={false}
    />
  ))
}

export interface OfficeChairsProps {
  layout: BuildingLayout
  /** The swivel chairs taken out of the static scenery (`splitChairs`). */
  placements: readonly Placement[]
  activeFloorIndex: number | null
  reducedMotion?: boolean
}

/** P13-T02, T09: desk chairs turn with their sitter, roll back when they get up and give way to legs. */
export function OfficeChairs({ layout, placements, activeFloorIndex, reducedMotion = false }: OfficeChairsProps) {
  const art = useArtLayout(layout)
  const version = useModelsVersion()
  const [states] = useState(() => new Map<string, ChairState>())

  const batches = useMemo(() => {
    const byModel = new Map<string, ChairSeat[]>()
    for (const seat of chairSeats(art, placements)) {
      const list = byModel.get(seat.placement.model)
      if (list) list.push(seat)
      else byModel.set(seat.placement.model, [seat])
    }
    return [...byModel.entries()]
  }, [art, placements])

  const drawn = useMemo(() => {
    void version
    return batches.flatMap(([model, seats]) => {
      const parts = getModelParts(model)
      return parts ? [{ model, seats, parts }] : []
    })
  }, [batches, version])

  return (
    <group name="office-chairs">
      {drawn.map((b) => (
        <ChairBatch
          key={`${b.model}:${b.seats.length}`}
          parts={b.parts}
          seats={b.seats}
          states={states}
          activeFloorIndex={activeFloorIndex}
          reducedMotion={reducedMotion}
        />
      ))}
    </group>
  )
}
