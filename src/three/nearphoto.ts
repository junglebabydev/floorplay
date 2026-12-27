// Opens a home whose light was worked out beforehand (render/nearphoto.py) and shows it in near-photo quality.
// Every surface keeps its own material. The saved light is multiplied in, and shiny surfaces reflect a panorama
// taken in the middle of their room, so walking costs no more than drawing the triangles.
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'

/** What white means in the saved pictures. render/nearphoto.py uses the same numbers. */
const LIGHT_MAX = 4, PROBE_MAX = 16
/** How bright the view outside is next to the light in the rooms. */
const SKY = 1.6

type P3 = [number, number, number]
interface Zone { at: P3; min: P3; max: P3 }
interface About { zones: Record<string, Zone>; lamps: P3[]; files: { name: string; size: number }[] }

export interface NearPhoto {
  root: THREE.Group
  /** How the renderer turns light into colors for it. */
  look: { toneMapping: THREE.ToneMapping; toneMappingExposure: number }
  /** Shows or hides the outside walls with their windows and doors. */
  showOutside: (show: boolean) => void
  dispose: () => void
}

// The look of the finished picture: AgX, as in Blender, with a little more contrast. It is three's slot for an own
// tone mapping, which nothing else in the app uses.
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(
  'vec3 CustomToneMapping( vec3 color ) { return color; }',
  `vec3 CustomToneMapping( vec3 color ) {
    color = AgXToneMapping( color * vec3( 0.95, 1.0, 1.09 ) );
    float l = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
    return clamp( pow( mix( vec3( l ), color, 1.08 ), vec3( 1.2 ) ) * 1.05, 0.0, 1.0 );
  }`)
const LOOK = { toneMapping: THREE.CustomToneMapping, toneMappingExposure: 2.7 }

/** Splits the one file into its parts. */
export function unpack(data: ArrayBuffer): { about: About; part: (name: string) => ArrayBuffer | undefined } {
  const view = new DataView(data)
  if (data.byteLength < 8 || view.getUint32(0) !== 0x464e5031) throw new Error('This is not a near-photo home.')
  const length = view.getUint32(4, true)
  const about = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 8, length))) as About
  const parts = new Map<string, ArrayBuffer>()
  let at = 8 + length
  for (const f of about.files) {
    if (at + f.size > data.byteLength) throw new Error('This near-photo home is not complete.')
    parts.set(f.name, data.slice(at, at + f.size))
    at += f.size
  }
  return { about, part: (name) => parts.get(name) }
}

async function picture(blob: Blob, size?: number): Promise<THREE.Texture> {
  const t = new THREE.Texture(await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...(size && { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' }) }))
  t.colorSpace = THREE.SRGBColorSpace
  t.flipY = false
  t.anisotropy = 8
  t.needsUpdate = true
  return t
}

/** The room as seen from its middle, for reflections. */
async function reflections(pmrem: THREE.PMREMGenerator, blob: Blob): Promise<THREE.WebGLRenderTarget> {
  const im = await createImageBitmap(blob), W = im.width, H = im.height
  const canvas = document.createElement('canvas')
  canvas.width = W; canvas.height = H
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  g.drawImage(im, 0, 0)
  im.close()
  const src = g.getImageData(0, 0, W, H).data, out = new Uint16Array(W * H * 4), one = THREE.DataUtils.toHalfFloat(1)
  const half = Array.from({ length: 256 }, (_, v) => THREE.DataUtils.toHalfFloat((v / 255) ** 2 * PROBE_MAX))
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const a = ((H - 1 - y) * W + ((x + W / 4) % W)) * 4, b = (y * W + x) * 4
    for (let c = 0; c < 3; c++) out[b + c] = half[src[a + c]]
    out[b + 3] = one
  }
  const t = new THREE.DataTexture(out, W, H, THREE.RGBAFormat, THREE.HalfFloatType)
  t.mapping = THREE.EquirectangularReflectionMapping
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.wrapS = THREE.RepeatWrapping
  t.needsUpdate = true
  const env = pmrem.fromEquirectangular(t)
  t.dispose()
  return env
}

const EVERYWHERE: Zone = { at: [0, 0, 0], min: [-50, -50, -50], max: [50, 50, 50] }

/** Saved light in, live light out. Reflections are bent to the walls of the room. `painted` light sits on the points. */
function finish(m: THREE.MeshStandardMaterial, zone: Zone | undefined, env: THREE.Texture | undefined, painted: boolean) {
  m.envMap = env ?? null
  const box = zone ?? EVERYWHERE
  m.onBeforeCompile = (s) => {
    s.uniforms.pAt = { value: new THREE.Vector3(...box.at) }
    s.uniforms.pMin = { value: new THREE.Vector3(...box.min) }
    s.uniforms.pMax = { value: new THREE.Vector3(...box.max) }
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvAt = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;')
    const pars = THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
      'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );',
      `reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );
       vec3 q = clamp( vAt, pMin + 0.01, pMax - 0.01 );
       vec3 far = max( ( pMax - q ) / reflectVec, ( pMin - q ) / reflectVec );
       reflectVec = normalize( q + reflectVec * min( min( far.x, far.y ), far.z ) - pAt );`)
    // The saved light already holds everything but reflections, which fade where the room is dark.
    const maps = THREE.ShaderChunk.lights_fragment_maps
      .replace('iblIrradiance += getIBLIrradiance( geometryNormal );', '')
      .replace('radiance += iblRadiance;', 'radiance += iblRadiance * mix( 0.2, 1.0, clamp( dot( irradiance, vec3( 1.1 ) ), 0.0, 1.0 ) );')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt; uniform vec3 pAt; uniform vec3 pMin; uniform vec3 pMax;')
      .replace('#include <envmap_physical_pars_fragment>', pars)
      .replace('#include <lights_fragment_maps>', (painted ? `irradiance += vColor.rgb * vColor.rgb * ${(LIGHT_MAX * Math.PI).toFixed(4)};\n` : '') + maps)
    if (painted) s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', '')
  }
  m.customProgramCacheKey = () => (painted ? 'near-painted' : 'near-mapped')
}

/** Opens a near-photo home. `outside` is the view through the windows. `most` is the largest light picture to use. */
export async function openNearPhoto(gl: THREE.WebGLRenderer, data: ArrayBuffer, outside: Blob, most: number): Promise<NearPhoto> {
  const { about, part } = unpack(data)
  const root = new THREE.Group(), outer: THREE.Object3D[] = [], used: { dispose: () => void }[] = []
  const pmrem = new THREE.PMREMGenerator(gl), envs = new Map<string, THREE.Texture>()
  for (const name of Object.keys(about.zones)) {
    const file = part(`probe-${name}.webp`)
    if (!file) continue
    const target = await reflections(pmrem, new Blob([file], { type: 'image/webp' }))
    used.push(target)
    envs.set(name, target.texture)
  }
  pmrem.dispose()

  const lightFile = new Blob([part('light.webp')!], { type: 'image/webp' })
  let light = await picture(lightFile)
  const width = (light.image as ImageBitmap).width, limit = Math.min(most, gl.capabilities.maxTextureSize)
  if (width > limit) { (light.image as ImageBitmap).close(); light = await picture(lightFile, limit) }
  light.channel = 1
  used.push(light)

  const manager = new THREE.LoadingManager()
  // Only what is in the file itself is ever loaded.
  manager.setURLModifier((url) => (/^(blob|data):/.test(url) ? url : 'data:,'))
  const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder)
  for (const kind of ['shell', 'furniture', 'glass'] as const) {
    const file = part(`${kind}.glb`)
    if (!file) continue
    const scene = (await loader.parseAsync(file, '')).scene
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      // Names are material|room|side, see sort_into_rooms.
      const [, room, side] = (mesh.material as THREE.Material).name.split('|')
      let m = mesh.material as THREE.MeshStandardMaterial
      if (kind === 'glass') mesh.material = m = new THREE.MeshStandardMaterial({ color: '#dfeeee', roughness: 0.03, transparent: true, opacity: 0.07, depthWrite: false })
      if (kind === 'shell') { m.lightMap = light; m.lightMapIntensity = LIGHT_MAX * Math.PI; m.dithering = true }
      if (kind === 'furniture') { m.vertexColors = true; m.side = THREE.DoubleSide }
      if (m.map) m.map.anisotropy = kind === 'shell' ? 16 : 8
      finish(m, about.zones[room], envs.get(room) ?? [...envs.values()][0], kind === 'furniture')
      if (side === 'o') outer.push(mesh)
    })
    root.add(scene)
  }

  const view = await picture(outside)
  view.wrapS = THREE.RepeatWrapping
  const sky = new THREE.Mesh(new THREE.SphereGeometry(150, 64, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: { map: { value: view } },
    vertexShader: 'varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: `uniform sampler2D map; varying vec3 d;
      void main() {
        vec3 n = normalize( d );
        gl_FragColor = vec4( textureLod( map, vec2( atan( -n.z, -n.x ) / 6.2831853 + 0.5, 0.5 - asin( n.y ) / 3.1415927 ), 0.0 ).rgb * ${SKY.toFixed(2)}, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }))
  sky.renderOrder = -1
  sky.frustumCulled = false
  // It stays around the person, so the view outside does not slide past.
  sky.onBeforeRender = (_gl, _scene, camera) => { sky.position.setFromMatrixPosition(camera.matrixWorld); sky.updateMatrixWorld(); sky.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse, sky.matrixWorld) }
  root.add(sky)

  const lamp = (geo: THREE.BufferGeometry, m: THREE.Material, down: number) => {
    const inst = new THREE.InstancedMesh(geo, m, about.lamps.length)
    about.lamps.forEach(([x, y, z], i) => inst.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, y - down, z)))
    root.add(inst)
  }
  if (about.lamps.length) {
    lamp(new THREE.CylinderGeometry(0.055, 0.055, 0.012, 24), new THREE.MeshBasicMaterial({ color: '#cfc9bf' }), 0.006)
    lamp(new THREE.CylinderGeometry(0.042, 0.042, 0.004, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 4.6, 4) }), 0.013)
  }

  return {
    root,
    look: LOOK,
    showOutside(show) { for (const o of outer) o.visible = show },
    dispose() {
      root.traverse((o) => {
        const mesh = o as THREE.Mesh
        if (!mesh.isMesh) return
        mesh.geometry.dispose()
        const m = mesh.material as THREE.MeshStandardMaterial
        for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) t?.dispose()
        m.dispose()
      })
      view.dispose()
      used.forEach((u) => u.dispose())
    },
  }
}
