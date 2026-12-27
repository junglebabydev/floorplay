import { checkedProject } from '../core/floors'
import type { Project } from '../core/types'
import { download, slug } from './exports'

export function saveProjectFile(p: Project) {
  download(new Blob([JSON.stringify(p)], { type: 'application/json' }), `${slug(p.name)}.floorimate.json`)
}

export async function readProjectFile(file: File): Promise<Project> {
  return checkedProject(JSON.parse(await file.text()), 'This is not a Floorimate project file.')
}
