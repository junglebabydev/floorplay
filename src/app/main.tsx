import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { startModels } from './models'
import { startNearPhoto } from './nearphoto'
import './app.css'
import { cloudOn } from './cloud'
import { useStore } from './store'
import { viewLink } from './viewLink'
import { ViewMode } from './components/ViewMode'
import { WalkMode } from './components/WalkMode'

const viewing = cloudOn && location.hash.startsWith('#v=')
if (cloudOn) window.addEventListener('hashchange', () => {
  if (viewing || location.hash.startsWith('#v=')) location.reload()
})
if (viewing) useStore.setState({ viewer: true, readOnly: true })
startModels()
if (viewing) void viewLink(location.hash.slice(3)).catch(() => useStore.setState({ toast: { text: 'This link is unavailable. Ask the owner for a new link.', tone: 'error' } }))
else startNearPhoto()

function Viewer() {
  const { project, walkOpen, toast } = useStore()
  if (!project) return <p className="p-8 text-center">{toast?.text ?? 'Opening home…'}</p>
  return walkOpen ? <WalkMode /> : <ViewMode />
}

createRoot(document.getElementById('root')!).render(<StrictMode>{viewing ? <Viewer /> : <App />}</StrictMode>)
