// Writes the sample home as input for nearphoto.py: npx tsx render/sample.ts OUT.json
import { writeFileSync } from 'node:fs'
import { lookCode } from '../src/core/nearphoto'
import { sampleProject } from '../src/core/sample'
import { bakeScene } from '../src/three/bakescene'

const home = sampleProject()
writeFileSync(process.argv[2], JSON.stringify({ ...bakeScene(home), models: {} }))
console.log('SAMPLE_CODE', lookCode(home))
