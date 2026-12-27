import type { Project } from '../core/types'
import { download, slug } from './exports'
import { packModels, unpackModels } from './models'

export async function saveProjectFile(p: Project) {
  download(new Blob([JSON.stringify({ ...p, models: await packModels(p) })], { type: 'application/json' }), `${slug(p.name)}.floorimate.json`)
}

export async function readProjectFile(file: File): Promise<Project> {
  const { models, ...data } = JSON.parse(await file.text())
  if (data?.version !== 1 || !Array.isArray(data.walls) || !Array.isArray(data.rooms)) throw new Error('This is not a Floorimate project file.')
  await unpackModels(models)
  return { furniture: [], openings: [], ...data } as Project
}
