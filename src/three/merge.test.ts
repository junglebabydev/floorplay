import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { FURNITURE_KINDS } from '../core/catalog'
import type { FurnitureKind } from '../core/types'
import { buildFurniture } from './furniture'
import { mergeMeshes } from './merge'

const box = (m: THREE.Material, x: number) => { const b = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), m); b.position.x = x; return b }

describe('joining shapes', () => {
  it('joins what looks the same, and keeps the place of every part', () => {
    const red = new THREE.MeshStandardMaterial(), blue = new THREE.MeshStandardMaterial(), g = new THREE.Group()
    g.position.set(5, 0, 0)
    const inner = new THREE.Group(); inner.position.y = 2; g.add(inner)
    const parts = [box(red, 0), box(red, 4), box(blue, 0)]
    inner.add(...parts)
    const out = mergeMeshes(parts, g)
    expect(out).toHaveLength(2)
    const size = new THREE.Box3().setFromBufferAttribute(out.find((m) => m.material === red)!.geometry.getAttribute('position') as THREE.BufferAttribute)
    expect([size.min.toArray(), size.max.toArray()]).toEqual([[-0.5, 1.5, -0.5], [4.5, 2.5, 0.5]])
  })

  it('draws every kind of furniture with one shape per material', () => {
    for (const kind of Object.keys(FURNITURE_KINDS) as FurnitureKind[]) {
      const d = FURNITURE_KINDS[kind], piece = buildFurniture({ id: 'x', kind, name: kind, x: 0, y: 0, rotation: 0, w: d.w, d: d.d, h: d.h, color: d.color })
      const seen: string[] = []
      piece.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) seen.push((m.material as THREE.Material).uuid) })
      expect(seen.length, kind).toBe(new Set(seen).size)
    }
  })
})
