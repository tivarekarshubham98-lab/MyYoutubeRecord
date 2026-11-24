import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { AlertTriangle, ArrowLeft, FileSpreadsheet, Image as ImageIcon, Mail, Pencil, Plus, Radio, Search, Trash2, Upload, Video, X } from 'lucide-react'
import type { Video as ChannelVideo } from './types'
import './broadcasting.css'

type Recipient = { id: string; name: string; email: string; department?: string }
type Mode = 'youtube' | 'image'
const initialClients: Recipient[] = [
  { id: 'c1', name: 'Aarav Mehta', email: 'aarav.mehta@example.com' }, { id: 'c2', name: 'Mira Shah', email: 'mira.shah@example.com' },
  { id: 'c3', name: 'Kabir Rao', email: 'kabir.rao@example.com' }, { id: 'c4', name: 'Ananya Iyer', email: 'ananya.iyer@example.com' },
  { id: 'c5', name: 'Rohan Kulkarni', email: 'rohan.kulkarni@example.com' },
]
const initialEmployees: Recipient[] = [
  { id: 'e1', name: 'Priya Nair', email: 'priya.nair@example.com', department: 'Marketing' }, { id: 'e2', name: 'Dev Patel', email: 'dev.patel@example.com', department: 'Engineering' },
  { id: 'e3', name: 'Ishita Das', email: 'ishita.das@example.com', department: 'Design' }, { id: 'e4', name: 'Arjun Menon', email: 'arjun.menon@example.com', department: 'Operations' },
  { id: 'e5', name: 'Neha Joshi', email: 'neha.joshi@example.com', department: 'Sales' },
]
const readList = (key: string, fallback: Recipient[]) => { try { const value = localStorage.getItem(key); return value ? JSON.parse(value) as Recipient[] : fallback } catch { return fallback } }

export default function Broadcasting({ onHome }: { onHome: () => void }) {
  const [tab, setTab] = useState<'Clients' | 'Employees'>('Clients')
  const [clients, setClients] = useState<Recipient[]>(() => readList('broadcasting-clients', initialClients))
  const [employees, setEmployees] = useState<Recipient[]>(() => readList('broadcasting-employees', initialEmployees))
  const [clientSelection, setClientSelection] = useState<string[]>([])
  const [employeeSelection, setEmployeeSelection] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [editor, setEditor] = useState<Recipient | null | false>(false)
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [department, setDepartment] = useState('')
  const [modal, setModal] = useState<Mode | null>(null); const [subject, setSubject] = useState(''); const [message, setMessage] = useState('')
  const [videos, setVideos] = useState<ChannelVideo[]>([]); const [videoSearch, setVideoSearch] = useState(''); const [videoId, setVideoId] = useState('')
  const [image, setImage] = useState(''); const [imageError, setImageError] = useState(''); const [feedback, setFeedback] = useState(''); const [confirm, setConfirm] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const [importing, setImporting] = useState(false)
  const selected = tab === 'Clients' ? clientSelection : employeeSelection
  const setSelected = tab === 'Clients' ? setClientSelection : setEmployeeSelection
  const recipients = tab === 'Clients' ? clients : employees
  const setRecipients = tab === 'Clients' ? setClients : setEmployees
  const filtered = useMemo(() => recipients.filter((r) => `${r.name} ${r.email} ${r.department || ''}`.toLowerCase().includes(query.toLowerCase())), [recipients, query])
  const selectedRecipients = recipients.filter((r) => selected.includes(r.id))
  const deleteSelectedRecipients = () => {
    const selectedIds = new Set(selected)
    const deletedCount = recipients.filter((recipient) => selectedIds.has(recipient.id)).length
    setRecipients(recipients.filter((recipient) => !selectedIds.has(recipient.id)))
    setSelected([])
    setDeleteConfirm(false)
    setFeedback(`${deletedCount} ${tab.toLowerCase()} ${deletedCount === 1 ? 'was' : 'were'} deleted.`)
  }
  const selectedVideo = videos.find((video) => video.id === videoId)
  const filteredVideos = videos.filter((video) => video.title.toLowerCase().includes(videoSearch.toLowerCase()))
  useEffect(() => { localStorage.setItem('broadcasting-clients', JSON.stringify(clients)) }, [clients])
  useEffect(() => { localStorage.setItem('broadcasting-employees', JSON.stringify(employees)) }, [employees])
  const openEditor = (recipient?: Recipient) => { setEditor(recipient || null); setName(recipient?.name || ''); setEmail(recipient?.email || ''); setDepartment(recipient?.department || '') }
  const saveRecipient = (event: FormEvent) => { event.preventDefault(); const normalized = email.trim().toLowerCase(); if (!name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return; if (recipients.some((r) => r.email.toLowerCase() === normalized && r.id !== (editor ? editor.id : ''))) { setFeedback('A recipient with that email already exists.'); return }
    const next = editor ? recipients.map((r) => r.id === editor.id ? { ...r, name: name.trim(), email: normalized, ...(tab === 'Employees' ? { department: department.trim() } : {}) } : r) : [...recipients, { id: crypto.randomUUID(), name: name.trim(), email: normalized, ...(tab === 'Employees' ? { department: department.trim() } : {}) }]
    setRecipients(next); setEditor(false); setFeedback('')
  }
  const importExcel = async (file?: File) => {
    if (!file) return
    setFeedback('')
    if (!/\.(xlsx|xlsm)$/i.test(file.name)) { setFeedback('Please choose an Excel workbook (.xlsx or .xlsm).'); return }
    setImporting(true)
    try {
      const { default: ExcelJS } = await import('exceljs')
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(await file.arrayBuffer())
      const sheet = workbook.worksheets[0]
      if (!sheet) throw new Error('The workbook does not contain a worksheet.')
      const normalizeHeader = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
      const headerRow = sheet.getRow(1)
      const headers = new Map<string, number>()
      headerRow.eachCell((cell, column) => headers.set(normalizeHeader(String(cell.text || cell.value || '')), column))
      const nameAliases = tab === 'Clients' ? ['clientname', 'name'] : ['employeename', 'name']
      const nameColumn = nameAliases.map(key => headers.get(key)).find(Boolean)
      const emailColumn = ['emailid', 'email', 'emailaddress'].map(key => headers.get(key)).find(Boolean)
      const departmentColumn = tab === 'Employees' ? headers.get('department') : undefined
      if (!nameColumn || !emailColumn || (tab === 'Employees' && !departmentColumn)) {
        throw new Error(tab === 'Clients' ? 'Required columns: Client Name (or Name) and Email ID.' : 'Required columns: Employee Name (or Name), Email ID, and Department.')
      }
      const imported: Recipient[] = []
      const seenEmails = new Set(recipients.map(r => r.email.trim().toLowerCase()))
      const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
      for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber++) {
        const row = sheet.getRow(rowNumber)
        const getValue = (column?: number) => column ? String(row.getCell(column).text || '').trim() : ''
        const recipientName = getValue(nameColumn)
        const recipientEmail = getValue(emailColumn).toLowerCase()
        const recipientDepartment = getValue(departmentColumn)
        if (!recipientName && !recipientEmail && !recipientDepartment) continue
        if (!recipientName || !emailPattern.test(recipientEmail) || seenEmails.has(recipientEmail)) continue
        seenEmails.add(recipientEmail)
        imported.push({ id: crypto.randomUUID(), name: recipientName, email: recipientEmail, ...(tab === 'Employees' ? { department: recipientDepartment } : {}) })
      }
      if (!imported.length) { setFeedback('No new valid recipients found. Check required columns, email addresses, and duplicates.'); return }
      setRecipients([...recipients, ...imported])
      setFeedback(`${imported.length} ${tab.toLowerCase()} imported. Extra Excel columns were ignored.`)
    } catch (reason) {
      setFeedback(reason instanceof Error ? reason.message : 'The Excel file could not be read. Please check the workbook and try again.')
    } finally { setImporting(false) }
  }
  const startBroadcast = async (mode: Mode) => { setModal(mode); setSubject(''); setMessage(''); setImage(''); setImageError(''); setVideoId(''); setFeedback('')
    if (mode === 'youtube') { try { const response = await fetch('/api/channel', { cache: 'no-store' }); const data = await response.json() as { videos?: ChannelVideo[] }; if (response.ok && data.videos?.length) setVideos(data.videos.filter(v => v.visibility === 'Public')) } catch { /* Use the visible demo list below. */ } }
  }
  const shownVideos = videos.length ? filteredVideos : [
    { id: 'demo1', title: 'A Fresh Start: Building Better Habits', thumbnail: 'https://img.youtube.com/vi/ysz5S6PUM-U/hqdefault.jpg', url: 'https://www.youtube.com/watch?v=ysz5S6PUM-U' },
    { id: 'demo2', title: 'Behind the Scenes: Our Creative Process', thumbnail: 'https://img.youtube.com/vi/jfKfPfyJRdk/hqdefault.jpg', url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk' },
    { id: 'demo3', title: 'Five Ideas to Try This Week', thumbnail: 'https://img.youtube.com/vi/LXb3EKWsInQ/hqdefault.jpg', url: 'https://www.youtube.com/watch?v=LXb3EKWsInQ' },
  ].filter(v => v.title.toLowerCase().includes(videoSearch.toLowerCase()))
  const selectedDemo = shownVideos.find((v) => v.id === videoId)
  const video = selectedVideo || selectedDemo
  useEffect(() => { if (modal === 'youtube' && video && !subject) setSubject(`Check out our latest YouTube video – ${video.title}`) }, [modal, video, subject])
  const useImage = (file?: File) => { if (!file) return; if (!file.type.startsWith('image/')) { setImageError('Choose an image file such as PNG, JPG, or WEBP.'); return } if (file.size > 8 * 1024 * 1024) { setImageError('The image must be 8 MB or smaller.'); return } setImageError(''); setImage(URL.createObjectURL(file)) }
  const send = () => { setConfirm(false); setFeedback('Email sending is not configured. Add an email provider integration to deliver this broadcast. No email was sent.'); }

  return <main className="app-shell"><header className="topbar"><a className="brand" href="#"><span className="brand-mark"><Radio size={16} /></span><span>Broadcasting<span className="brand-dot">.</span></span></a><button className="home-button" onClick={onHome}><ArrowLeft size={14} /> Platforms</button><span className="topbar-label">RECIPIENTS & EMAIL UPDATES</span></header>
    <section className="page-content broadcast-page"><div className="page-heading"><div><div className="eyebrow">YOUR WORKSPACE <span>/</span> PLATFORM</div><h1>Broadcasting<span className="title-period">.</span></h1><p className="subtitle">Manage recipients and prepare a video or image email update.</p></div><div className="broadcast-heading-actions"><label className={`button button-secondary ${importing ? 'is-importing' : ''}`}><FileSpreadsheet size={15} />{importing ? 'Importing…' : 'Import Excel'}<input type="file" accept=".xlsx,.xlsm" onChange={e => { void importExcel(e.target.files?.[0]); e.currentTarget.value = '' }} hidden disabled={importing} /></label><button className="button button-dark" onClick={() => openEditor()}><Plus size={15} /> Add {tab === 'Clients' ? 'Client' : 'Employee'}</button></div></div>
      <div className="broadcast-tabs" role="tablist"><button role="tab" aria-selected={tab === 'Clients'} className={tab === 'Clients' ? 'active' : ''} onClick={() => { setTab('Clients'); setQuery(''); setFeedback('') }}>Clients <span>{clients.length}</span></button><button role="tab" aria-selected={tab === 'Employees'} className={tab === 'Employees' ? 'active' : ''} onClick={() => { setTab('Employees'); setQuery(''); setFeedback('') }}>Employees <span>{employees.length}</span></button></div>
      {selected.length > 0 && <div className="broadcast-toolbar"><div><span className="broadcast-count">{selected.length}</span><span><strong>Selected recipients</strong><small>{selected.length} {selected.length === 1 ? 'person' : 'people'} selected for this {tab === 'Clients' ? 'client' : 'employee'} list</small></span></div><button className="button button-secondary" onClick={() => void startBroadcast('youtube')}><Video size={15} /> YouTube Video</button><button className="button button-secondary" onClick={() => void startBroadcast('image')}><ImageIcon size={15} /> Image</button><button className="button button-delete" onClick={() => setDeleteConfirm(true)}><Trash2 size={15} /> {selected.length === recipients.length ? `Delete all ${tab}` : `Delete selected (${selected.length})`}</button><button className="button button-clear" onClick={() => setSelected([])}>Clear selection</button></div>}
      {feedback && <div className="broadcast-feedback" role="status">{feedback}</div>}
      <section className="videos-section broadcast-list"><div className="section-heading"><div><div className="eyebrow">RECIPIENT DIRECTORY</div><h2>{tab} <span className="count-pill">{recipients.length}</span></h2><p>Select who should receive a broadcast.</p></div><label className="search-box"><Search size={16} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder={`Search ${tab.toLowerCase()}`} aria-label={`Search ${tab}`} />{query && <button onClick={() => setQuery('')} aria-label="Clear search">×</button>}</label></div>
        <div className="table-wrap"><table><thead><tr><th><input type="checkbox" aria-label={`Select all ${tab.toLowerCase()}`} checked={recipients.length > 0 && recipients.every(r => selected.includes(r.id))} onChange={e => setSelected(e.target.checked ? [...new Set([...selected, ...recipients.map(r => r.id)])] : selected.filter(id => !recipients.some(r => r.id === id)))} /></th><th>{tab === 'Clients' ? 'CLIENT NAME' : 'EMPLOYEE NAME'}</th><th>EMAIL ID</th>{tab === 'Employees' && <th>DEPARTMENT</th>}<th>ACTIONS</th></tr></thead><tbody>{filtered.map((r) => <tr key={r.id}><td><input type="checkbox" checked={selected.includes(r.id)} aria-label={`Select ${r.name}`} onChange={e => setSelected(e.target.checked ? [...selected, r.id] : selected.filter(id => id !== r.id))} /></td><td className="broadcast-person">{r.name}</td><td>{r.email}</td>{tab === 'Employees' && <td>{r.department}</td>}<td><button className="recipient-action recipient-edit" onClick={() => openEditor(r)} aria-label={`Edit ${r.name}`} title={`Edit ${r.name}`}><Pencil size={14} /></button><button className="recipient-action danger" onClick={() => { setRecipients(recipients.filter(x => x.id !== r.id)); setSelected(selected.filter(id => id !== r.id)) }} aria-label={`Delete ${r.name}`} title={`Delete ${r.name}`}><Trash2 size={14} /></button></td></tr>)}</tbody></table>{filtered.length === 0 && <div className="empty-state"><UsersIcon /><strong>{query ? 'No recipients match your search' : `No ${tab.toLowerCase()} yet`}</strong><span>{query ? 'Try a different name or email.' : 'Add a recipient to get started.'}</span></div>}</div>
        <div className="table-footer"><span>Showing <strong>{filtered.length}</strong> of <strong>{recipients.length}</strong> {tab.toLowerCase()}</span><span>{selected.length} selected · {recipients.length} total</span></div>
      </section>
    </section>

    {editor !== false && <div className="reset-overlay"><section className="reset-dialog" role="dialog" aria-modal="true" aria-labelledby="recipient-title"><div className="setup-eyebrow">RECIPIENT DETAILS</div><h2 id="recipient-title">{editor ? `Edit ${tab === 'Clients' ? 'client' : 'employee'}` : `Add ${tab === 'Clients' ? 'client' : 'employee'}`}</h2><form onSubmit={saveRecipient}><label className="setup-field"><span>{tab === 'Clients' ? 'Client name' : 'Employee name'}</span><input autoFocus required maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label><label className="setup-field"><span>Email ID</span><input type="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>{tab === 'Employees' && <label className="setup-field"><span>Department</span><input value={department} onChange={e => setDepartment(e.target.value)} /></label>}<div className="reset-actions"><button type="button" className="button button-secondary" onClick={() => setEditor(false)}>Cancel</button><button className="button button-dark" type="submit">Save</button></div></form></section></div>}
    {deleteConfirm && <div className="reset-overlay delete-overlay" onMouseDown={event => { if (event.target === event.currentTarget) setDeleteConfirm(false) }}><section className="reset-dialog delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-title" aria-describedby="delete-description"><div className="delete-icon"><AlertTriangle size={21} /></div><div className="setup-eyebrow">DELETE {tab.toUpperCase()}</div><h2 id="delete-title">Delete {selected.length === recipients.length ? 'all' : 'selected'} {tab.toLowerCase()}?</h2><p id="delete-description">This will permanently remove <strong>{selected.length === recipients.length ? `all ${recipients.length}` : selected.length} ${tab.toLowerCase()}</strong> from your list. You can’t undo this action.</p><div className="reset-actions"><button type="button" className="button button-secondary" onClick={() => setDeleteConfirm(false)}>Cancel</button><button type="button" className="button button-delete-confirm" onClick={deleteSelectedRecipients}><Trash2 size={15} /> Delete {selected.length === recipients.length ? 'all' : 'selected'}</button></div></section></div>}
    {modal && <div className="reset-overlay broadcast-overlay"><section className="reset-dialog broadcast-dialog" role="dialog" aria-modal="true" aria-labelledby="broadcast-title"><button className="broadcast-close" onClick={() => { setModal(null); setConfirm(false) }} aria-label="Close"><X size={18} /></button><div className="setup-eyebrow">EMAIL BROADCAST · {tab.toUpperCase()}</div><h2 id="broadcast-title">{modal === 'youtube' ? 'Share a YouTube video' : 'Send an image update'}</h2><p className="broadcast-modal-intro">Preparing for {selectedRecipients.length} selected {selectedRecipients.length === 1 ? 'recipient' : 'recipients'}.</p>
      <div className="broadcast-compose"><div className="broadcast-compose-fields"><label className="setup-field"><span>Broadcast subject</span><input value={subject} onChange={e => setSubject(e.target.value)} placeholder="Add an email subject" required /></label>
      {modal === 'youtube' ? <><label className="setup-field"><span>Select YouTube video</span><div className="video-search"><Search size={15} /><input value={videoSearch} onChange={e => setVideoSearch(e.target.value)} placeholder="Search videos" /></div></label><div className="broadcast-video-list">{shownVideos.map(v => <button type="button" key={v.id} className={`broadcast-video-option ${videoId === v.id ? 'selected' : ''}`} onClick={() => setVideoId(v.id)}><img src={v.thumbnail || ''} alt="" /><span>{v.title}</span></button>)}{shownVideos.length === 0 && <div className="broadcast-empty-videos">No videos found.</div>}</div></> : <div className="setup-field"><span>Upload image</span>{image ? <div className="upload-preview"><img src={image} alt="Uploaded broadcast" /><div><label className="button button-secondary"><Upload size={14} /> Replace<input type="file" accept="image/*" onChange={e => useImage(e.target.files?.[0])} hidden /></label><button type="button" className="button button-secondary" onClick={() => setImage('')}>Remove</button></div></div> : <label className="upload-drop"><Upload size={18} /><strong>Choose an image</strong><span>PNG, JPG or WEBP · up to 8 MB</span><input type="file" accept="image/*" onChange={e => useImage(e.target.files?.[0])} /></label>}{imageError && <span className="upload-error">{imageError}</span>}</div>}
      <label className="setup-field"><span>Optional message</span><textarea rows={3} value={message} onChange={e => setMessage(e.target.value)} placeholder="Add a personal note" /></label>
      </div><div className="broadcast-preview-column"><div className="broadcast-preview-label">EMAIL PREVIEW</div><article className="email-preview"><div className="email-preview-brand"><span className="brand-mark"><Radio size={14} /></span><strong>MyYoutubeRecord</strong></div><div className="email-preview-body"><p>Hello,</p>{message && <p>{message}</p>}{modal === 'youtube' ? video ? <><a href={video.url} target="_blank" rel="noreferrer" className="email-video-image"><img src={video.thumbnail || ''} alt={`Thumbnail for ${video.title}`} /></a><h3>{video.title}</h3><a className="email-watch-button" href={video.url} target="_blank" rel="noreferrer">Watch Video</a><a className="email-video-link" href={video.url} target="_blank" rel="noreferrer">{video.url}</a></> : <p className="email-placeholder">Choose a video to preview the email.</p> : image ? <img className="email-image" src={image} alt="Broadcast preview" /> : <p className="email-placeholder">Upload an image to preview the email.</p>}</div><div className="email-preview-footer">You’re receiving this update from MyYoutubeRecord.</div></article></div></div>
      {feedback && <div className="broadcast-feedback" role="alert">{feedback}</div>}<div className="broadcast-modal-actions"><span><Mail size={14} /> Recipients will be sent privately via BCC</span><button className="button button-dark" disabled={!subject.trim() || (modal === 'youtube' ? !video : !image)} onClick={() => setConfirm(true)}>Send Broadcast</button></div>
      {confirm && <div className="broadcast-confirm"><div><strong>Confirm broadcast</strong><button onClick={() => setConfirm(false)} aria-label="Close confirmation"><X size={15} /></button></div><p>Are you sure you want to send this broadcast to {selectedRecipients.length} {selectedRecipients.length === 1 ? 'recipient' : 'recipients'}?</p><div><button className="button button-secondary" onClick={() => setConfirm(false)}>Cancel</button><button className="button button-dark" onClick={send}>Confirm &amp; Send</button></div></div>}
    </section></div>}
  </main>
}

function UsersIcon() { return <Mail size={20} /> }
