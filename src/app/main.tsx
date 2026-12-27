import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { startModels } from './models'
import { startNearPhoto } from './nearphoto'
import './app.css'

startModels()
startNearPhoto()

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
