// Run from the repo root with node scripts/furniture/own.mjs. All dimensions are in metres.
import { writeFileSync } from 'node:fs'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'

// The binary exporter uses only this part of the browser FileReader API.
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer()
    this.onloadend()
  }
}

const sides = [-1, 1]
const brass = '#b98b48', steel = '#65615c'
function part(parent, color, geometry, x, y, z) {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    color, roughness: color === brass || color === steel ? 0.35 : 0.78,
  }))
  mesh.position.set(x, y, z)
  parent.add(mesh)
  return mesh
}

function box(parent, color, w, h, d, x, y, z, radius = 0) {
  const shape = radius ? new RoundedBoxGeometry(w, h, d, 2, radius) : new THREE.BoxGeometry(w, h, d)
  return part(parent, color, shape, x, y, z)
}

function screen() {
  const root = new THREE.Group()
  const walnut = '#39251e', trim = '#63412e'
  const run = 0.45, rise = 0.38, width = Math.hypot(run, rise) - 0.024
  for (let i = 0; i < 4; i++) {
    const panel = new THREE.Group()
    panel.position.x = (i - 1.5) * run
    panel.rotation.y = sides[i % 2] * Math.atan2(rise, run)
    root.add(panel)
    box(panel, '#f7edcf', width - 0.06, 1.47, 0.004, 0, 0.98, 0)
    for (const sign of sides) {
      box(panel, walnut, 0.032, 1.75, 0.034, sign * (width - 0.032) / 2, 0.875, 0)
      box(panel, trim, 0.012, 1.47, 0.014, sign * 0.084, 0.98, 0)
    }
    for (let j = 1; j < 10; j++) box(panel, trim, width - 0.064, 0.011, 0.016, 0, 0.245 + j * 0.147, 0)
    // Recessed kick board between the lower rails.
    box(panel, trim, width - 0.064, 0.115, 0.018, 0, 0.15, 0)
    for (const y of [0.075, 0.225, 1.73]) box(panel, walnut, width - 0.064, 0.04, 0.032, 0, y, 0)
    if (i < 3) for (const y of [0.25, 0.88, 1.52]) {
      part(root, brass, new THREE.CylinderGeometry(0.016, 0.016, 0.09, 12), (i - 1) * run, y, -sides[i % 2] * rise / 2)
    }
  }
  return root
}

function massageTable() {
  const root = new THREE.Group()
  const maple = '#cc925b', pad = '#447d79'
  // Split cushions over a folding wood deck. The cradle projects toward +Z.
  for (const end of sides) {
    const z = -0.125 + end * 0.4
    box(root, maple, 0.706, 0.055, 0.797, 0, 0.5825, z, 0.012)
    box(root, pad, 0.73, 0.095, 0.798, 0, 0.6525, z, 0.04)
    const legZ = -0.125 + end * 0.61
    box(root, maple, 0.56, 0.04, 0.03, 0, 0.21, legZ + end * 0.024)
    for (const side of sides) {
      const x = side * 0.295
      box(root, maple, 0.05, 0.56, 0.05, x, 0.295, legZ).rotation.x = -end * 0.11
      box(root, '#343333', 0.055, 0.028, 0.055, x, 0.014, legZ + end * 0.03)
      // Crossed stays and pivot caps on the outside of each folding leg.
      box(root, steel, 0.009, 0.019, 1.30, side * (0.326 + end * 0.005), 0.347, -0.125).rotation.x = end * 0.34
      for (const y of [0.146, 0.548]) {
        part(root, brass, new THREE.CylinderGeometry(0.016, 0.016, 0.024, 16), side * 0.329, y, legZ - end * (y - 0.295) * 0.11).rotation.z = Math.PI / 2
      }
    }
  }
  for (const side of sides) {
    box(root, steel, 0.02, 0.026, 0.28, side * 0.111, 0.59, 0.73)
    box(root, steel, 0.009, 0.035, 0.1, side * 0.355, 0.58, -0.125)
  }
  const cradle = part(root, pad, new THREE.TorusGeometry(0.1, 0.046, 16, 40), 0, 0.651, 0.805)
  cradle.rotation.x = Math.PI / 2
  cradle.scale.y = 0.82
  return root
}

// Bake the transforms and combine parts so the reader draws one mesh per finish.
async function save(id, root) {
  const finishes = new Map()
  root.updateMatrixWorld()
  root.traverse(mesh => {
    if (!mesh.isMesh) return
    const key = mesh.material.color.getHex()
    if (!finishes.has(key)) finishes.set(key, { material: mesh.material, shapes: [] })
    const shape = mesh.geometry.applyMatrix4(mesh.matrixWorld)
    shape.deleteAttribute('uv')
    finishes.get(key).shapes.push(shape.index ? shape : mergeVertices(shape))
  })
  const scene = new THREE.Scene()
  for (const { material, shapes } of finishes.values()) scene.add(new THREE.Mesh(mergeGeometries(shapes), material))
  const bounds = new THREE.Box3().setFromObject(scene)
  const center = bounds.getCenter(new THREE.Vector3())
  for (const mesh of scene.children) mesh.geometry.translate(-center.x, -bounds.min.y, -center.z)
  const data = await new GLTFExporter().parseAsync(scene, { binary: true })
  writeFileSync(`public/furniture/${id}.glb`, new Uint8Array(data))
  console.log(id, data.byteLength, bounds.getSize(new THREE.Vector3()))
}

await save('FLOORSHOJI', screen())
await save('FLOORMASSG', massageTable())
