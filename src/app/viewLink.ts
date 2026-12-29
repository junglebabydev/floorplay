import { checkedProject } from '../core/floors'
import { lookCode } from '../core/nearphoto'
import { unpackHome } from './homes'
import { keepFile, ownModels } from './models'
import { showLight } from './nearphoto'
import { useStore } from './store'

export async function viewLink(token: string) {
  const response = await fetch(import.meta.env.VITE_SUPABASE_URL + '/functions/v1/share', {
    method: 'POST', headers: { apikey: import.meta.env.VITE_SUPABASE_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ token }), credentials: 'omit',
  })
  if (!response.ok) throw new Error()
  const { home, urls } = await response.json()
  const paths = Object.keys(urls)
  async function download(path: string) {
    if (!paths.includes(path)) throw new Error()
    const result = await fetch(urls[path], { credentials: 'omit' })
    if (!result.ok) throw new Error()
    return result.blob()
  }
  const project = checkedProject(await unpackHome(home, download), 'Invalid home')
  await Promise.all([...new Set(ownModels(project))].map(async id => {
    const path = paths.find(p => p.endsWith('__model-' + id))
    if (path) await download(path).then(file => keepFile(file, true)).catch(() => {})
  }))
  useStore.setState({ viewer: true, readOnly: true, project, viewOpen: true })
  const code = lookCode(project)
  const light = paths.find(p => p.endsWith('__light-' + code))
  if (light) await download(light).then(file => showLight(project.id, code, file)).catch(() => {})
}
