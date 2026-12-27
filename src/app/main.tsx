import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { startModels } from './models'
import './app.css'

startModels()

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
