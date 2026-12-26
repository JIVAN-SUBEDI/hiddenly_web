import { MdClose, MdOutlineFileDownload } from 'react-icons/md'
import { toast, useUi } from '../stores/ui'
import { nameFromUrl } from '../lib/parse'
import { Dialog, useEscape } from './ui'

export async function download(url: string, name?: string) {
  const a = document.createElement('a')
  a.download = name || nameFromUrl(url)
  try {
    const blob = await (await fetch(url)).blob()
    a.href = URL.createObjectURL(blob)
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
  } catch {
    // The file server does not let scripts read it: let the browser open it.
    window.open(url, '_blank', 'noopener')
    toast('Opened in a new tab')
  }
}

export function Overlays() {
  const { toast: t, confirm, answer, viewer } = useUi()
  return (
    <>
      {viewer && <Viewer key={viewer.url} />}
      {confirm && (
        <Dialog
          title={confirm.title} onClose={() => answer(false)}
          footer={<>
            <button className="btn small plain" onClick={() => answer(false)}>Cancel</button>
            <button className="btn small red" onClick={() => answer(true)}>{confirm.action}</button>
          </>}
        >
          <div className="body muted">{confirm.text}</div>
        </Dialog>
      )}
      {t && <div className="toast" key={t.id} role="status">{t.text}</div>}
    </>
  )
}

function Viewer() {
  const v = useUi((s) => s.viewer)!
  const close = () => useUi.getState().view(null)
  useEscape(close)
  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={v.title}>
      <header>
        <span className="grow ellipsis">{v.title}</span>
        <button className="icon-btn" aria-label="Save" onClick={() => void download(v.url)}><MdOutlineFileDownload /></button>
        <button className="icon-btn" aria-label="Close" autoFocus onClick={close}><MdClose /></button>
      </header>
      <div className="stage" onClick={(e) => e.target === e.currentTarget && close()}>
        {v.kind === 'video' ? <video src={v.url} controls autoPlay playsInline /> : <img src={v.url} alt={v.caption || 'Photo'} />}
      </div>
      {v.caption && <p>{v.caption}</p>}
    </div>
  )
}
