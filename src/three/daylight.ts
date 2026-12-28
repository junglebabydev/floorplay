import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { homeBounds } from '../core/cameras'
import { storeyHeight, type Storey } from '../core/floors'
import { sunDirection, type P3 } from '../core/light'
import { skyTexture } from './textures'

export const DAYLIGHT_LOOK = { toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 0.95 }

export function daylightEnvironment(gl: THREE.WebGLRenderer, scene: THREE.Scene) {
  const pmrem = new THREE.PMREMGenerator(gl), room = new RoomEnvironment()
  const env = pmrem.fromScene(room, 0.04)
  room.dispose()
  const sky = skyTexture()
  scene.environment = env.texture
  scene.environmentIntensity = 0.4
  scene.background = sky
  scene.fog = new THREE.Fog('#dfe7e6', 18, 76)
  return () => {
    scene.environment = null; scene.background = null; scene.fog = null
    env.dispose(); sky?.dispose(); pmrem.dispose()
  }
}

type Sun = { height: number; dir: P3; color: string; strength: number }

export function daylight(gl: THREE.WebGLRenderer, scene: THREE.Scene, house: Storey[], start: number, phone: boolean, real: Sun | null) {
  const { centre: [cx, cy], span: wide } = homeBounds({
    walls: house.flatMap((s) => s.floor.walls), rooms: house.flatMap((s) => s.floor.rooms),
  })
  const last = house[house.length - 1], bottom = house[0].elevation
  const height = last.elevation + storeyHeight(last.floor) - bottom
  const span = house.length > 1 ? Math.max(wide, height) + height * 0.4 : wide
  const shines = real && real.height > 1, sun = shines ? real.dir : sunDirection(house[start].floor)
  const sky = new THREE.HemisphereLight('#ffffff', '#e9e2d8', 1.75)
  const light = new THREE.DirectionalLight(shines ? real.color : '#fff1dc', shines ? 2.6 * real.strength : real ? 0 : 2.3)
  light.target.position.set(cx, bottom, cy)
  light.position.set(...sun).multiplyScalar(span * 1.6).add(light.target.position)
  light.castShadow = true
  const reach = span * 0.8, size = Math.min(phone ? 2048 : 4096, gl.capabilities.maxTextureSize)
  light.shadow.mapSize.set(size, size)
  light.shadow.bias = -0.00004
  light.shadow.normalBias = 0.02
  light.shadow.camera = new THREE.OrthographicCamera(-reach, reach, reach, -reach, 0.5, span * 3.4)
  scene.add(sky, light, light.target)
  gl.shadowMap.needsUpdate = true
  return () => { scene.remove(sky, light, light.target); light.dispose() }
}
