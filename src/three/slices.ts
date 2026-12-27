// Cutting surfaces into smaller pieces, so light and slopes can change across them.
import * as THREE from 'three'

type V = number[] // x, y, z, u, v

/**
 * Cuts a flat-sided geometry into pieces no bigger than `cell`, so light can change across it. Surfaces without
 * picture coordinates get them in metres here.
 */
export function subdivide(geo: THREE.BufferGeometry, cell: number, keepUv: boolean): THREE.BufferGeometry {
  const src = geo.getIndex() ? geo.toNonIndexed() : geo
  const pos = src.getAttribute('position'), nor = src.getAttribute('normal'), uv = src.getAttribute('uv')
  const P: number[] = [], N: number[] = [], T: number[] = []
  const out = new THREE.BufferGeometry()
  const groups = src.groups.length ? src.groups : [{ start: 0, count: pos.count, materialIndex: 0 }]
  for (const g of groups) {
    const start = P.length / 3
    for (let i = g.start; i < g.start + g.count; i += 3) {
      const n = [nor.getX(i), nor.getY(i), nor.getZ(i)]
      let polys: V[][] = [[0, 1, 2].map((k) => {
        const x = pos.getX(i + k), y = pos.getY(i + k), z = pos.getZ(i + k)
        return [x, y, z, ...(keepUv && uv ? [uv.getX(i + k), uv.getY(i + k)] : Math.abs(n[1]) > 0.5 ? [x, z] : [x * -n[2] + z * n[0], y])]
      })]
      for (let axis = 0; axis < 3; axis++) polys = polys.flatMap((poly) => {
        const vals = poly.map((v) => v[axis]), lo = Math.min(...vals), hi = Math.max(...vals)
        const parts: V[][] = []
        let rest = poly
        for (let c = Math.floor(lo / cell + 1e-6) + 1; c * cell < hi - 1e-6 && rest.length >= 3; c++) {
          const cut = c * cell, below: V[] = [], above: V[] = []
          rest.forEach((a, k) => {
            const b = rest[(k + 1) % rest.length], da = a[axis] - cut, db = b[axis] - cut
            if (da <= 0) below.push(a)
            if (da >= 0) above.push(a)
            if ((da < 0 && db > 0) || (da > 0 && db < 0)) { const t = da / (da - db), m = a.map((v, j) => v + (b[j] - v) * t); below.push(m); above.push(m) }
          })
          if (below.length >= 3) parts.push(below)
          rest = above
        }
        if (rest.length >= 3) parts.push(rest)
        return parts
      })
      for (const poly of polys) for (let k = 1; k + 1 < poly.length; k++) for (const v of [poly[0], poly[k], poly[k + 1]]) { P.push(v[0], v[1], v[2]); T.push(v[3], v[4]); N.push(...n) }
    }
    out.addGroup(start, P.length / 3 - start, g.materialIndex)
  }
  out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
  out.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3))
  out.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2))
  out.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(P.length).fill(0.8), 3))
  geo.dispose()
  return out
}
