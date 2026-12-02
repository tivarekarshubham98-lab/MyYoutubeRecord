import React, { useEffect, useState } from 'react'
import ReactDOM from 'react-dom/client'
import { Moon, Sun } from 'lucide-react'
import App from './App'
import './styles.css'

type Theme = 'light' | 'dark'

function ThemedApp() {
  const [theme, setTheme] = useState<Theme>(() => {
    try { return localStorage.getItem('myyoutuberecord-theme') === 'dark' ? 'dark' : 'light' } catch { return 'light' }
  })

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.style.colorScheme = theme
    try { localStorage.setItem('myyoutuberecord-theme', theme) } catch { /* Theme still applies for this session. */ }
  }, [theme])

  return <>
    <div className="theme-content"><App /></div>
    <button className="theme-toggle" type="button" onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
      {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
      <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
    </button>
  </>
}

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><ThemedApp /></React.StrictMode>)
