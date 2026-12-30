// Fetches the furniture library's models from Amazon Berkeley Objects (CC BY 4.0) and makes them light enough for a web page.
// In an empty folder: npm i @gltf-transform/core@4 @gltf-transform/functions@4 @gltf-transform/extensions@4 meshoptimizer sharp
// then copy this file there and run: node make.mjs LIST.json public/furniture DOWNLOADS [part/parts]   (about 3 GB)
// Then thumbs.cjs makes the pictures, and src/core/library.json with each piece's size and color.
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { NodeIO, getBounds } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { center, dedup, flatten, join, meshopt, prune, simplify, textureCompress, weld } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import sharp from 'sharp'

sharp.concurrency(1)
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready])
const [, , list, out, downloads, part = '0/1'] = process.argv
const [n, of] = part.split('/').map(Number)
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })
const SOURCE = 'https://amazon-berkeley-objects.s3.amazonaws.com/3dmodels/original/'
// Soft shapes need more triangles before their folds look right.
const FACES = { sofa: 9000, armchair: 8000, bed: 10000, 'office-chair': 9000, rug: 600 }
const PICTURE = { sofa: 768, bed: 768, rug: 1024, other: 768 }

for (const item of JSON.parse(readFileSync(list)).filter((_, i) => i % of === n)) {
  if (!item.path) continue // own.mjs builds local designs.
  const file = `${out}/${item.id}.glb`
  if (existsSync(file)) continue
  try {
    const raw = `${downloads}/${item.id}.glb`
    if (!existsSync(raw)) writeFileSync(raw, Buffer.from(await (await fetch(SOURCE + item.path)).arrayBuffer()))
    const doc = await io.read(raw), root = doc.getRoot()
    for (const m of root.listMaterials()) { m.setOcclusionTexture(null); m.setEmissiveTexture(null) }
    for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) for (const s of p.listSemantics()) if (!['POSITION', 'NORMAL', 'TEXCOORD_0'].includes(s)) p.setAttribute(s, null)
    const count = () => root.listMeshes().flatMap((m) => m.listPrimitives()).reduce((a, p) => a + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0)
    await doc.transform(dedup(), flatten(), join(), weld(), prune())
    const most = FACES[item.kind] ?? 6000
    if (count() > most) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: most / count(), error: 0.004 }))
    const side = PICTURE[item.kind] ?? 512
    await doc.transform(
      textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^baseColor/, resize: [side, side], quality: 78 }),
      textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^normal/, resize: [384, 384], quality: 70 }),
      textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^metallicRoughness/, resize: [128, 128], quality: 60 }),
      center({ pivot: 'below' }), prune(),
    )
    const { min, max } = getBounds(root.getDefaultScene() ?? root.listScenes()[0])
    const size = [max[0] - min[0], max[2] - min[2], max[1] - min[1]].map((v) => +v.toFixed(4)), faces = Math.round(count())
    await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'high' }))
    await io.write(file, doc)
    console.log(item.id, item.name, size.join(' x '), faces, 'triangles', Math.round(statSync(file).size / 1024), 'KB')
  } catch (e) { console.log(item.id, item.name, String(e).slice(0, 200)) }
}
