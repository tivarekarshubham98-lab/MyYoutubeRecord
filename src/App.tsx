import { useCallback, useEffect, useMemo, useState } from 'react'
import type { DragEvent, FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Download, ExternalLink, Eye, Facebook, Folder, FolderPlus, Heart, Home, Instagram, MessageCircle, Pencil, Play, RefreshCw, Search, Sparkles, Tags as TagsIcon, Trash2, Users, Video as VideoIcon, Youtube, Radio } from 'lucide-react'
import FirstLaunchSetup from './FirstLaunchSetup'
import Broadcasting from './Broadcasting'
import type { DashboardData, Video } from './types'

const number = new Intl.NumberFormat('en-US')
const date = (value: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value))
const time = (value: string) => new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(value))
const localDayKey = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`

type SetupStatus = { configured: boolean; loggedOut?: boolean; channelName?: string; verifiedEmail?: string; issue?: string; requiresPasswordForReset?: boolean; canEditTags?: boolean; canViewRecentSubscribers?: boolean }
type RecentSubscriber = { channelId: string; title: string; thumbnail: string | null; subscribedAt: string | null }
type InstagramMedia = { id: string; caption: string; mediaType: string; thumbnail: string | null; permalink: string; publishedAt: string; views: number | null; likes: number | null; comments: number | null; tags: string[] }
type InstagramData = { account: { id: string; username: string; name: string; profilePicture: string | null; followers: number; following: number; mediaCount: number; biography: string }; media: InstagramMedia[]; refreshedAt: string }
type VideoGroup = { id: string; name: string; videoIds: string[]; tags: string[]; parentId?: string }
const ALL_VIDEOS_GROUP_ID = '__all_playlist_videos__'

export default function App() {
  const [platform, setPlatform] = useState<'home' | 'youtube' | 'instagram' | 'broadcasting'>('home')
  const [setup, setSetup] = useState<SetupStatus | null>(null)
  const [setupError, setSetupError] = useState('')

  const loadSetup = useCallback(async () => {
    setSetupError('')
    try {
      const response = await fetch('/api/setup/status', { cache: 'no-store' })
      if (!response.ok) throw new Error('The local setup service is unavailable.')
      setSetup(await response.json() as SetupStatus)
    } catch (reason) {
      setSetupError(reason instanceof Error ? reason.message : 'The local setup service is unavailable.')
    }
  }, [])

  useEffect(() => { void loadSetup() }, [loadSetup])

  if (platform === 'home') return <PlatformHome onSelect={setPlatform} />
  if (platform === 'broadcasting') return <Broadcasting onHome={() => setPlatform('home')} />
  if (platform === 'instagram') return <InstagramWorkspace onHome={() => setPlatform('home')} />
  if (!setup) return <main className="first-setup-page"><div className="first-setup-brand"><span className="brand-mark"><Youtube size={17} fill="currentColor" /></span><span>MyYoutubeRecord</span><button className="home-link" onClick={() => setPlatform('home')}><Home size={14} /> Platforms</button></div><section className="first-setup-card setup-status-card"><div className="setup-eyebrow">MY YOUTUBE RECORD</div><h1>{setupError ? 'Canâ€™t connect yet' : 'Starting your workspace'}</h1><p className="setup-intro">{setupError || 'Checking your one-time setup statusâ€¦'}</p>{setupError && <button className="setup-save-button" onClick={() => void loadSetup()}>Try again</button>}</section></main>
  if (!setup.configured) return <FirstLaunchSetup mode={setup.loggedOut ? 'login' : 'setup'} initialNotice={setup.issue} onBack={() => setPlatform('home')} onComplete={(channelName, verifiedEmail) => setSetup((previous) => ({ ...previous, configured: true, loggedOut: false, channelName, verifiedEmail }))} />
  return <Dashboard requiresPasswordForReset={setup.requiresPasswordForReset !== false} hasTagPermission={Boolean(setup.canEditTags)} onHome={() => setPlatform('home')} onLogout={() => setSetup((previous) => previous ? { ...previous, configured: false, loggedOut: true, canEditTags: false } : previous)} onReset={() => setSetup({ configured: false })} />
}

function PlatformHome({ onSelect }: { onSelect: (platform: 'home' | 'youtube' | 'instagram' | 'broadcasting') => void }) {
  return <main className="platform-home"><header className="platform-home-header"><a className="brand" href="#"><span className="brand-mark"><Youtube size={20} fill="currentColor" /></span><span>MyYoutubeRecord<span className="brand-dot">.</span></span></a><span>CREATOR ANALYTICS</span></header><section className="platform-home-content"><div className="eyebrow">YOUR SOCIAL WORKSPACE</div><h1>Choose a platform<span className="title-period">.</span></h1><p>Connect a channel to view its profile and analytics.</p><div className="platform-grid"><button className="platform-card youtube-platform" onClick={() => onSelect('youtube')}><span className="platform-icon"><Youtube size={26} fill="currentColor" /></span><strong>YouTube</strong><span>Channel analytics and video tags</span><span className="platform-open">Open dashboard <span>â†’</span></span></button><button className="platform-card instagram-platform" onClick={() => onSelect('instagram')}><span className="platform-icon"><Instagram size={26} /></span><strong>Instagram</strong><span>Profile, posts, followers and insights</span><span className="platform-open">Open dashboard <span>â†’</span></span></button><button className="platform-card broadcasting-platform" onClick={() => onSelect('broadcasting')}><span className="platform-icon"><Radio size={26} /></span><strong>Broadcasting</strong><span>Send video and image updates by email</span><span className="platform-open">Open broadcasting <span>â†’</span></span></button><div className="platform-card facebook-platform disabled-platform"><span className="platform-icon"><Facebook size={26} fill="currentColor" /></span><strong>Facebook</strong><span>Coming later</span><span className="platform-open">Not available yet</span></div></div></section><footer className="footer"><span>MADE FOR CREATORS</span><span>YOUTUBE Â· INSTAGRAM Â· FACEBOOK</span></footer></main>
}

function InstagramWorkspace({ onHome }: { onHome: () => void }) {
  const [configured, setConfigured] = useState(false)
  const [connected, setConnected] = useState(false)
  const [connectionAccount, setConnectionAccount] = useState<{ username: string; name: string; pageName: string } | null>(null)
  const [data, setData] = useState<InstagramData | null>(null)
  const [loading, setLoading] = useState(true)
  const [connecting, setConnecting] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState('')

  const loadData = useCallback(async (refresh = false) => {
    refresh ? setRefreshing(true) : setLoading(true)
    setError('')
    try {
      const response = await fetch('/api/instagram/data', { cache: 'no-store' })
      const result = await response.json() as InstagramData & { error?: string }
      if (!response.ok) throw new Error(result.error || 'Instagram data could not be loaded.')
      setData(result)
      setConnected(true)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Instagram data could not be loaded.')
    } finally { setLoading(false); setRefreshing(false) }
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        const response = await fetch('/api/instagram/status', { cache: 'no-store' })
        const status = await response.json() as { configured?: boolean; connected?: boolean; account?: { username: string; name: string; pageName: string } | null; error?: string }
        setConfigured(Boolean(status.configured))
        setConnected(Boolean(status.connected))
        setConnectionAccount(status.account || null)
        if (status.error) setError(status.error)
        setLoading(false)
      } catch { setError('The local Instagram service is unavailable.'); setLoading(false) }
    })()
  }, [loadData])

  const connect = async () => {
    setConnecting(true)
    setError('')
    try {
      const response = await fetch('/api/instagram/auth/start', { method: 'POST' })
      const result = await response.json() as { authorizationUrl?: string; error?: string }
      if (!response.ok || !result.authorizationUrl) throw new Error(result.error || 'Instagram sign-in could not be started.')
      window.open(result.authorizationUrl, '_blank', 'noopener,noreferrer')
      const deadline = Date.now() + 10 * 60_000
      while (Date.now() < deadline) {
        await new Promise((resolve) => window.setTimeout(resolve, 1200))
        const statusResponse = await fetch('/api/instagram/status', { cache: 'no-store' })
        const status = await statusResponse.json() as { connected?: boolean; account?: { username: string; name: string; pageName: string } | null; error?: string }
        if (status.connected) { setConnected(true); setConnectionAccount(status.account || null); return }
        if (status.error) throw new Error(status.error)
      }
      throw new Error('Instagram sign-in timed out. Please try again.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Instagram sign-in failed.')
    } finally { setConnecting(false) }
  }

  const disconnect = async () => {
    try { await fetch('/api/instagram/logout', { method: 'POST' }) } catch { /* The local token is still cleared on the next app start if logout reaches the server. */ }
    setConnected(false)
    setConnectionAccount(null)
    setData(null)
    setError('')
  }

  const exportExcel = async () => {
    if (!data) return
    setExporting(true)
    try {
      const { default: ExcelJS } = await import('exceljs')
      const workbook = new ExcelJS.Workbook()
      workbook.creator = 'Channel analytics'
      const sheet = workbook.addWorksheet('Summary')
      const exportedAt = new Date()
      const exportDay = localDayKey(exportedAt)
      const hashtags = [...new Set(data.media.flatMap((media) => media.tags))]
      const tagLines = Array.from({ length: Math.ceil(hashtags.length / 5) }, (_, index) => hashtags.slice(index * 5, index * 5 + 5).join(', '))
      const tagText = tagLines.join('\n').slice(0, 32_767)
      const average = (key: 'views' | 'likes') => {
        const available = data.media.filter((media) => media[key] !== null)
        return available.length ? Math.round(available.reduce((sum, media) => sum + (media[key] ?? 0), 0) / available.length) : null
      }
      const historyKey = `instagram-export-history:${data.account.id}`
      type Snapshot = { exportDate: string; exportDay?: string; videos: number; views: number | null; averageLikes: number | null; followers?: number | null; followerGrowth?: number | null; tags: string }
      let history: Snapshot[] = []
      try {
        const saved = localStorage.getItem(historyKey)
        if (saved) history = JSON.parse(saved) as Snapshot[]
        if (!Array.isArray(history)) history = []
      } catch { history = [] }
      const byDay = new Map<string, Snapshot>()
      for (const snapshot of history) {
        const previousDate = new Date(snapshot.exportDate)
        if (Number.isNaN(previousDate.getTime())) continue
        const day = snapshot.exportDay || localDayKey(previousDate)
        byDay.set(day, { ...snapshot, exportDay: day })
      }
      history = [...byDay.values()].sort((left, right) => (left.exportDay || '').localeCompare(right.exportDay || ''))
      const previousSnapshot = [...history].reverse().find((snapshot) => (snapshot.exportDay || '') < exportDay)
      const current: Snapshot = {
        exportDate: exportedAt.toISOString(), exportDay, videos: data.account.mediaCount, views: average('views'), averageLikes: average('likes'),
        followers: data.account.followers, followerGrowth: previousSnapshot?.followers == null ? null : data.account.followers - previousSnapshot.followers, tags: tagText,
      }
      const sameDayIndex = history.findIndex((snapshot) => snapshot.exportDay === exportDay)
      if (sameDayIndex >= 0) history[sameDayIndex] = current
      else history.push(current)
      sheet.columns = [
        { header: 'Export Date', key: 'exportDate', width: 16 }, { header: 'Videos', key: 'videos', width: 14 },
        { header: 'Average Views', key: 'views', width: 18 }, { header: 'Average Likes', key: 'averageLikes', width: 18 },
        { header: 'Followers Growth', key: 'followerGrowth', width: 20 }, { header: 'Tag', key: 'tags', width: 56 },
      ]
      history.forEach((snapshot) => {
        const row = sheet.addRow({ ...snapshot, exportDate: new Date(snapshot.exportDate), followerGrowth: snapshot.followerGrowth ?? '' })
        row.eachCell((cell) => { cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true } })
        row.height = Math.min(409, Math.max(24, ((snapshot.tags.match(/\n/g)?.length ?? 0) + 1) * 18))
      })
      sheet.getColumn('exportDate').numFmt = 'mmm d, yyyy'
      sheet.getRow(1).eachCell((cell) => { cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF252B2A' } }; cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true } })
      sheet.getRow(1).height = 28
      const bytes = await workbook.xlsx.writeBuffer()
      localStorage.setItem(historyKey, JSON.stringify(history))
      const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = `${data.account.username.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-instagram.xlsx`
      link.click()
      URL.revokeObjectURL(link.href)
    } catch { setError('The Instagram Excel file could not be created. Please try again.') }
    finally { setExporting(false) }
  }

  const average = (key: 'views' | 'likes') => {
    const available = data?.media.filter((media) => media[key] !== null) ?? []
    return available.length ? number.format(Math.round(available.reduce((sum, media) => sum + (media[key] ?? 0), 0) / available.length)) : 'N/A'
  }

  if (!loading) return <main className="app-shell instagram-shell"><header className="topbar"><a className="brand" href="#"><span className="instagram-brand-mark"><Instagram size={18} /></span><span>Instagram<span className="brand-dot">.</span></span></a><button className="home-button" onClick={onHome}><Home size={14} /> Platforms</button><span className="topbar-label">INSTAGRAM CONNECTION</span><div className="topbar-right">{connected && <button className="channel-reset-button" onClick={() => void disconnect()}>Disconnect Instagram</button>}</div></header><section className="page-content"><div className="page-heading"><div><div className="eyebrow">YOUR INSTAGRAM <span> / </span> CONNECTION</div><h1>Instagram account<span className="title-period">.</span></h1><p className="subtitle">Connect a Business account to MyYoutubeRecord.</p></div></div>
    {connected ? <section className="instagram-connect-card"><div className="instagram-connect-icon"><Instagram size={28} /></div><h2>Instagram connected</h2><p>{connectionAccount?.name || 'Instagram Business account'}{connectionAccount?.username ? ` Â· @${connectionAccount.username}` : ''}</p>{connectionAccount?.pageName && <small>Connected through Facebook Page: {connectionAccount.pageName}</small>}<button className="instagram-login-button" onClick={() => void disconnect()}>Disconnect Instagram</button></section> : <section className="instagram-connect-card"><div className="instagram-connect-icon"><Instagram size={28} /></div><h2>Connect Instagram</h2><p>Sign in with Facebook Login for Business and select the Instagram Business account to connect.</p>{!configured && <div className="setup-error" role="status">Meta login settings are incomplete. Check the four INSTAGRAM_* settings in the app .env file, then restart.</div>}{error && <div className="setup-error" role="alert">{error}</div>}<button className="instagram-login-button" onClick={() => void connect()} disabled={!configured || connecting}>{connecting ? 'Waiting for Metaâ€¦' : 'Continue with Meta'}</button>{configured && <small>Meta will open in your browser for account authorization.</small>}</section>}
    <footer className="footer"><span>MADE FOR CREATORS</span><span>INSTAGRAM BUSINESS CONNECTION</span></footer></section></main>

  return <main className="app-shell instagram-shell"><header className="topbar"><a className="brand" href="#"><span className="instagram-brand-mark"><Instagram size={18} /></span><span>Instagram<span className="brand-dot">.</span></span></a><button className="home-button" onClick={onHome}><Home size={14} /> Platforms</button><span className="topbar-label">INSTAGRAM ANALYTICS</span><div className="topbar-right">{connected && <button className="channel-reset-button" onClick={() => void disconnect()}>Disconnect Instagram</button>}</div></header><section className="page-content"><div className="page-heading"><div><div className="eyebrow">YOUR INSTAGRAM <span> / </span> OVERVIEW</div><h1>Instagram analytics<span className="title-period">.</span></h1><p className="subtitle">Profile, posts, followers and insights.</p></div>{connected && data && <div className="heading-actions"><button className="button button-secondary" onClick={() => void exportExcel()} disabled={exporting}><Download size={16} />{exporting ? 'Preparingâ€¦' : 'Export Excel'}</button><button className={`button button-dark ${refreshing ? 'is-refreshing' : ''}`} onClick={() => void loadData(true)} disabled={refreshing}><RefreshCw size={15} className={refreshing ? 'spin' : ''} />{refreshing ? 'Refreshing' : 'Refresh data'}</button></div>}</div>
    {loading ? <div className="loading-panel"><span className="loader" /><div><strong>Loading Instagram</strong><p>Connecting to your profile and recent postsâ€¦</p></div></div> : !connected ? <section className="instagram-connect-card"><div className="instagram-connect-icon"><Instagram size={28} /></div><h2>Connect Instagram</h2><p>Use an Instagram Business or Creator account to load profile analytics and posts. Personal accounts are not supported by Metaâ€™s official API.</p>{!configured && <div className="setup-error" role="status">Meta App ID and Secret are not configured yet. Add them to the app .env file and restart.</div>}{error && <div className="setup-error" role="alert">{error}</div>}<button className="instagram-login-button" onClick={() => void connect()} disabled={!configured || connecting}>{connecting ? 'Waiting for Instagramâ€¦' : 'Continue with Instagram'}</button>{configured && <small>Instagram will open in your browser for permission.</small>}</section> : data ? <>
      {error && <div className="inline-error">{error}</div>}<section className="channel-card"><div className="channel-avatar instagram-avatar">{data.account.profilePicture ? <img src={data.account.profilePicture} alt="" /> : <Instagram size={20} />}</div><div className="channel-info"><div className="channel-name-row"><h2>{data.account.name}</h2><a href={`https://www.instagram.com/${data.account.username}/`} target="_blank" rel="noreferrer" aria-label="Open Instagram profile"><ExternalLink size={14} /></a></div><div className="channel-meta"><span>@{data.account.username}</span><i /><span>{number.format(data.account.followers)} followers</span><i /><span>{number.format(data.account.following)} following</span></div></div><div className="channel-updated"><span className="updated-label">LAST SYNCED</span><strong>{date(data.refreshedAt)} Â· {time(data.refreshedAt)}</strong></div></section>
      <section className="metrics-grid">{[
        { label: 'Followers', value: number.format(data.account.followers), icon: Users, color: 'lime' },
        { label: 'Posts', value: number.format(data.account.mediaCount), icon: Instagram, color: 'rose' },
        { label: 'Average views', value: average('views'), icon: Eye, color: 'violet' },
        { label: 'Average likes', value: average('likes'), icon: Heart, color: 'amber' },
      ].map(({ label, value, icon: Icon, color }, index) => <article className="metric-card" key={label} style={{ animationDelay: `${index * 60}ms` }}><div className={`metric-icon ${color}`}><Icon size={17} /></div><div className="metric-copy"><span>{label}</span><strong>{value}</strong></div><span className="metric-index">0{index + 1}</span></article>)}</section>
      <section className="videos-section"><div className="section-heading"><div><div className="eyebrow">CONTENT LIBRARY</div><h2>Recent posts <span className="count-pill">{number.format(data.media.length)}</span></h2><p>Latest Instagram posts and Reels available through Meta.</p></div></div><div className="table-wrap"><table><thead><tr><th className="title-column">POST</th><th>PUBLISHED</th><th>VIEWS</th><th>LIKES</th><th>COMMENTS</th><th>TYPE</th></tr></thead><tbody>{data.media.map((media) => <tr key={media.id}><td className="video-cell"><a className="video-thumb" href={media.permalink} target="_blank" rel="noreferrer">{media.thumbnail ? <img src={media.thumbnail} alt="" loading="lazy" /> : <span><Instagram size={15} /></span>}</a><a className="video-title" href={media.permalink} target="_blank" rel="noreferrer" title={media.caption}>{media.caption || 'Instagram post'}</a></td><td className="date-cell">{date(media.publishedAt)}</td><td className="number-cell">{media.views == null ? <span className="na">N/A</span> : number.format(media.views)}</td><td className="number-cell">{media.likes == null ? <span className="na">N/A</span> : number.format(media.likes)}</td><td className="number-cell">{media.comments == null ? <span className="na">N/A</span> : number.format(media.comments)}</td><td>{media.mediaType}</td></tr>)}</tbody></table>{data.media.length === 0 && <div className="empty-state"><Instagram size={20} /><strong>No posts returned</strong><span>Meta did not return recent media for this profile.</span></div>}</div><div className="table-footer"><span>Showing latest <strong>{number.format(data.media.length)}</strong> posts</span><span className="data-note">Instagram API Â· refreshed {time(data.refreshedAt)}</span></div></section>
    </> : <div className="error-panel"><span className="error-icon">!</span><div><strong>Instagram could not load</strong><p>{error || 'Check your connection and try again.'}</p><button onClick={() => void loadData()}>Try again <span>â†’</span></button></div></div>}<footer className="footer"><span>MADE FOR CREATORS</span><span>INSTAGRAM API <i /> LIVE SYNC</span></footer></section></main>
}

function Dashboard({ onReset, onLogout, onHome, requiresPasswordForReset, hasTagPermission }: { onReset: () => void; onLogout: () => void; onHome: () => void; requiresPasswordForReset: boolean; hasTagPermission: boolean }) {
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [selectedVideoIds, setSelectedVideoIds] = useState<string[]>([])
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([])
  const [magicSelectorOpen, setMagicSelectorOpen] = useState(false)
  const [magicSelectorQuery, setMagicSelectorQuery] = useState('')
  const [groups, setGroups] = useState<VideoGroup[]>([])
  const [showGroupDialog, setShowGroupDialog] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null)
  const [groupNameDraft, setGroupNameDraft] = useState('')
  const [deleteConfirmGroupId, setDeleteConfirmGroupId] = useState<string | null>(null)
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null)
  const [showGroupTagEditor, setShowGroupTagEditor] = useState(false)
  const [addingVideosToGroup, setAddingVideosToGroup] = useState(false)
  const [showResetDialog, setShowResetDialog] = useState(false)
  const [resetPassword, setResetPassword] = useState('')
  const [resetConfirmation, setResetConfirmation] = useState('')
  const [resetError, setResetError] = useState('')
  const [resetting, setResetting] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [resetGoogleVerified, setResetGoogleVerified] = useState(false)
  const [resetGoogleBusy, setResetGoogleBusy] = useState(false)
  const [showTagManager, setShowTagManager] = useState(false)
  const [tagCommonInput, setTagCommonInput] = useState('')
  const [tagBusy, setTagBusy] = useState(false)
  const [tagGoogleReady, setTagGoogleReady] = useState(hasTagPermission)
  const [tagMessage, setTagMessage] = useState('')
  const [tagError, setTagError] = useState('')
  const [subscribersOpen, setSubscribersOpen] = useState(false)
  const [subscribersLoading, setSubscribersLoading] = useState(false)
  const [subscribers, setSubscribers] = useState<RecentSubscriber[]>([])
  const [subscribersError, setSubscribersError] = useState('')

  const connectGoogleForReset = async () => {
    setResetError('')
    setResetGoogleBusy(true)
    try {
      const response = await fetch('/api/setup/google/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ purpose: 'reset' }) })
      const result = await response.json() as { authorizationUrl?: string; error?: string }
      if (!response.ok || !result.authorizationUrl) throw new Error(result.error || 'Google sign-in could not be started.')
      window.open(result.authorizationUrl, '_blank', 'noopener,noreferrer')
      const deadline = Date.now() + 10 * 60_000
      while (Date.now() < deadline) {
        await new Promise((resolve) => window.setTimeout(resolve, 1200))
        const statusResponse = await fetch('/api/setup/google/status', { cache: 'no-store' })
        const state = await statusResponse.json() as { status: string; error?: string }
        if (state.status === 'verified') { setResetGoogleVerified(true); return }
        if (state.status === 'error') throw new Error(state.error || 'Google verification failed.')
      }
      throw new Error('Google verification timed out. Please try again.')
    } catch (reason) {
      setResetError(reason instanceof Error ? reason.message : 'Google verification failed.')
    } finally { setResetGoogleBusy(false) }
  }

  const logout = async () => {
    setLogoutError('')
    setLoggingOut(true)
    try {
      const response = await fetch('/api/setup/logout', { method: 'POST' })
      const result = await response.json() as { error?: string }
      if (!response.ok) throw new Error(result.error || 'Logout could not be completed.')
      onLogout()
    } catch (reason) {
      setLogoutError(reason instanceof Error ? reason.message : 'Logout could not be completed. Please try again.')
    } finally { setLoggingOut(false) }
  }

  const resetSetup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setResetError('')
    setResetting(true)
    try {
      const response = await fetch('/api/setup/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(requiresPasswordForReset ? { password: resetPassword } : {}), confirmation: resetConfirmation }),
      })
      const result = await response.json() as { error?: string }
      if (!response.ok) throw new Error(result.error || 'The saved setup could not be reset.')
      onReset()
    } catch (reason) {
      setResetError(reason instanceof Error ? reason.message : 'The saved setup could not be reset.')
    } finally {
      setResetting(false)
    }
  }

  const load = useCallback(async (refresh = false) => {
    refresh ? setRefreshing(true) : setLoading(true)
    setError('')
    try {
      const response = await fetch('/api/channel')
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Unable to load channel data.')
      setData(result as DashboardData)
    } catch (reason) {
      if (reason instanceof TypeError && reason.message === 'Failed to fetch') {
        setError('Cannot reach the dashboard backend. Start the app with â€œnpm run devâ€ from the project folder, then try again.')
      } else {
        setError(reason instanceof Error ? reason.message : 'Unable to load channel data.')
      }
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (!data?.channel.id) return
    try {
      const saved = localStorage.getItem(`myyoutube-video-groups:${data.channel.id}`)
      const parsed = saved ? JSON.parse(saved) as VideoGroup[] : []
      setGroups(Array.isArray(parsed) ? parsed : [])
    } catch { setGroups([]) }
    setSelectedVideoIds([])
    setActiveGroupId(null)
  }, [data?.channel.id])

  const saveGroups = (next: VideoGroup[]) => {
    setGroups(next)
    if (data) localStorage.setItem(`myyoutube-video-groups:${data.channel.id}`, JSON.stringify(next))
  }

  const createVideoGroup = () => {
    const name = newGroupName.trim()
    if (!name) return
    if (groups.some((group) => group.name.toLocaleLowerCase() === name.toLocaleLowerCase())) { setError('A group with that name already exists.'); return }
    saveGroups([...groups, { id: crypto.randomUUID(), name, videoIds: [...selectedVideoIds], tags: [] }])
    setNewGroupName('')
    setShowGroupDialog(false)
    setSelectedVideoIds([])
  }

  const saveGroupName = () => {
    const group = groups.find((item) => item.id === editingGroupId)
    const name = groupNameDraft.trim()
    if (!group || !name) return
    if (groups.some((item) => item.id !== group.id && item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) { setError('A group with that name already exists.'); return }
    saveGroups(groups.map((item) => item.id === group.id ? { ...item, name } : item))
    setEditingGroupId(null)
    setGroupNameDraft('')
  }

  const deleteGroup = (group: VideoGroup) => {
    if (group.tags.length > 0 || groups.some((item) => item.parentId === group.id)) { setDeleteConfirmGroupId(group.id); return }
    saveGroups(groups.filter((item) => item.id !== group.id).map((item) => item.parentId === group.id ? { ...item, parentId: group.parentId } : item))
  }

  const confirmDeleteGroup = () => {
    if (!deleteConfirmGroupId) return
    const deletedGroup = groups.find((group) => group.id === deleteConfirmGroupId)
    saveGroups(groups.filter((group) => group.id !== deleteConfirmGroupId).map((group) => group.parentId === deleteConfirmGroupId ? { ...group, parentId: deletedGroup?.parentId } : group))
    if (activeGroupId === deleteConfirmGroupId) setActiveGroupId(null)
    setDeleteConfirmGroupId(null)
  }

  const addSelectedVideosToGroup = () => {
    if (!activeGroupId || !selectedVideoIds.length) return
    saveGroups(groups.map((group) => group.id === activeGroupId ? { ...group, videoIds: [...new Set([...group.videoIds, ...selectedVideoIds])] } : group))
    setSelectedVideoIds([])
    setAddingVideosToGroup(false)
  }

  const moveVideosToGroup = (targetGroupId: string, videoIds: string[]) => {
    if (!videoIds.length) return
    saveGroups(groups.map((group) => group.id === targetGroupId
      ? { ...group, videoIds: [...new Set([...group.videoIds, ...videoIds])] }
      : { ...group, videoIds: group.videoIds.filter((id) => !videoIds.includes(id)) }))
    setSelectedVideoIds([])
  }

  const isGroupNestedWithin = (groupId: string, ancestorId: string): boolean => {
    let parentId = groups.find((group) => group.id === groupId)?.parentId
    while (parentId) {
      if (parentId === ancestorId) return true
      parentId = groups.find((group) => group.id === parentId)?.parentId
    }
    return false
  }

  const moveGroupsToGroup = (targetGroupId: string, groupIds: string[]) => {
    if (groupIds.includes(targetGroupId) || groupIds.some((id) => isGroupNestedWithin(targetGroupId, id))) {
      setTagError('A group cannot be moved inside itself or one of its nested groups.')
      return
    }
    saveGroups(groups.map((group) => groupIds.includes(group.id) ? { ...group, parentId: targetGroupId } : group))
    setSelectedGroupIds([])
    setActiveGroupId(targetGroupId)
    setShowGroupTagEditor(false)
    setTagCommonInput(groups.find((group) => group.id === targetGroupId)?.tags.join(', ') ?? '')
  }

  const startGroupDrag = (event: DragEvent, groupId: string) => {
    const ids = selectedGroupIds.includes(groupId) ? selectedGroupIds : [groupId]
    event.dataTransfer.setData('text/plain', JSON.stringify({ type: 'groups', ids }))
    event.dataTransfer.effectAllowed = 'move'
  }

  const handleGroupDrop = (event: DragEvent, groupId: string) => {
    event.preventDefault()
    try {
      const payload = JSON.parse(event.dataTransfer.getData('text/plain')) as { type?: string; ids?: string[] }
      if (payload.type === 'groups' && payload.ids) moveGroupsToGroup(groupId, payload.ids)
      else if (payload.type === 'videos' && payload.ids) {
        moveVideosToGroup(groupId, payload.ids)
        setActiveGroupId(groupId)
        setShowGroupTagEditor(false)
        setTagCommonInput(groups.find((group) => group.id === groupId)?.tags.join(', ') ?? '')
      }
    } catch { /* Ignore non-playlist drops. */ }
  }

  const connectForTags = async () => {
    setTagError('')
    setTagMessage('')
    setTagBusy(true)
    try {
      const response = await fetch('/api/setup/google/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ purpose: 'tags' }) })
      const result = await response.json() as { authorizationUrl?: string; error?: string }
      if (!response.ok || !result.authorizationUrl) throw new Error(result.error || 'Google permission could not be requested.')
      window.open(result.authorizationUrl, '_blank', 'noopener,noreferrer')
      const deadline = Date.now() + 10 * 60_000
      while (Date.now() < deadline) {
        await new Promise((resolve) => window.setTimeout(resolve, 1200))
        const statusResponse = await fetch('/api/setup/google/status', { cache: 'no-store' })
        const state = await statusResponse.json() as { status: string; error?: string }
        if (state.status === 'verified') { setTagGoogleReady(true); setTagMessage('Google tag editing permission is ready.'); return }
        if (state.status === 'error') throw new Error(state.error || 'Google permission was not granted.')
      }
      throw new Error('Google permission request timed out. Please try again.')
    } catch (reason) {
      setTagError(reason instanceof Error ? reason.message : 'Google permission could not be granted.')
    } finally { setTagBusy(false) }
  }

  const updateVideoTags = async (requestBody: { applyToAll?: boolean; tags?: string[]; operations?: { videoId: string; tags: string[]; mode: 'replace' | 'append' }[] }) => {
    setTagError('')
    setTagMessage('')
    if (!tagGoogleReady) { setTagError('Connect Google and grant YouTube editing permission first.'); return }
    setTagBusy(true)
    try {
      const response = await fetch('/api/videos/tags', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(requestBody) })
      const result = await response.json() as { ok?: boolean; updated?: number; error?: string }
      if (!response.ok) {
        if (response.status === 403) setTagGoogleReady(false)
        throw new Error(`${result.error || 'YouTube tags could not be updated.'}${result.updated ? ` Updated ${result.updated} videos before the error.` : ''}`)
      }
      if (requestBody.applyToAll && requestBody.tags && data) {
        try { localStorage.setItem(`myyoutube-common-tags:${data.channel.id}`, JSON.stringify([...new Set(requestBody.tags.map((tag) => tag.trim()).filter(Boolean))])) } catch { /* YouTube update already succeeded. */ }
      }
      setTagGoogleReady(true)
      setTagMessage(`Tags updated on ${result.updated || 0} video${result.updated === 1 ? '' : 's'}. They should now appear in YouTube Studio.`)
      await load(true)
    } catch (reason) {
      setTagError(reason instanceof Error ? reason.message : 'YouTube tags could not be updated.')
    } finally { setTagBusy(false) }
  }

  const applyGroupTags = async () => {
    const tags = [...new Set(tagCommonInput.split(',').map((tag) => tag.trim()).filter(Boolean))]
    const group = groups.find((item) => item.id === activeGroupId)
    if (!group || !group.videoIds.length) { setTagError('This group has no videos.'); return }
    if (!tags.length) { setTagError('Enter at least one group tag.'); return }
    if (!window.confirm(`Replace existing YouTube tags on ${group.videoIds.length} videos in "${group.name}"?`)) return
    await updateVideoTags({ operations: group.videoIds.map((videoId) => ({ videoId, tags, mode: 'replace' })) })
    saveGroups(groups.map((item) => item.id === group.id ? { ...item, tags } : item))
  }

  const openRecentSubscribers = async () => {
    if (subscribersOpen) { setSubscribersOpen(false); return }
    setSubscribersOpen(true)
    setSubscribersError('')
    setSubscribersLoading(true)
    try {
      let response = await fetch('/api/subscribers/recent', { cache: 'no-store' })
      if (response.status === 403) {
        const authResponse = await fetch('/api/setup/google/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ purpose: 'subscribers' }) })
        const authResult = await authResponse.json() as { authorizationUrl?: string; error?: string }
        if (!authResponse.ok || !authResult.authorizationUrl) throw new Error(authResult.error || 'Google permission could not be requested.')
        window.open(authResult.authorizationUrl, '_blank', 'noopener,noreferrer')
        const deadline = Date.now() + 10 * 60_000
        let verified = false
        while (Date.now() < deadline) {
          await new Promise((resolve) => window.setTimeout(resolve, 1200))
          const statusResponse = await fetch('/api/setup/google/status', { cache: 'no-store' })
          const status = await statusResponse.json() as { status: string; error?: string }
          if (status.status === 'verified') { verified = true; break }
          if (status.status === 'error') throw new Error(status.error || 'Google permission was not granted.')
        }
        if (!verified) throw new Error('Google permission request timed out. Please try again.')
        response = await fetch('/api/subscribers/recent', { cache: 'no-store' })
      }
      const result = await response.json() as { subscribers?: RecentSubscriber[]; error?: string }
      if (!response.ok) throw new Error(result.error || 'Recent subscribers could not be loaded.')
      setSubscribers(result.subscribers || [])
    } catch (reason) {
      setSubscribersError(reason instanceof Error ? reason.message : 'Recent subscribers could not be loaded.')
    } finally { setSubscribersLoading(false) }
  }

  const videos = useMemo(() => (data?.videos ?? []).filter((video) => video.title.toLowerCase().includes(query.toLowerCase())), [data, query])
  const activeGroup = groups.find((group) => group.id === activeGroupId)
  const activeGroupHasChildren = Boolean(activeGroupId && groups.some((group) => group.parentId === activeGroupId))
  useEffect(() => {
    const needle = magicSelectorQuery.trim().toLocaleLowerCase()
    if (!needle || !data) { if (!needle) setSelectedVideoIds([]); return }
    setSelectedVideoIds(data.videos.filter((video) => video.title.toLocaleLowerCase().includes(needle)).map((video) => video.id))
  }, [magicSelectorQuery, data])
  const totals = useMemo(() => (data?.videos ?? []).reduce((sum, item) => ({
    views: sum.views + (item.views ?? 0), likes: sum.likes + (item.likes ?? 0), comments: sum.comments + (item.comments ?? 0),
  }), { views: 0, likes: 0, comments: 0 }), [data])

  const exportExcel = async () => {
    if (!data) return
    setExporting(true)
    try {
      const { default: ExcelJS } = await import('exceljs')
      const workbook = new ExcelJS.Workbook()
      workbook.creator = 'Channel analytics'
      workbook.created = new Date()
      const playlistSheet = workbook.addWorksheet('Playlist Report')
      const exportedAt = new Date()
      playlistSheet.columns = [
        { header: 'Date', key: 'date', width: 15 },
        { header: 'Playlist Name', key: 'playlistName', width: 30 },
        { header: 'Topic', key: 'topic', width: 52 },
        { header: 'Videos', key: 'videos', width: 14 },
        { header: 'Average view', key: 'averageViews', width: 20 },
        { header: 'Average Like', key: 'averageLikes', width: 20 },
        { header: 'Average Subscriber', key: 'averageSubscribers', width: 23 },
        { header: 'Tags', key: 'tags', width: 48 },
      ]
      const reportGroups: VideoGroup[] = groups.length ? groups : [{ id: '__all_videos__', name: 'All videos', videoIds: data.videos.map((video) => video.id), tags: [] }]
      const childGroups = (group: VideoGroup) => reportGroups.filter((candidate) => candidate.parentId === group.id)
      const directVideos = (group: VideoGroup) => group.videoIds.map((id) => data.videos.find((video) => video.id === id)).filter((video): video is Video => Boolean(video))
      const reportEntries: { playlistName: string; topic: string; group: VideoGroup; videos: Video[] }[] = []
      const visitedGroups = new Set<string>()
      const addPlaylistEntries = (root: VideoGroup, group: VideoGroup, topicPath: string) => {
        if (visitedGroups.has(group.id)) return
        visitedGroups.add(group.id)
        const children = childGroups(group)
        const videos = directVideos(group)
        const topic = topicPath ? `${topicPath}${group.id === root.id ? '' : ` / ${group.name}`}` : group.id === root.id ? '' : group.name
        if (videos.length || children.length === 0) reportEntries.push({ playlistName: root.name, topic, group, videos })
        for (const child of children) addPlaylistEntries(root, child, topic)
      }
      const roots = reportGroups.filter((group) => !group.parentId || !reportGroups.some((candidate) => candidate.id === group.parentId))
      for (const root of roots) addPlaylistEntries(root, root, '')
      let playlistStartRow = playlistSheet.rowCount + 1
      let currentPlaylist = ''
      const playlistStats = new Map<string, { videoCount: number; averageViews: number | null; averageLikes: number | null }>()
      for (const playlistName of new Set(reportEntries.map((entry) => entry.playlistName))) {
        const playlistVideos = [...new Map(reportEntries.filter((entry) => entry.playlistName === playlistName).flatMap((entry) => entry.videos).map((video) => [video.id, video])).values()]
        const validViews = playlistVideos.filter((video) => video.views !== null)
        const validLikes = playlistVideos.filter((video) => video.likes !== null)
        playlistStats.set(playlistName, {
          videoCount: playlistVideos.length,
          averageViews: validViews.length ? Math.round(validViews.reduce((sum, video) => sum + (video.views ?? 0), 0) / validViews.length) : null,
          averageLikes: validLikes.length ? Math.round(validLikes.reduce((sum, video) => sum + (video.likes ?? 0), 0) / validLikes.length) : null,
        })
      }
      for (const entry of reportEntries) {
        if (currentPlaylist && entry.playlistName !== currentPlaylist) {
          const previousEndRow = playlistSheet.rowCount
          if (previousEndRow > playlistStartRow) for (const column of [2, 4, 5, 6, 7]) playlistSheet.mergeCells(playlistStartRow, column, previousEndRow, column)
          playlistStartRow = previousEndRow + 1
        }
        currentPlaylist = entry.playlistName
        const stats = playlistStats.get(entry.playlistName)!
        const playlistTags = [...new Set([...(entry.group.tags ?? []), ...entry.videos.flatMap((video) => video.tags ?? [])].map((tag) => tag.trim()).filter(Boolean))].join(', ')
        const row = playlistSheet.addRow({
          date: exportedAt,
          playlistName: entry.playlistName,
          topic: entry.topic,
          videos: stats.videoCount,
          averageViews: stats.averageViews,
          averageLikes: stats.averageLikes,
          averageSubscribers: data.channel.subscribers,
          tags: playlistTags,
        })
        row.height = 26
        row.eachCell((cell) => {
          cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
          cell.border = {
            top: { style: 'thin', color: { argb: 'FFD9DEE5' } },
            left: { style: 'thin', color: { argb: 'FFD9DEE5' } },
            bottom: { style: 'thin', color: { argb: 'FFD9DEE5' } },
            right: { style: 'thin', color: { argb: 'FFD9DEE5' } },
          }
        })
        row.getCell(1).numFmt = 'dd-mm-yyyy'
        for (const column of [4, 5, 6, 7]) row.getCell(column).numFmt = '#,##0'
      }
      if (playlistSheet.rowCount >= playlistStartRow && playlistSheet.rowCount > playlistStartRow) {
        for (const column of [2, 4, 5, 6, 7]) playlistSheet.mergeCells(playlistStartRow, column, playlistSheet.rowCount, column)
      }
      if (playlistSheet.rowCount > 2) playlistSheet.mergeCells(2, 1, playlistSheet.rowCount, 1)
      playlistSheet.views = [{ state: 'frozen', ySplit: 1 }]
      playlistSheet.getRow(1).height = 30
      playlistSheet.getRow(1).eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FF17212B' } }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E8F7' } }
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFB9CADB' } },
          left: { style: 'thin', color: { argb: 'FFB9CADB' } },
          bottom: { style: 'thin', color: { argb: 'FFB9CADB' } },
          right: { style: 'thin', color: { argb: 'FFB9CADB' } },
        }
      })
      const bytes = await workbook.xlsx.writeBuffer()
      const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = `${data.channel.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-videos.xlsx`
      link.click()
      URL.revokeObjectURL(link.href)
    } catch {
      setError('The Excel file could not be created. Please try again.')
    } finally { setExporting(false) }
  }

  const metrics = [
    { label: 'Total views', value: number.format(totals.views), icon: Eye, color: 'lime' },
    { label: 'Total likes', value: number.format(totals.likes), icon: Heart, color: 'rose' },
    { label: 'Comments', value: number.format(totals.comments), icon: MessageCircle, color: 'violet' },
    { label: 'Videos', value: number.format(data?.videos.length ?? 0), icon: Play, color: 'amber' },
  ]

  return <main className="app-shell">
    <header className="topbar"><a className="brand" href="#"><span className="brand-mark"><Youtube size={20} fill="currentColor" /></span><span>studio<span className="brand-dot">.</span></span></a><button className="home-button" onClick={onHome}><Home size={14} /> Platforms</button><span className="topbar-label">CHANNEL OVERVIEW</span><div className="topbar-right"><span className="live-dot" /> LIVE DATA <div className="subscriber-menu-anchor"><button className="channel-reset-button subscriber-menu-button" onClick={() => void openRecentSubscribers()}><Users size={13} /> Recent subscribers</button>{subscribersOpen && <div className="subscriber-dropdown"><div className="subscriber-dropdown-heading"><strong>Recent subscribers</strong><span>Latest first</span></div><p className="subscriber-dropdown-note">YouTube may limit which recent subscribers are available.</p>{subscribersLoading ? <div className="subscriber-dropdown-state">Loading subscribersâ€¦</div> : subscribersError ? <div className="subscriber-dropdown-error">{subscribersError}</div> : subscribers.length === 0 ? <div className="subscriber-dropdown-state">No recent subscriber profiles were returned.</div> : <div className="subscriber-list">{subscribers.map((subscriber) => <a className="subscriber-list-item" key={subscriber.channelId} href={`https://www.youtube.com/channel/${subscriber.channelId}`} target="_blank" rel="noreferrer"><span className="subscriber-avatar">{subscriber.thumbnail ? <img src={subscriber.thumbnail} alt="" /> : subscriber.title.slice(0, 1)}</span><span className="subscriber-name">{subscriber.title}</span><time>{subscriber.subscribedAt ? date(subscriber.subscribedAt) : 'Date unavailable'}</time></a>)}</div>}</div>}</div><button className="channel-reset-button" onClick={() => { setResetError(''); setResetPassword(''); setResetConfirmation(''); setResetGoogleVerified(false); setShowResetDialog(true) }}>Change channel</button><button className="logout-button" onClick={() => void logout()} disabled={loggingOut}>{loggingOut ? 'Logging outâ€¦' : 'Logout'}</button></div></header>
    {logoutError && <div className="inline-error">{logoutError}</div>}
    <section className="page-content">
      <div className="page-heading"><div><div className="eyebrow">YOUR CHANNEL <span> / </span> OVERVIEW</div><h1>Analytics at a glance<span className="title-period">.</span></h1><p className="subtitle">Everything happening on your channel, all in one place.</p></div><div className="heading-actions">{groups.length > 0 && <button className="button button-secondary" onClick={() => { setActiveGroupId(null); setShowGroupTagEditor(false); setTagError(''); setTagMessage(''); setShowTagManager(true) }} disabled={!data || loading}><Folder size={15} />Playlists</button>}<button className="button button-secondary" onClick={() => void exportExcel()} disabled={!data || exporting || loading}><Download size={16} strokeWidth={2} />{exporting ? 'Preparingâ€¦' : 'Export Excel'}</button><button className={`button button-dark ${refreshing ? 'is-refreshing' : ''}`} onClick={() => void load(true)} disabled={refreshing || loading}><RefreshCw size={15} className={refreshing ? 'spin' : ''} />{refreshing ? 'Refreshing' : 'Refresh data'}</button></div></div>

      {loading && !data ? <div className="loading-panel"><span className="loader" /><div><strong>Fetching your channel</strong><p>Gathering your videos and their latest statsâ€¦</p></div></div> : error && !data ? <div className="error-panel"><span className="error-icon">!</span><div><strong>We couldnâ€™t load your channel</strong><p>{error}</p><button onClick={() => void load()}>Try again <span>â†’</span></button></div></div> : data ? <>
        {error && <div className="inline-error">{error}</div>}
        <section className="channel-card"><div className="channel-avatar">{data.channel.thumbnail ? <img src={`/api/channel-thumbnail?url=${encodeURIComponent(data.channel.thumbnail)}`} alt="" /> : <span>{data.channel.title.slice(0, 1)}</span>}<span className="avatar-youtube"><Youtube size={13} fill="currentColor" /></span></div><div className="channel-info"><div className="channel-name-row"><h2>{data.channel.title}</h2><a href={`https://www.youtube.com/channel/${data.channel.id}`} target="_blank" rel="noreferrer" aria-label="Open YouTube channel"><ExternalLink size={14} /></a></div><div className="channel-meta"><span>{data.channel.subscribers === null ? 'Hidden' : number.format(data.channel.subscribers)} subscribers</span><i /><span>{number.format(data.channel.videoCount)} published videos</span></div></div><div className="channel-updated"><span className="updated-label">LAST SYNCED</span><strong>{date(data.refreshedAt)} <span>Â·</span> {time(data.refreshedAt)}</strong></div></section>

        <section className="metrics-grid">{metrics.map(({ label, value, icon: Icon, color }, index) => <article className="metric-card" key={label} style={{ animationDelay: `${index * 60}ms` }}><div className={`metric-icon ${color}`}><Icon size={17} strokeWidth={1.9} /></div><div className="metric-copy"><span>{label}</span><strong>{value}</strong></div><span className="metric-index">0{index + 1}</span></article>)}</section>

        <section className="videos-section"><div className="section-heading"><div><div className="eyebrow">CONTENT LIBRARY</div><h2>All videos <span className="count-pill">{number.format(data.videos.length)}</span></h2><p>A complete list of videos published to your channel.</p></div><div className="video-tools">{selectedVideoIds.length > 0 && <span className="selection-count">{selectedVideoIds.length} selected</span>}<label className="search-box"><>{magicSelectorOpen ? <Sparkles size={16} /> : <Search size={16} />}<input autoFocus={magicSelectorOpen} value={magicSelectorOpen ? magicSelectorQuery : query} onChange={(event) => magicSelectorOpen ? setMagicSelectorQuery(event.target.value) : setQuery(event.target.value)} placeholder={magicSelectorOpen ? "Magic selector: type words from video titles" : "Search videos"} aria-label={magicSelectorOpen ? "Magic selector title search" : "Search videos"} />{(magicSelectorOpen ? magicSelectorQuery : query) && <button onClick={() => magicSelectorOpen ? setMagicSelectorQuery('') : setQuery('')} aria-label="Clear search">x</button>}</></label><button type="button" className={`magic-selector-button ${magicSelectorOpen ? 'active' : ''}`} onClick={() => { const closing = magicSelectorOpen; setMagicSelectorOpen(!closing); if (closing) setMagicSelectorQuery('') }}><Sparkles size={15} />Magic selector</button>{selectedVideoIds.length > 0 && <button type="button" className="group-create-button group-create-enter" title="Create group from selected videos" aria-label="Create group" onClick={() => setShowGroupDialog(true)}><FolderPlus size={16} /><span>{selectedVideoIds.length}</span></button>}</div></div>
          {activeGroupId && activeGroupId !== ALL_VIDEOS_GROUP_ID && <div className="active-group-banner"><button onClick={() => setActiveGroupId(null)}>All videos</button><strong><Folder size={15} /> {groups.find((group) => group.id === activeGroupId)?.name}</strong><span>{groups.find((group) => group.id === activeGroupId)?.videoIds.length ?? 0} videos</span></div>}
          <div className="table-wrap"><table><thead><tr><th className="select-column"><input type="checkbox" aria-label="Select all visible videos" checked={videos.length > 0 && videos.every((video) => selectedVideoIds.includes(video.id))} onChange={(event) => setSelectedVideoIds(event.target.checked ? [...new Set([...selectedVideoIds, ...videos.map((video) => video.id)])] : selectedVideoIds.filter((id) => !videos.some((video) => video.id === id)))} /></th><th className="title-column">VIDEO</th><th>PUBLISHED</th><th>VIEWS</th><th>LIKES</th><th>COMMENTS</th><th>VISIBILITY</th><th>DURATION</th><th>LAST UPDATED</th></tr></thead><tbody>{refreshing && <tr className="refresh-row"><td colSpan={9}><span className="loader small" /> Updating video statsâ€¦</td></tr>}{(activeGroupId && activeGroupId !== ALL_VIDEOS_GROUP_ID ? videos.filter((video) => groups.find((group) => group.id === activeGroupId)?.videoIds.includes(video.id)) : videos).map((video) => <VideoRow key={video.id} video={video} selected={selectedVideoIds.includes(video.id)} onSelect={(checked) => setSelectedVideoIds((current) => checked ? [...new Set([...current, video.id])] : current.filter((id) => id !== video.id))} />)}</tbody></table>{videos.length === 0 && <div className="empty-state"><VideoIcon size={20} /><strong>{query ? 'No videos match your search' : 'No videos found'}</strong><span>{query ? 'Try another title or clear your search.' : 'Your public videos will appear here.'}</span></div>}</div>
          <div className="table-footer"><span>Showing <strong>{number.format(videos.length)}</strong> of <strong>{number.format(data.videos.length)}</strong> videos</span><span className="data-note"><span className="info-dot">i</span> Public video data Â· refreshed {time(data.refreshedAt)}</span></div>
        </section>
      </> : null}
      <footer className="footer"><span>MADE FOR CREATORS</span><span>YOUTUBE DATA API <i /> LIVE SYNC</span></footer>
    </section>
    {showResetDialog && <div className="reset-overlay"><section className="reset-dialog" role="dialog" aria-modal="true" aria-labelledby="reset-title"><div className="setup-eyebrow">CONFIRM CHANNEL RESET</div><h2 id="reset-title">Change saved channel</h2><p>This removes only the saved channel setup for this Windows profile. Your API key, exports, and other files stay in place. Google verification will be required again.</p><form onSubmit={(event) => void resetSetup(event)}>{requiresPasswordForReset ? <label className="setup-field"><span>Setup password</span><input type="password" autoComplete="current-password" required value={resetPassword} onChange={(event) => setResetPassword(event.target.value)} /></label> : <button type="button" className="google-connect-button" onClick={() => void connectGoogleForReset()} disabled={resetGoogleBusy || resetGoogleVerified}>{resetGoogleVerified ? 'Google account verified' : resetGoogleBusy ? 'Waiting for Google verificationâ€¦' : 'Verify Google account to reset'}</button>}<label className="setup-field"><span>Type RESET to confirm</span><input autoComplete="off" required value={resetConfirmation} onChange={(event) => setResetConfirmation(event.target.value)} /></label>{resetError && <div className="setup-error" role="alert">{resetError}</div>}<div className="reset-actions"><button type="button" className="button button-secondary" onClick={() => setShowResetDialog(false)} disabled={resetting}>Cancel</button><button type="submit" className="button button-dark" disabled={resetting || resetConfirmation !== 'RESET' || (!requiresPasswordForReset && !resetGoogleVerified)}>{resetting ? 'Resettingâ€¦' : 'Reset setup'}</button></div></form></section></div>}
    {showTagManager && createPortal(<div className="reset-overlay"><section className="reset-dialog tag-manager-dialog" role="dialog" aria-modal="true" aria-labelledby="tag-manager-title">
      <div className="setup-eyebrow">YOUTUBE PLAYLISTS</div>
      <h2 id="tag-manager-title">{showGroupTagEditor ? 'Manage group tags' : activeGroupId === ALL_VIDEOS_GROUP_ID ? 'All videos' : activeGroup ? activeGroup.name : 'Playlists'}</h2>
      {!activeGroupId ? <><div className="playlist-top-actions"><button type="button" className="button button-secondary" onClick={() => { setSelectedVideoIds([]); setShowGroupDialog(true) }}><FolderPlus size={15} />Create group</button></div><div className="playlist-group-list">{groups.filter((group) => !group.parentId).map((group) => <div className={`playlist-group-row ${selectedGroupIds.includes(group.id) ? 'selected' : ''}`} key={group.id} draggable onDragStart={(event) => startGroupDrag(event, group.id)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => handleGroupDrop(event, group.id)}><button className="playlist-group-open" onClick={(event) => { if (event.ctrlKey || event.metaKey) { setSelectedGroupIds((current) => current.includes(group.id) ? current.filter((id) => id !== group.id) : [...current, group.id]); return } setSelectedGroupIds([]); setActiveGroupId(group.id); setShowGroupTagEditor(false); setTagCommonInput(group.tags.join(', ')); setTagError(''); setTagMessage('') }}><Folder size={16} /><span>{group.name}</span></button><div className="playlist-group-actions"><button type="button" title="Edit group name" aria-label={`Edit ${group.name}`} onClick={() => { setEditingGroupId(group.id); setGroupNameDraft(group.name); setError('') }}><Pencil size={14} /></button><button type="button" title="Delete group" aria-label={`Delete ${group.name}`} onClick={() => deleteGroup(group)}><Trash2 size={14} /></button></div><small className="playlist-group-count">{group.videoIds.length} videos</small></div>)}</div>{selectedGroupIds.length > 0 && <small className="playlist-selection-hint">{selectedGroupIds.length} group{selectedGroupIds.length === 1 ? '' : 's'} selected · drag into a folder to nest</small>}</> : <>
        {!showGroupTagEditor && <button type="button" className="playlist-back-button" onClick={() => { setActiveGroupId(activeGroup?.parentId ?? null); setSelectedGroupIds([]) }}>Back to {activeGroup?.parentId ? groups.find((group) => group.id === activeGroup.parentId)?.name : 'playlists'}</button>}
        {addingVideosToGroup ? <><div className="playlist-video-picker">{data?.videos.map((video) => <label key={video.id}><input type="checkbox" checked={selectedVideoIds.includes(video.id)} onChange={(event) => setSelectedVideoIds((current) => event.target.checked ? [...new Set([...current, video.id])] : current.filter((id) => id !== video.id))} /><span>{video.title}</span></label>)}</div><div className="reset-actions"><button type="button" className="button button-secondary" onClick={() => { setAddingVideosToGroup(false); setSelectedVideoIds([]) }}>Cancel</button><button type="button" className="button button-dark" onClick={addSelectedVideosToGroup} disabled={!selectedVideoIds.length || activeGroupId === ALL_VIDEOS_GROUP_ID}>Add selected videos</button></div></> : <>{activeGroupId !== ALL_VIDEOS_GROUP_ID && groups.some((group) => group.parentId === activeGroupId) && <div className="playlist-nested-folders"><strong>Groups inside this folder</strong>{groups.filter((group) => group.parentId === activeGroupId).map((group) => <div className={`playlist-group-row ${selectedGroupIds.includes(group.id) ? 'selected' : ''}`} key={group.id} draggable onDragStart={(event) => startGroupDrag(event, group.id)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => handleGroupDrop(event, group.id)}><button type="button" className="playlist-group-open" onClick={(event) => { if (event.ctrlKey || event.metaKey) { setSelectedGroupIds((current) => current.includes(group.id) ? current.filter((id) => id !== group.id) : [...current, group.id]); return } setSelectedGroupIds([]); setActiveGroupId(group.id); setTagCommonInput(group.tags.join(', ')) }}><Folder size={14} /><span>{group.name}</span></button><div className="playlist-group-actions"><button type="button" title="Edit group name" aria-label={`Edit ${group.name}`} onClick={() => { setEditingGroupId(group.id); setGroupNameDraft(group.name); setError('') }}><Pencil size={14} /></button><button type="button" title="Delete group" aria-label={`Delete ${group.name}`} onClick={() => deleteGroup(group)}><Trash2 size={14} /></button></div><small className="playlist-group-count">{group.videoIds.length} videos</small></div>)}</div>}{!activeGroupHasChildren && <div className="playlist-video-list">{activeGroup?.videoIds.length ? activeGroup.videoIds.map((id) => <span key={id}>{data?.videos.find((video) => video.id === id)?.title ?? `Video ${id}`}</span>) : <div className="playlist-empty-state"><VideoIcon size={18} /><strong>No videos in this group yet</strong></div>}</div>}</>}
        {!showGroupTagEditor && !addingVideosToGroup && activeGroupId !== ALL_VIDEOS_GROUP_ID && !activeGroupHasChildren ? <button type="button" className="button button-dark tag-apply-button" onClick={() => setShowGroupTagEditor(true)}><TagsIcon size={15} />Manage tags</button> : showGroupTagEditor ? <>
          <button type="button" className="playlist-back-button" onClick={() => setShowGroupTagEditor(false)}>Back to group</button>
          <p>These tags replace the current YouTube tags on every video in this group.</p>
          <button type="button" className="google-connect-button tag-connect" onClick={() => void connectForTags()} disabled={tagBusy || tagGoogleReady}>{tagGoogleReady ? 'Google editing permission granted' : tagBusy ? 'Waiting for Google permissionâ€¦' : 'Connect Google for tag editing'}</button>
          {tagGoogleReady && <><label className="setup-field"><span>Shared tags</span><textarea value={tagCommonInput} onChange={(event) => setTagCommonInput(event.target.value)} placeholder="tag one, tag two" rows={3} /></label><button type="button" className="button button-dark tag-apply-button" onClick={() => void applyGroupTags()} disabled={tagBusy}>{tagBusy ? 'Updating YouTubeâ€¦' : 'Save group tags'}</button></>}
        </> : null}
      </>}
      {tagMessage && <div className="tag-success" role="status">{tagMessage}</div>}{tagError && <div className="setup-error" role="alert">{tagError}</div>}
      <div className="reset-actions"><button type="button" className="button button-secondary" onClick={() => setShowTagManager(false)} disabled={tagBusy}>Close</button></div>
    </section></div>, document.body)}
    {editingGroupId && createPortal(<div className="reset-overlay"><section className="reset-dialog group-dialog" role="dialog" aria-modal="true" aria-labelledby="edit-group-title"><div className="setup-eyebrow">EDIT PLAYLIST GROUP</div><h2 id="edit-group-title">Rename group</h2><form onSubmit={(event) => { event.preventDefault(); saveGroupName() }}><label className="setup-field"><span>Group name</span><input autoFocus maxLength={60} value={groupNameDraft} onChange={(event) => setGroupNameDraft(event.target.value)} /></label>{error && <div className="setup-error" role="alert">{error}</div>}<div className="reset-actions"><button type="button" className="button button-secondary" onClick={() => setEditingGroupId(null)}>Cancel</button><button type="submit" className="button button-dark" disabled={!groupNameDraft.trim()}>Update name</button></div></form></section></div>, document.body)}
    {deleteConfirmGroupId && createPortal(<div className="reset-overlay"><section className="reset-dialog group-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-group-title"><div className="setup-eyebrow">DELETE PLAYLIST GROUP</div><h2 id="delete-group-title">Delete â€œ{groups.find((group) => group.id === deleteConfirmGroupId)?.name}â€?</h2><p>This group {groups.find((group) => group.id === deleteConfirmGroupId)?.tags.length ? 'has saved group tags' : 'contains nested folders'}. Confirming deletes the group and its saved settings. Child folders move up one level. Tags already applied to YouTube videos remain on YouTube.</p><div className="reset-actions"><button type="button" className="button button-secondary" onClick={() => setDeleteConfirmGroupId(null)}>Cancel</button><button type="button" className="button button-dark" onClick={confirmDeleteGroup}>Delete group</button></div></section></div>, document.body)}
    {showGroupDialog && createPortal(<div className="reset-overlay"><section className="reset-dialog group-dialog" role="dialog" aria-modal="true" aria-labelledby="group-dialog-title"><div className="setup-eyebrow">VIDEO PLAYLIST FOLDER</div><h2 id="group-dialog-title">Create a video group</h2><p>{selectedVideoIds.length ? `${selectedVideoIds.length} selected videos will be added to this group.` : 'An empty group will be created. You can add or drag videos into it later.'}</p><form onSubmit={(event) => { event.preventDefault(); createVideoGroup() }}><label className="setup-field"><span>Group name</span><input autoFocus maxLength={60} value={newGroupName} onChange={(event) => setNewGroupName(event.target.value)} placeholder="For example: Travel vlogs" /></label>{error && <div className="setup-error" role="alert">{error}</div>}<div className="reset-actions"><button type="button" className="button button-secondary" onClick={() => setShowGroupDialog(false)}>Cancel</button><button type="submit" className="button button-dark" disabled={!newGroupName.trim()}>Save group</button></div></form></section></div>, document.body)}
  </main>
}

function VideoRow({ video, selected, onSelect }: { video: Video; selected: boolean; onSelect: (checked: boolean) => void }) {
  return <tr><td className="select-column"><input type="checkbox" aria-label={`Select ${video.title}`} checked={selected} onChange={(event) => onSelect(event.target.checked)} /></td><td className="video-cell"><a className="video-thumb" href={video.url} target="_blank" rel="noreferrer">{video.thumbnail ? <img src={video.thumbnail} alt="" loading="lazy" /> : <span><Play size={15} fill="currentColor" /></span>}<span className="thumb-play"><Play size={12} fill="currentColor" /></span></a><a className="video-title" href={video.url} target="_blank" rel="noreferrer" title={video.title}>{video.title}</a></td><td className="date-cell">{date(video.publishedAt)}</td><td className="number-cell">{video.views === null ? <span className="na">N/A</span> : number.format(video.views)}</td><td className="number-cell">{video.likes === null ? <span className="na">N/A</span> : number.format(video.likes)}</td><td className="number-cell">{video.comments === null ? <span className="na">N/A</span> : number.format(video.comments)}</td><td><span className={`visibility ${video.visibility.toLowerCase()}`}><i />{video.visibility}</span></td><td className="duration-cell">{video.duration ?? 'N/A'}</td><td className="updated-cell">{date(video.lastUpdated)} Â· {time(video.lastUpdated)}</td></tr>
}
