// three ships this file without types.
declare module 'three/addons/libs/meshopt_simplifier.module.js' {
  export const MeshoptSimplifier: {
    ready: Promise<void>
    simplify: (indices: Uint32Array, positions: Float32Array, stride: number, targetIndexCount: number, targetError: number, flags?: string[]) => [indices: Uint32Array, error: number]
    /** Renumbers the indices in place. Returns the new place of each old point (0xffffffff when unused) and how many are left. */
    compactMesh: (indices: Uint32Array) => [remap: Uint32Array, count: number]
  }
}
