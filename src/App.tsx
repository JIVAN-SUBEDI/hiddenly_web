import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router'
import { Overlays } from './components/Overlays'
import { Shell } from './components/Shell'
import { Empty } from './components/ui'
import { CompleteProfile, Login, rememberNext } from './pages/Login'
import { useAuth } from './stores/auth'
import { useChat } from './stores/chat'

const pages = ['/chats', '/chats/:id', '/calls', '/people', '/me', '/me/:page', '/new-chat', '/new-call', '/new-group', '/u']

function Private() {
  const active = useAuth((s) => s.activeId)
  const loc = useLocation()
  if (!active) {
    rememberNext(loc.pathname + loc.search)
    return <Navigate to="/login" replace />
  }
  // The stores were created for another account: a reload is on its way.
  if (active !== useChat.getState().meId) return null
  return <Shell />
}

function NotFound() {
  const nav = useNavigate()
  return <div style={{ height: '100dvh', display: 'flex' }}><Empty fill title="Page not found" text="This address does not exist."><button className="btn small" onClick={() => nav('/')}>Go to chats</button></Empty></div>
}

export function App() {
  const active = useAuth((s) => s.activeId)
  return (
    <>
      <Routes>
        <Route path="/" element={<Navigate to={active ? '/chats' : '/login'} replace />} />
        <Route path="/login" element={active && active === useChat.getState().meId ? <Navigate to="/chats" replace /> : <Login />} />
        <Route path="/complete-profile" element={<CompleteProfile />} />
        {/* One element for every page, so moving around never restarts the shell. */}
        <Route element={<Private />}>{pages.map((p) => <Route key={p} path={p} />)}</Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
      <Overlays />
    </>
  )
}
