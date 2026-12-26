import { useEffect, useMemo, useState } from 'react'
import { MdArrowBack, MdCall, MdGroupAdd, MdIosShare, MdOutlineAddIcCall, MdOutlineCall, MdOutlineChatBubbleOutline, MdOutlineEdit, MdOutlinePeopleAlt, MdPersonAddAlt1, MdSearchOff, MdVideocam, MdCheckCircle, MdRadioButtonUnchecked } from 'react-icons/md'
import { Link, useNavigate } from 'react-router'
import { fullPhone, PhoneField, phoneOk, startPhone } from '../components/PhoneField'
import { CallRow, ChatRow, ContactRow } from '../components/Rows'
import { Avatar, Badge, Dialog, Empty, Loading, Notice, Search, Spinner } from '../components/ui'
import { errorMessage } from '../lib/api'
import { digits } from '../lib/format'
import { callContact, openContact } from '../lib/open'
import { contactMatches, useContacts } from '../lib/people'
import { inviteFriends } from '../lib/share'
import { addContact, createGroup, isUnread, lastMsg, lookupPhone, refresh, useChat } from '../stores/chat'
import { toast } from '../stores/ui'
import { callActive, type Contact } from '../types'

type Filter = 'All' | 'Unread' | 'Groups' | 'Calls'

export function ChatsList({ activeId }: { activeId?: string }) {
  const nav = useNavigate()
  const s = useChat()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('All')
  const query = q.trim()

  const all = useMemo(() => {
    const at = (id: string) => lastMsg(s, id)?.time ?? s.chats[id].updatedAt
    return Object.values(s.chats)
      .filter((c) => !s.prefs.blocked.includes(c.id))
      .sort((a, b) => Number(s.prefs.pinned.includes(b.id)) - Number(s.prefs.pinned.includes(a.id)) || at(b.id) - at(a.id))
  }, [s.chats, s.messages, s.prefs])
  const unread = all.filter((c) => isUnread(s, c.id))
  const running = s.calls.filter(callActive)
  const contacts = useContacts()

  const has = (t: string) => t.toLowerCase().includes(query.toLowerCase())
  const shown = (filter === 'Unread' && !query ? unread : filter === 'Groups' ? all.filter((c) => c.isGroup) : all).filter((c) => !query || has(c.name))
  const inText = query.length > 1 && filter !== 'Calls'
    ? all.flatMap((c) => (s.messages[c.id] ?? (c.last ? [c.last] : [])).filter((m) => !m.deleted && has(m.text)).slice(-3).reverse().map((m) => ({ c, m }))).slice(0, 30)
    : []
  const people = query && filter !== 'Calls' && filter !== 'Groups' ? contacts.filter((p) => contactMatches(p, query) && !all.some((c) => c.peerId === p.id)) : []
  const counts: Record<Filter, number> = { All: 0, Unread: unread.length, Groups: unread.filter((c) => c.isGroup).length, Calls: running.length }

  return (
    <>
      <header className="pane-head">
        <div className="pane-title">
          <h1>Chats</h1>
          <Link className="icon-btn green" to="/new-group" aria-label="New group" title="New group"><MdGroupAdd /></Link>
          <Link className="icon-btn green" to="/new-chat" aria-label="New chat" title="New chat"><MdOutlineEdit /></Link>
        </div>
        <Search value={q} onChange={setQ} placeholder="Search chats and messages" />
      </header>
      <div className="chips" role="tablist">
        {(['All', 'Unread', 'Groups', 'Calls'] as Filter[]).map((f) => (
          <button key={f} role="tab" aria-selected={f === filter} className={`chip${f === filter ? ' on' : ''}`} onClick={() => setFilter(f)}>{f}<Badge n={counts[f]} /></button>
        ))}
      </div>
      <div className="scroll">
        {filter === 'Calls' ? <CallRows q={query} /> : !s.loadedOnce ? <Loading /> : <>
          {s.loadError && !all.length ? (
            <Empty title="Could not load your chats" text="Check your internet connection.">
              <button className="btn small" onClick={() => void refresh()}>Try again</button>
            </Empty>
          ) : shown.map((c) => <ChatRow key={c.id} chat={c} q={query} active={c.id === activeId} />)}
          {!!people.length && <><div className="section">Contacts</div>{people.map((c) => <ContactRow key={c.id} c={c} q={query} onClick={() => void openContact(nav, c)} />)}</>}
          {!!inText.length && <><div className="section">Messages</div>{inText.map(({ c, m }) => (
            <Link key={c.id + m.key} className="row" to={`/chats/${c.id}`} state={{ jump: m.id }}>
              <Avatar name={c.name} src={c.avatar} size={40} group={c.isGroup} />
              <span className="grow"><b className="ellipsis" style={{ display: 'block' }}>{c.name}</b><span className="muted ellipsis" style={{ display: 'block', fontSize: 13 }}>{m.text}</span></span>
            </Link>
          ))}</>}
          {!shown.length && !people.length && !inText.length && !s.loadError && (
            query ? <Empty icon={<MdSearchOff />} title="Nothing found" text={`No chats or messages match “${query}”.`} />
              : filter === 'Unread' ? <Empty icon={<MdOutlineChatBubbleOutline />} title="You're all caught up" text="Unread chats show up here." />
              : filter === 'Groups' ? <Empty icon={<MdOutlinePeopleAlt />} title="No groups yet"><Link className="btn small" style={{ textDecoration: 'none' }} to="/new-group">New group</Link></Empty>
              : <Empty icon={<MdOutlineChatBubbleOutline />} title="No chats yet" text="Start a conversation with someone you know."><Link className="btn small" style={{ textDecoration: 'none' }} to="/new-chat">New chat</Link></Empty>
          )}
        </>}
      </div>
    </>
  )
}

function CallRows({ q }: { q: string }) {
  const { calls, callsLoaded } = useChat()
  const list = calls.filter((c) => c.title.toLowerCase().includes(q.toLowerCase()))
  const now = list.filter(callActive)
  const past = list.filter((c) => !callActive(c))
  if (!callsLoaded) return <Loading />
  if (!list.length) return <Empty icon={<MdOutlineCall />} title={q ? 'No calls found' : 'No calls yet'} text={q ? 'Try a different name.' : 'Tap the button above to start a call.'} />
  return (
    <>
      {!!now.length && <><div className="section">Ongoing</div>{now.map((r) => <CallRow key={r.id} r={r} q={q} />)}</>}
      {!!past.length && <><div className="section">Recent</div>{past.map((r) => <CallRow key={r.id} r={r} q={q} />)}</>}
    </>
  )
}

export function CallsList() {
  const [q, setQ] = useState('')
  return (
    <>
      <header className="pane-head">
        <div className="pane-title"><h1>Calls</h1><Link className="icon-btn green" to="/new-call" aria-label="New call" title="New call"><MdOutlineAddIcCall /></Link></div>
        <Search value={q} onChange={setQ} placeholder="Search calls" />
      </header>
      <div className="scroll"><CallRows q={q.trim()} /></div>
    </>
  )
}

export function PeopleList() {
  const nav = useNavigate()
  const contacts = useContacts()
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const query = q.trim()
  const list = contacts.filter((c) => contactMatches(c, query))
  return (
    <>
      <header className="pane-head">
        <div className="pane-title"><h1>People</h1><button className="icon-btn green" aria-label="Add contact" title="Add contact" onClick={() => setAdding(true)}><MdPersonAddAlt1 /></button></div>
        <Search value={q} onChange={setQ} placeholder="Search name or number" />
      </header>
      <div className="scroll">
        {!query && (
          <button className="row" onClick={() => void inviteFriends()}>
            <span className="action-icon"><MdIosShare /></span>
            <span className="grow"><b>Invite friends</b><span className="muted" style={{ display: 'block', fontSize: 13 }}>Share Hiddenly with people you know</span></span>
          </button>
        )}
        <FoundByPhone q={query} known={list} onPick={(c) => void openContact(nav, c)} />
        <div className="section">All contacts ({list.length})</div>
        {list.map((c) => (
          <ContactRow key={c.id} c={c} q={query} onClick={() => void openContact(nav, c)}>
            <button className="icon-btn green" aria-label={`Message ${c.name}`} onClick={() => void openContact(nav, c)}><MdOutlineChatBubbleOutline /></button>
            <button className="icon-btn green" aria-label={`Call ${c.name}`} onClick={() => void callContact(nav, c, false)}><MdOutlineCall /></button>
          </ContactRow>
        ))}
        {!list.length && <Empty icon={<MdOutlinePeopleAlt />} title="No contacts found" text={query ? undefined : 'Add someone by their phone number.'} />}
      </div>
      {adding && <AddContact onClose={() => setAdding(false)} />}
    </>
  )
}

function AddContact({ onClose }: { onClose: () => void }) {
  const nav = useNavigate()
  const [name, setName] = useState('')
  const [phone, setPhone] = useState(startPhone)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const found = await addContact(name.trim(), fullPhone(phone))
      onClose()
      if (found) await openContact(nav, found)
      else toast(`${name.trim()} saved, but is not on Hiddenly yet`)
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }
  return (
    <Dialog title="Add contact" onClose={onClose}>
      <form className="body" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <label className="field"><span>Name</span><input className="input" autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" /></label>
        <PhoneField value={phone} onChange={setPhone} />
        {error && <Notice text={error} />}
        <button className="btn wide" disabled={!name.trim() || !phoneOk(phone) || busy}>{busy ? <Spinner /> : 'Save contact'}</button>
      </form>
    </Dialog>
  )
}

/** Typing a whole phone number finds that person on Hiddenly. */
function FoundByPhone({ q, known, onPick }: { q: string; known: Contact[]; onPick: (c: Contact) => void }) {
  const [state, setState] = useState<{ q: string; c?: Contact | null; error?: string }>({ q: '' })
  const isNumber = /^\+?[\d\s\-().]+$/.test(q) && digits(q).length >= 7
  useEffect(() => {
    if (!isNumber) return
    let on = true
    const t = window.setTimeout(() => {
      lookupPhone(q).then((c) => on && setState({ q, c }), (e) => on && setState({ q, error: errorMessage(e) }))
    }, 450)
    return () => {
      on = false
      window.clearTimeout(t)
    }
  }, [q, isNumber])
  if (!isNumber) return null
  if (state.q !== q) return <div className="section" role="status"><Spinner /> Searching for {q}…</div>
  if (state.error) return <div style={{ padding: '0 16px' }}><Notice text={state.error} /></div>
  if (!state.c) return known.length ? null : <div className="section">No Hiddenly account for {q}. Try it with the country code.</div>
  if (known.some((k) => k.id === state.c!.id)) return null
  return <><div className="section">On Hiddenly</div><ContactRow c={state.c} onClick={() => onPick(state.c!)} /></>
}

export function NewChat({ call }: { call?: boolean }) {
  const nav = useNavigate()
  const contacts = useContacts()
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const query = q.trim()
  const list = contacts.filter((c) => contactMatches(c, query))
  const groups = useChat((s) => s.chats)
  const go = async (c: Contact, video = false) => {
    setBusy(true)
    await (call ? callContact(nav, c, video) : openContact(nav, c))
    setBusy(false)
  }
  return (
    <>
      <header className="pane-head">
        <div className="pane-title">
          <Link className="icon-btn" to={call ? '/calls' : '/chats'} aria-label="Back"><MdArrowBack /></Link>
          <h1>{call ? 'New call' : 'New chat'}</h1>
          {busy && <Spinner />}
        </div>
        <Search value={q} onChange={setQ} placeholder="Search name or type a phone number" autoFocus />
      </header>
      <div className="scroll">
        {!query && !call && <Link className="row" to="/new-group"><span className="action-icon"><MdGroupAdd /></span><b>New group</b></Link>}
        <FoundByPhone q={query} known={list} onPick={(c) => void go(c)} />
        {call && Object.values(groups).filter((g) => g.isGroup && g.name.toLowerCase().includes(query.toLowerCase())).map((g) => (
          <ContactRow key={g.id} c={{ id: `g${g.id}`, name: g.name, phone: `${g.members.length} members`, avatar: g.avatar }} q={query} onClick={() => nav(`/chats/${g.id}`)} />
        ))}
        {!!list.length && <div className="section">Contacts</div>}
        {list.map((c) => (
          <ContactRow key={c.id} c={c} q={query} busy={busy} onClick={() => void go(c)}>
            {call && <>
              <button className="icon-btn green" disabled={busy} aria-label={`Voice call ${c.name}`} onClick={() => void go(c)}><MdCall /></button>
              <button className="icon-btn green" disabled={busy} aria-label={`Video call ${c.name}`} onClick={() => void go(c, true)}><MdVideocam /></button>
            </>}
          </ContactRow>
        ))}
        {!list.length && !query && <Empty icon={<MdOutlinePeopleAlt />} title="No contacts yet" text="Type a full phone number to find someone on Hiddenly." />}
      </div>
    </>
  )
}

/** A list of people with check marks. Used for groups and for adding to a call. */
export function PickPeople({ picked, setPicked, exclude = [] }: { picked: Contact[]; setPicked: (c: Contact[]) => void; exclude?: string[] }) {
  const contacts = useContacts()
  const [q, setQ] = useState('')
  const query = q.trim()
  const pool = contacts.filter((c) => !c.id.startsWith('u_') && !exclude.includes(c.id))
  const list = pool.filter((c) => contactMatches(c, query))
  const toggle = (c: Contact) => setPicked(picked.some((p) => p.id === c.id) ? picked.filter((p) => p.id !== c.id) : [...picked, c])
  const extra = picked.filter((p) => !pool.some((c) => c.id === p.id))
  return (
    <>
      <div style={{ padding: '0 18px 8px' }}><Search value={q} onChange={setQ} placeholder="Search name or type a phone number" /></div>
      <div className="scroll">
        <FoundByPhone q={query} known={list} onPick={(c) => { toggle(c); setQ('') }} />
        {[...extra, ...list].map((c) => (
          <ContactRow key={c.id} c={c} q={query} onClick={() => toggle(c)}>
            {picked.some((p) => p.id === c.id) ? <MdCheckCircle size={25} color="var(--green)" aria-label="Selected" /> : <MdRadioButtonUnchecked size={25} color="var(--sub)" />}
          </ContactRow>
        ))}
        {!list.length && !query && <Empty icon={<MdOutlinePeopleAlt />} title="Nobody to add" text="Type a full phone number to find someone." />}
      </div>
    </>
  )
}

export function NewGroup() {
  const nav = useNavigate()
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<Contact[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const create = async () => {
    setBusy(true)
    setError('')
    try {
      nav(`/chats/${await createGroup(name.trim(), picked.map((p) => p.id))}`)
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }
  return (
    <>
      <header className="pane-head">
        <div className="pane-title">
          <Link className="icon-btn" to="/chats" aria-label="Back"><MdArrowBack /></Link>
          <h1>New group<small>{picked.length ? `${picked.length} selected` : 'Add people'}</small></h1>
        </div>
        <input className="input" style={{ marginTop: 8 }} autoFocus maxLength={60} aria-label="Group name" placeholder="Group name" value={name} onChange={(e) => setName(e.target.value)} />
      </header>
      <PickPeople picked={picked} setPicked={setPicked} />
      <div style={{ padding: 16 }}>
        {error && <Notice text={error} />}
        <button className="btn wide" disabled={!name.trim() || !picked.length || busy} onClick={() => void create()}>{busy ? <Spinner /> : 'Create group'}</button>
      </div>
    </>
  )
}
