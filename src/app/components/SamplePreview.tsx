import { Component, useEffect, useMemo, type ReactNode } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { homeBounds } from '../../core/cameras'
import { joinsOf } from '../../core/runs'
import { sampleProject } from '../../core/sample'
import { buildFurniture, placeFurniture } from '../../three/furniture'
import { buildHome, disposeObject } from '../../three/scene'

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

function Sample({ turn }: { turn: boolean }) {
  const { camera, gl, size, invalidate } = useThree() as unknown as { camera: THREE.PerspectiveCamera; gl: THREE.WebGLRenderer; size: { width: number; height: number }; invalidate: () => void }
  const { root, cx, cy, span } = useMemo(() => {
    const p = sampleProject()
    const root = new THREE.Group()
    root.add(buildHome(p).root)
    for (const f of p.furniture) { const o = buildFurniture(f, joinsOf(f, p.furniture)); placeFurniture(o, f); root.add(o) }
    const { centre: [cx, cy], span } = homeBounds(p)
    return { root, cx, cy, span }
  }, [])
  useEffect(() => () => disposeObject(root), [root])
  useEffect(() => { gl.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), 1.3)] }, [gl])
  const look = (seconds: number) => {
    const a = 2.15 + Math.sin(seconds / 9) * 0.6
    const d = span * 1.32 * Math.max(1, 1.45 / (size.width / size.height))
    camera.position.set(cx + Math.cos(a) * d * 0.62, d * 0.7, cy + Math.sin(a) * d * 0.62)
    camera.lookAt(cx, 0, cy)
  }
  useEffect(() => { look(0); invalidate() }, [size.width, size.height]) // eslint-disable-line react-hooks/exhaustive-deps
  useFrame(({ clock }) => { if (turn) look(clock.elapsedTime) })
  return <primitive object={root} />
}

/** No 3D in this browser: leave the picture out, the page still works. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? null : this.props.children }
}

/** The furnished sample home, turning slowly. A picture, not a control: the button around it opens the home. */
export function SamplePreview() {
  const turn = useMemo(() => !still(), [])
  return (
    <Quiet>
      <Canvas shadows dpr={[1, 1.5]} frameloop={turn ? 'always' : 'demand'} camera={{ fov: 40, near: 0.1, far: 200 }} style={{ pointerEvents: 'none' }} aria-hidden>
        <hemisphereLight args={['#ffffff', '#b9a58f', 1.2]} />
        <directionalLight position={[-10, 18, 9]} intensity={2} castShadow shadow-mapSize={[1024, 1024]} shadow-bias={-0.0004} shadow-normalBias={0.02}>
          <orthographicCamera attach="shadow-camera" args={[-20, 20, 20, -20, 0.5, 80]} />
        </directionalLight>
        <Sample turn={turn} />
      </Canvas>
    </Quiet>
  )
}
