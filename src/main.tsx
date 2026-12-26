import { Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from './App'
import './styles/app.css'

class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError = () => ({ failed: true })
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="empty" style={{ height: '100dvh' }}>
        <h2>Something went wrong</h2>
        <p>Your messages are safe. Reload the page to continue.</p>
        <button className="btn small" onClick={() => window.location.assign('/')}>Reload</button>
      </div>
    )
  }
}

// No StrictMode: it would open and close the realtime connection twice in development.
createRoot(document.getElementById('root')!).render(
  <Guard>
    <BrowserRouter><App /></BrowserRouter>
  </Guard>,
)
