import 'dotenv/config'
import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import express from 'express'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const app = express()
const port = Number(process.env.PORT || 3001)
const host = process.env.HOST || '127.0.0.1'
const apiKey = process.env.YOUTUBE_API_KEY
const defaultChannelId = process.env.YOUTUBE_CHANNEL_ID || ''
const apiBase = 'https://www.googleapis.com/youtube/v3'
const oauthClientId = process.env.GOOGLE_OAUTH_CLIENT_ID
const oauthClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET
const instagramAppId = process.env.INSTAGRAM_APP_ID
const instagramAppSecret = process.env.INSTAGRAM_APP_SECRET
const instagramConfigurationId = process.env.INSTAGRAM_CONFIGURATION_ID
const instagramTokenEncryptionKey = process.env.INSTAGRAM_TOKEN_ENCRYPTION_KEY
const instagramGraphVersion = process.env.INSTAGRAM_GRAPH_VERSION || 'v26.0'
const instagramCallbackPort = Number(process.env.INSTAGRAM_CALLBACK_PORT || 41837)
const scrypt = promisify(scryptCallback)
const appDataDir = process.env.APP_CONFIG_DIR || (process.platform === 'win32'
  ? path.join(process.env.APPDATA || os.homedir(), 'MyYoutubeRecord')
  : path.join(os.homedir(), '.config', 'MyYoutubeRecord'))
const setupFile = path.join(appDataDir, 'setup.json')
const logoutFile = path.join(appDataDir, 'logout.json')
const oauthTokensFile = path.join(appDataDir, 'oauth-tokens.json')
const instagramTokenFile = path.join(appDataDir, 'instagram-token.enc')
let invalidSavedSetup = false

type SetupConfig = {
  completed: true
  channelId: string
  channelName: string
  channelUrl: string
  channelThumbnail?: string | null
  verifiedEmail: string
  googleSubject: string
  passwordSalt?: string
  passwordHash?: string
  createdAt: string
}
type OAuthAttempt = {
  state: string
  verifier: string
  redirectUri: string
  expiresAt: number
  purpose: 'setup' | 'reset' | 'login' | 'tags' | 'subscribers'
}
type AccessibleChannel = { id: string; name: string; thumbnail: string | null }
type VerifiedSetup = {
  channels: AccessibleChannel[]
  email: string
  subject: string
  expiresAt: number
}

async function readSetup(): Promise<SetupConfig | null> {
  let raw: string
  try {
    raw = await fs.readFile(setupFile, 'utf8')
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return null
    invalidSavedSetup = true
    return null
  }

  try {
    const value = JSON.parse(raw) as Partial<SetupConfig>
    const channelIdIsValid = typeof value.channelId === 'string' && /^UC[A-Za-z0-9_-]{20,30}$/.test(value.channelId)
    const channelUrlIsValid = typeof value.channelUrl === 'string' && value.channelUrl.length <= 500 && (() => {
      try { return ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(new URL(value.channelUrl!).hostname.toLowerCase()) }
      catch { return false }
    })()
    const hasPassword = value.passwordSalt !== undefined || value.passwordHash !== undefined
    const passwordIsValid = hasPassword
      ? typeof value.passwordSalt === 'string' && Buffer.from(value.passwordSalt, 'base64url').length === 16
        && typeof value.passwordHash === 'string' && Buffer.from(value.passwordHash, 'base64').length === 64
      : true
    const isValid = value.completed === true
      && channelIdIsValid
      && typeof value.channelName === 'string' && value.channelName.trim().length > 0
      && channelUrlIsValid
      && typeof value.verifiedEmail === 'string' && value.verifiedEmail.includes('@')
      && typeof value.googleSubject === 'string' && value.googleSubject.length > 0
      && passwordIsValid
      && typeof value.createdAt === 'string' && !Number.isNaN(Date.parse(value.createdAt))
    if (isValid) return value as SetupConfig
  } catch {
    // Preserve malformed setup data and show setup instead of accepting it as complete.
  }
  invalidSavedSetup = true
  return null
}

async function readLogoutState(): Promise<boolean> {
  try {
    await fs.access(logoutFile)
    return true
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return false
    return true
  }
}

let setupConfig: SetupConfig | null = null
let channelId = defaultChannelId
let oauthAttempt: OAuthAttempt | null = null
let verifiedSetup: VerifiedSetup | null = null
let verifiedPurpose: OAuthAttempt['purpose'] | null = null
let setupError = ''
let tagAccessToken = ''
let tagAccessExpiresAt = 0
let subscriberAccessToken = ''
let subscriberAccessExpiresAt = 0
let tagRefreshToken = ''
let readonlyRefreshToken = ''
let setupBusy = false
let loggedOut = false
let server: ReturnType<typeof app.listen> | undefined
let instagramCallbackServer: ReturnType<typeof app.listen> | undefined
let instagramCallbackReady = false
let instagramOAuthState = ''
let instagramOAuthExpiresAt = 0
let instagramAccessToken = ''
let instagramTokenExpiresAt = 0
let instagramAccount: { id: string; username: string; name: string; pageName: string } | null = null
let instagramAuthError = ''

app.use(express.json())

function setupErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Setup could not be completed. Please try again.'
}

async function saveOAuthTokens(): Promise<void> {
  await fs.mkdir(appDataDir, { recursive: true })
  const tempFile = `${oauthTokensFile}.${randomBytes(6).toString('hex')}.tmp`
  await fs.writeFile(tempFile, JSON.stringify({ tagRefreshToken, readonlyRefreshToken }), { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  await fs.rename(tempFile, oauthTokensFile)
}

async function clearOAuthTokens(): Promise<void> {
  tagAccessToken = ''
  tagAccessExpiresAt = 0
  subscriberAccessToken = ''
  subscriberAccessExpiresAt = 0
  tagRefreshToken = ''
  readonlyRefreshToken = ''
  await fs.unlink(oauthTokensFile).catch((error) => {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error
  })
}

async function readOAuthTokens(): Promise<void> {
  try {
    const saved = JSON.parse(await fs.readFile(oauthTokensFile, 'utf8')) as { tagRefreshToken?: unknown; readonlyRefreshToken?: unknown }
    tagRefreshToken = typeof saved.tagRefreshToken === 'string' ? saved.tagRefreshToken : ''
    readonlyRefreshToken = typeof saved.readonlyRefreshToken === 'string' ? saved.readonlyRefreshToken : ''
  } catch (error) {
    tagRefreshToken = ''
    readonlyRefreshToken = ''
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') {
      console.error('Saved Google permissions could not be read; reconnect Google when requested.')
    }
  }
}

async function saveInstagramToken(): Promise<void> {
  const key = Buffer.from(instagramTokenEncryptionKey || '', 'base64')
  if (key.length !== 32) throw new Error('Secure Instagram token storage is unavailable. Restart the desktop app and try again.')
  await fs.mkdir(appDataDir, { recursive: true })
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const payload = JSON.stringify({ accessToken: instagramAccessToken, expiresAt: instagramTokenExpiresAt, account: instagramAccount })
  const ciphertext = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()])
  const serialized = JSON.stringify({ version: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') })
  const temporary = `${instagramTokenFile}.${randomBytes(6).toString('hex')}.tmp`
  await fs.writeFile(temporary, serialized, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  await fs.rename(temporary, instagramTokenFile)
}

async function readInstagramToken(): Promise<void> {
  try {
    const envelope = JSON.parse(await fs.readFile(instagramTokenFile, 'utf8')) as { version?: unknown; iv?: unknown; tag?: unknown; ciphertext?: unknown }
    const key = Buffer.from(instagramTokenEncryptionKey || '', 'base64')
    if (envelope.version !== 1 || key.length !== 32 || typeof envelope.iv !== 'string' || typeof envelope.tag !== 'string' || typeof envelope.ciphertext !== 'string') throw new Error('Invalid encrypted token file.')
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'))
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'))
    const plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64')), decipher.final()]).toString('utf8')
    const saved = JSON.parse(plaintext) as { accessToken?: unknown; expiresAt?: unknown; account?: unknown }
    instagramAccessToken = typeof saved.accessToken === 'string' ? saved.accessToken : ''
    instagramTokenExpiresAt = typeof saved.expiresAt === 'number' ? saved.expiresAt : 0
    instagramAccount = saved.account && typeof saved.account === 'object' ? saved.account as typeof instagramAccount : null
  } catch (error) {
    instagramAccessToken = ''
    instagramTokenExpiresAt = 0
    instagramAccount = null
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') console.error('Saved Instagram connection could not be read.')
  }
}

function instagramGraphUrl(resource: string, params: Record<string, string> = {}): URL {
  const url = new URL(`https://graph.instagram.com/${instagramGraphVersion}/${resource.replace(/^\//, '')}`)
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value))
  return url
}

async function refreshInstagramToken(): Promise<string> {
  if (!instagramAccessToken) throw new Error('Connect an Instagram professional account first.')
  if (instagramTokenExpiresAt > Date.now() + 7 * 24 * 60 * 60 * 1000) return instagramAccessToken
  const url = new URL('https://graph.instagram.com/refresh_access_token')
  url.search = new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: instagramAccessToken }).toString()
  const response = await fetch(url)
  const body = await response.json() as { access_token?: string; expires_in?: number; error?: { message?: string } }
  if (!response.ok || !body.access_token) throw new Error(body.error?.message || 'Instagram access expired. Connect the account again.')
  instagramAccessToken = body.access_token
  instagramTokenExpiresAt = Date.now() + Number(body.expires_in || 0) * 1000
  await saveInstagramToken()
  return instagramAccessToken
}

async function instagramApi<T>(resource: string, token: string, params: Record<string, string> = {}): Promise<T> {
  const url = instagramGraphUrl(resource, params)
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
  const body = await response.json() as T & { error?: { message?: string; type?: string } }
  if (!response.ok) throw new Error(body.error?.message || `Instagram API request failed (${response.status}).`)
  return body
}

function startInstagramCallbackListener(): Promise<void> {
  if (!instagramAppId || !instagramAppSecret) return Promise.resolve()
  return new Promise((resolve) => {
    instagramCallbackServer = app.listen(instagramCallbackPort, '127.0.0.1')
    instagramCallbackServer.once('listening', () => {
      instagramCallbackReady = true
      console.log(`Instagram OAuth callback listening on http://localhost:${instagramCallbackPort}/instagram/callback`)
      resolve()
    })
    instagramCallbackServer.once('error', (error) => {
      instagramCallbackReady = false
      console.error(`Instagram OAuth callback could not listen on localhost:${instagramCallbackPort}:`, error)
      resolve()
    })
  })
}

async function refreshAccessToken(purpose: 'tags' | 'subscribers'): Promise<string> {
  const refreshToken = purpose === 'tags' ? tagRefreshToken : (readonlyRefreshToken || tagRefreshToken)
  if (!refreshToken || !oauthClientId) throw new Error('Connect Google once to grant this feature access.')
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: oauthClientId, ...(oauthClientSecret ? { client_secret: oauthClientSecret } : {}), refresh_token: refreshToken, grant_type: 'refresh_token' }),
  })
  const body = await response.json() as { access_token?: string; expires_in?: number; error_description?: string }
  if (!response.ok || !body.access_token) {
    if (purpose === 'tags') { tagRefreshToken = ''; tagAccessToken = ''; tagAccessExpiresAt = 0 }
    else if (!tagRefreshToken) { readonlyRefreshToken = ''; subscriberAccessToken = ''; subscriberAccessExpiresAt = 0 }
    await saveOAuthTokens().catch(() => undefined)
    throw new Error(body.error_description || 'Google permission expired. Connect Google again to continue.')
  }
  const expiry = Date.now() + Number(body.expires_in || 3600) * 1000 - 30_000
  if (purpose === 'tags') { tagAccessToken = body.access_token; tagAccessExpiresAt = expiry }
  else { subscriberAccessToken = body.access_token; subscriberAccessExpiresAt = expiry }
  return body.access_token
}

function isValidState(actual: string, expected: string): boolean {
  const actualBytes = Buffer.from(actual)
  const expectedBytes = Buffer.from(expected)
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes)
}

app.get('/api/setup/status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.json({
    configured: Boolean(setupConfig?.completed && !loggedOut),
    loggedOut,
    channelName: setupConfig?.channelName,
    verifiedEmail: setupConfig?.verifiedEmail,
    requiresPasswordForReset: Boolean(setupConfig?.passwordHash),
    canEditTags: Boolean(tagRefreshToken),
    issue: invalidSavedSetup ? 'An existing setup.json is invalid and was preserved. Back it up before configuring this profile again.' : undefined,
  })
})

app.get('/api/instagram/status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  const validToken = Boolean(instagramAccessToken && (!instagramTokenExpiresAt || instagramTokenExpiresAt > Date.now()))
  res.json({ configured: Boolean(instagramAppId && instagramAppSecret && instagramConfigurationId && process.env.INSTAGRAM_REDIRECT_URI && instagramCallbackReady && instagramTokenEncryptionKey), connected: validToken && Boolean(instagramAccount), account: validToken ? instagramAccount : null, error: instagramAuthError || undefined })
})

app.post('/api/instagram/logout', async (_req, res) => {
  instagramAccessToken = ''
  instagramTokenExpiresAt = 0
  instagramAccount = null
  instagramAuthError = ''
  await fs.unlink(instagramTokenFile).catch((error) => {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error
  })
  res.json({ ok: true })
})

app.post('/api/instagram/auth/start', (_req, res) => {
  if (!instagramAppId || !instagramAppSecret || !instagramConfigurationId || !process.env.INSTAGRAM_REDIRECT_URI) return res.status(503).json({ error: 'Add INSTAGRAM_APP_ID, INSTAGRAM_APP_SECRET, INSTAGRAM_CONFIGURATION_ID, and INSTAGRAM_REDIRECT_URI to the app .env file, then restart MyYoutubeRecord.' })
  if (!instagramTokenEncryptionKey || Buffer.from(instagramTokenEncryptionKey, 'base64').length !== 32) return res.status(503).json({ error: 'Secure Instagram token storage is unavailable. Restart MyYoutubeRecord and try again.' })
  if (!instagramCallbackReady) return res.status(503).json({ error: `Instagram callback is unavailable on localhost:${instagramCallbackPort}. Check that the port is free.` })
  instagramOAuthState = randomBytes(32).toString('base64url')
  instagramOAuthExpiresAt = Date.now() + 10 * 60_000
  instagramAuthError = ''
  const redirectUri = process.env.INSTAGRAM_REDIRECT_URI
  const authorizeUrl = new URL(`https://www.facebook.com/${instagramGraphVersion}/dialog/oauth`)
  authorizeUrl.search = new URLSearchParams({
    client_id: instagramAppId,
    config_id: instagramConfigurationId,
    redirect_uri: redirectUri,
    response_type: 'code',
    state: instagramOAuthState,
  }).toString()
  res.setHeader('Cache-Control', 'no-store')
  res.json({ authorizationUrl: authorizeUrl.toString() })
})

app.get('/instagram/callback', async (req, res) => {
  const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)
  const finish = (title: string, detail: string) => res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><title>Instagram connection</title></head><body style="font:16px system-ui;max-width:600px;margin:12vh auto;padding:24px;color:#252b2a"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p><p>Return to MyYoutubeRecord.</p></body></html>`)
  const state = typeof req.query.state === 'string' ? req.query.state : ''
  const code = typeof req.query.code === 'string' ? req.query.code : ''
  if (!instagramOAuthState || instagramOAuthExpiresAt <= Date.now() || !isValidState(state, instagramOAuthState)) {
    instagramAuthError = 'The login request expired or could not be verified. Please try again.'
    return finish('Sign-in was not accepted', instagramAuthError)
  }
  instagramOAuthState = ''
  instagramOAuthExpiresAt = 0
  if (!code || typeof req.query.error === 'string') {
    instagramAuthError = typeof req.query.error_description === 'string' ? req.query.error_description : 'Login was cancelled or permission was denied.'
    return finish('Instagram was not connected', instagramAuthError)
  }
  const redirectUri = process.env.INSTAGRAM_REDIRECT_URI!
  try {
    const tokenUrl = new URL(`https://graph.facebook.com/${instagramGraphVersion}/oauth/access_token`)
    tokenUrl.search = new URLSearchParams({ client_id: instagramAppId!, client_secret: instagramAppSecret!, redirect_uri: redirectUri, code }).toString()
    const tokenResponse = await fetch(tokenUrl)
    const tokenBody = await tokenResponse.json() as { access_token?: string; expires_in?: number; error?: { message?: string } }
    if (!tokenResponse.ok || !tokenBody.access_token) throw new Error(tokenBody.error?.message || 'Meta did not return an access token. Check the app configuration and redirect URI.')
    const pagesUrl = new URL(`https://graph.facebook.com/${instagramGraphVersion}/me/accounts`)
    pagesUrl.search = new URLSearchParams({ fields: 'id,name,instagram_business_account{id,username}', limit: '100' }).toString()
    const pagesResponse = await fetch(pagesUrl, { headers: { Authorization: `Bearer ${tokenBody.access_token}` } })
    const pagesBody = await pagesResponse.json() as { data?: Array<{ id: string; name?: string; instagram_business_account?: { id: string; username?: string } }>; error?: { message?: string } }
    if (!pagesResponse.ok) throw new Error(pagesBody.error?.message || 'Meta could not list the Pages and Instagram accounts shared by this login.')
    const linkedPage = pagesBody.data?.find((page) => page.instagram_business_account)
    const ig = linkedPage?.instagram_business_account
    if (!linkedPage || !ig) throw new Error('No Instagram Business account was shared. Confirm the account is professional, linked to a Facebook Page, and selected in the login configuration.')
    instagramAccessToken = tokenBody.access_token
    instagramTokenExpiresAt = Number(tokenBody.expires_in) > 0 ? Date.now() + Number(tokenBody.expires_in) * 1000 : 0
    instagramAccount = { id: ig.id, username: ig.username || ig.id, name: ig.username || 'Instagram Business account', pageName: linkedPage.name || 'Facebook Page' }
    await saveInstagramToken()
    instagramAuthError = ''
    return finish('Instagram connected', 'Your Instagram Business account is connected to MyYoutubeRecord.')
  } catch (error) {
    instagramAccessToken = ''
    instagramTokenExpiresAt = 0
    instagramAccount = null
    instagramAuthError = setupErrorMessage(error)
    await fs.unlink(instagramTokenFile).catch(() => undefined)
    return finish('Instagram connection failed', instagramAuthError)
  }
})

app.get('/api/instagram/data', async (_req, res) => {
  if (!instagramAppId || !instagramAppSecret) return res.status(503).json({ error: 'Configure an Instagram Meta app before connecting an account.' })
  try {
    const token = await refreshInstagramToken()
    const profile = await instagramApi<{ id: string; username?: string; name?: string; profile_picture_url?: string; followers_count?: number; follows_count?: number; media_count?: number; biography?: string }>('me', token, {
      fields: 'id,username,name,profile_picture_url,followers_count,follows_count,media_count,biography',
    })
    const mediaResult = await instagramApi<{ data?: Array<{ id: string; caption?: string; media_type?: string; media_url?: string; thumbnail_url?: string; permalink?: string; timestamp?: string; like_count?: number; comments_count?: number }>; paging?: { next?: string } }>('me/media', token, {
      fields: 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count', limit: '50',
    })
    const media = mediaResult.data || []
    const mediaWithViews: Array<{ id: string; caption: string; mediaType: string; thumbnail: string | null; permalink: string; publishedAt: string; views: number | null; likes: number | null; comments: number | null; tags: string[] }> = []
    for (let index = 0; index < media.length; index += 5) {
      const batch = await Promise.all(media.slice(index, index + 5).map(async (post) => {
        let views: number | null = null
        try {
          const insights = await instagramApi<{ data?: Array<{ name: string; values?: Array<{ value?: number }> }> }>(`${post.id}/insights`, token, { metric: 'views' })
          views = insights.data?.find((metric) => metric.name === 'views')?.values?.[0]?.value ?? null
        } catch { /* Views are not available for every media type or account. */ }
        const caption = post.caption || ''
        return {
          id: post.id, caption, mediaType: post.media_type || 'MEDIA', thumbnail: post.thumbnail_url || post.media_url || null,
          permalink: post.permalink || `https://www.instagram.com/`, publishedAt: post.timestamp || new Date().toISOString(), views,
          likes: post.like_count == null ? null : Number(post.like_count), comments: post.comments_count == null ? null : Number(post.comments_count),
          tags: [...caption.matchAll(/#[\p{L}\p{N}_]+/gu)].map((match) => match[0]),
        }
      }))
      mediaWithViews.push(...batch)
    }
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      account: {
        id: profile.id, username: profile.username || 'Instagram account', name: profile.name || profile.username || 'Instagram account',
        profilePicture: profile.profile_picture_url || null, followers: Number(profile.followers_count || 0),
        following: Number(profile.follows_count || 0), mediaCount: Number(profile.media_count || media.length), biography: profile.biography || '',
      },
      media: mediaWithViews,
      refreshedAt: new Date().toISOString(),
    })
  } catch (error) {
    res.status(502).json({ error: setupErrorMessage(error) })
  }
})

app.post('/api/setup/google/start', async (req, res) => {
  const purpose = req.body?.purpose === 'reset' ? 'reset' : req.body?.purpose === 'login' ? 'login' : req.body?.purpose === 'tags' ? 'tags' : req.body?.purpose === 'subscribers' ? 'subscribers' : 'setup'
  if (purpose === 'setup' && setupConfig?.completed) return res.status(409).json({ error: 'This user profile is already configured.' })
  if (purpose === 'reset' && !setupConfig?.completed) return res.status(409).json({ error: 'This user profile is not configured.' })
  if (purpose === 'login' && (!setupConfig?.completed || !loggedOut)) return res.status(409).json({ error: 'Log out from the dashboard before signing in again.' })
  if (purpose === 'tags' && (!setupConfig?.completed || loggedOut)) return res.status(409).json({ error: 'Sign in to the saved channel before managing video tags.' })
  if (purpose === 'subscribers' && (!setupConfig?.completed || loggedOut)) return res.status(409).json({ error: 'Sign in to the saved channel before viewing recent subscribers.' })
  if (invalidSavedSetup) return res.status(409).json({ error: 'An existing setup.json is invalid and was preserved. Back it up before configuring this profile again.' })
  if (!oauthClientId) return res.status(503).json({ error: 'Google OAuth is not configured. Add GOOGLE_OAUTH_CLIENT_ID for a Google Desktop OAuth client to your app .env file.' })
  try {
    const address = server?.address()
    if (!address || typeof address === 'string') throw new Error('The local callback server is not ready.')
    const redirectUri = `http://127.0.0.1:${address.port}`
    const state = randomBytes(32).toString('base64url')
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    oauthAttempt = { state, verifier, redirectUri, expiresAt: Date.now() + 10 * 60_000, purpose }
    verifiedSetup = null
    verifiedPurpose = null
    if (purpose === 'tags') { tagAccessToken = ''; tagAccessExpiresAt = 0 }
    if (purpose === 'subscribers') { subscriberAccessToken = ''; subscriberAccessExpiresAt = 0 }
    setupError = ''
    const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    authorizationUrl.search = new URLSearchParams({
      client_id: oauthClientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: `openid email profile https://www.googleapis.com/auth/youtube.readonly${purpose === 'tags' || purpose === 'subscribers' ? ' https://www.googleapis.com/auth/youtube.force-ssl' : ''}`,
      // Ask Google to grant the YouTube scope even when the user previously
      // approved only the OpenID scopes for this OAuth client.
      include_granted_scopes: 'true',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      access_type: 'offline',
      // Re-consent is needed to repair older grants that omitted YouTube access.
      prompt: purpose === 'tags' || purpose === 'subscribers' ? 'consent' : 'consent select_account',
    }).toString()
    res.setHeader('Cache-Control', 'no-store')
    res.json({ authorizationUrl: authorizationUrl.toString() })
  } catch (error) {
    res.status(400).json({ error: setupErrorMessage(error) })
  }
})

app.get('/api/setup/google/status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  if (verifiedSetup && verifiedSetup.expiresAt > Date.now()) {
    return res.json({ status: 'verified', email: verifiedSetup.email, channels: verifiedSetup.channels })
  }
  if (verifiedSetup && verifiedSetup.expiresAt <= Date.now()) verifiedSetup = null
  if (setupError) return res.json({ status: 'error', error: setupError })
  if (oauthAttempt && oauthAttempt.expiresAt <= Date.now()) {
    oauthAttempt = null
    setupError = 'Google verification timed out. Please connect your account again.'
    return res.json({ status: 'error', error: setupError })
  }
  res.json({ status: oauthAttempt ? 'pending' : 'idle' })
})

app.get('/', async (req, res, next) => {
  if (typeof req.query.state !== 'string' && typeof req.query.code !== 'string' && typeof req.query.error !== 'string') return next()
  const attempt = oauthAttempt
  const state = typeof req.query.state === 'string' ? req.query.state : ''
  const code = typeof req.query.code === 'string' ? req.query.code : ''

  const finishPage = (message: string) => res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><title>MyYoutubeRecord setup</title></head><body style="font:16px system-ui;max-width:600px;margin:12vh auto;padding:24px;color:#252b2a"><h1>${message}</h1><p>Return to MyYoutubeRecord to continue setup.</p></body></html>`)
  if (!attempt) return finishPage('Verification was not accepted')
  if (attempt.expiresAt <= Date.now()) {
    oauthAttempt = null
    setupError = 'Google verification timed out. Please connect your account again.'
    return finishPage('Verification was not accepted')
  }
  if (!isValidState(state, attempt.state)) {
    setupError = 'Google verification could not be matched to this setup. Please connect your account again.'
    return finishPage('Verification was not accepted')
  }
  oauthAttempt = null
  verifiedPurpose = null
  if (typeof req.query.error === 'string' || !code) {
    const googleError = typeof req.query.error === 'string' ? req.query.error : ''
    setupError = googleError === 'access_denied'
      ? 'Google blocked this account because the OAuth app is in Testing mode. Add this email under Google Cloud Console → Google Auth Platform → Audience → Test users, or publish and complete verification for the app to allow other accounts.'
      : 'Google account connection was cancelled or denied.'
    return finishPage('Google account was not connected')
  }

  try {
    const exchangeCode = (includeSecret: boolean) => fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: oauthClientId!,
        ...(includeSecret && oauthClientSecret ? { client_secret: oauthClientSecret } : {}),
        code,
        code_verifier: attempt.verifier,
        grant_type: 'authorization_code',
        redirect_uri: attempt.redirectUri,
      }),
    })
    let tokenResponse = await exchangeCode(Boolean(oauthClientSecret))
    let tokenBody = await tokenResponse.json() as { access_token?: string; expires_in?: number; refresh_token?: string; error?: string; error_description?: string }
    // Desktop OAuth clients do not require a client secret. If a stale or
    // mismatched optional secret is configured, retry the code exchange using
    // the public client ID and PKCE credentials only.
    if (!tokenResponse.ok && tokenBody.error === 'invalid_client' && oauthClientSecret) {
      tokenResponse = await exchangeCode(false)
      tokenBody = await tokenResponse.json() as typeof tokenBody
    }
    if (!tokenResponse.ok || !tokenBody.access_token) {
      const message = tokenBody.error === 'invalid_client'
        ? 'Google rejected the configured OAuth client. Check that GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET (if set) belong to the same Desktop OAuth client in the active app .env file, then restart MyYoutubeRecord.'
        : tokenBody.error_description || 'Google did not return an access token.'
      throw new Error(message)
    }

    const identityResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenBody.access_token}` },
    })
    const identity = await identityResponse.json() as { email?: string; email_verified?: boolean; sub?: string }
    if (!identityResponse.ok || !identity.email || identity.email_verified !== true || !identity.sub) {
      throw new Error('Google did not provide a verified email address for this account.')
    }

    const channels: Array<{ id: string; snippet?: { title?: string; thumbnails?: Record<string, { url?: string }> } }> = []
    let pageToken = ''
    do {
      const query = new URLSearchParams({ part: 'id,snippet', mine: 'true', maxResults: '50', ...(pageToken ? { pageToken } : {}) })
      const channelsResponse = await fetch(`${apiBase}/channels?${query}`, {
        headers: { Authorization: `Bearer ${tokenBody.access_token}` },
      })
      const channelBody = await channelsResponse.json() as {
        items?: Array<{ id: string; snippet?: { title?: string; thumbnails?: Record<string, { url?: string }> } }>
        nextPageToken?: string
        error?: { message?: string }
      }
      if (!channelsResponse.ok) throw new Error(channelBody.error?.message || 'YouTube could not verify channels for this Google account.')
      channels.push(...(channelBody.items || []))
      pageToken = channelBody.nextPageToken || ''
    } while (pageToken)

    const accessibleChannels: AccessibleChannel[] = channels.map((channel) => ({
      id: channel.id,
      name: channel.snippet?.title?.trim() || 'YouTube channel',
      thumbnail: channel.snippet?.thumbnails?.high?.url || channel.snippet?.thumbnails?.medium?.url || channel.snippet?.thumbnails?.default?.url || null,
    }))
    if (accessibleChannels.length === 0) throw new Error('No accessible YouTube channels were found for this Google account.')
    verifiedSetup = {
      channels: accessibleChannels,
      email: identity.email,
      subject: identity.sub,
      expiresAt: Date.now() + (attempt.purpose === 'tags' || attempt.purpose === 'subscribers' ? Number(tokenBody.expires_in || 3600) * 1000 : 10 * 60_000),
    }
    verifiedPurpose = attempt.purpose
    if (attempt.purpose === 'tags' || attempt.purpose === 'subscribers') {
      if (!setupConfig?.completed || identity.sub !== setupConfig.googleSubject || !accessibleChannels.some((channel) => channel.id === setupConfig!.channelId)) {
        throw new Error('Reconnect the Google account that owns the saved channel to continue.')
      }
      if (attempt.purpose === 'tags') {
        tagAccessToken = tokenBody.access_token
        tagAccessExpiresAt = Date.now() + Number(tokenBody.expires_in || 3600) * 1000
        if (tokenBody.refresh_token) { tagRefreshToken = tokenBody.refresh_token; readonlyRefreshToken = tokenBody.refresh_token }
        if (!tagRefreshToken) throw new Error('Google did not provide a reusable permission. Please approve access and try again.')
        await saveOAuthTokens()
      } else {
        subscriberAccessToken = tokenBody.access_token
        subscriberAccessExpiresAt = Date.now() + Number(tokenBody.expires_in || 3600) * 1000
        if (tokenBody.refresh_token) { tagRefreshToken = tokenBody.refresh_token; readonlyRefreshToken = tokenBody.refresh_token }
        if (!readonlyRefreshToken && !tagRefreshToken) throw new Error('Google did not provide a reusable permission. Please approve access and try again.')
        await saveOAuthTokens()
      }
    }
    setupError = ''
    // The OAuth token is intentionally kept only in this callback scope and is never persisted or sent to the renderer.
    if (attempt.purpose !== 'tags' && attempt.purpose !== 'subscribers') delete tokenBody.access_token
    delete tokenBody.refresh_token
    return finishPage('Google account verified')
  } catch (error) {
    verifiedSetup = null
    verifiedPurpose = null
    setupError = setupErrorMessage(error)
    return finishPage('Google account could not be verified')
  }
})

app.post('/api/setup/complete', async (req, res) => {
  if (setupConfig?.completed) return res.status(409).json({ error: 'This user profile is already configured.' })
  if (invalidSavedSetup) return res.status(409).json({ error: 'An existing setup.json is invalid and was preserved. Back it up before configuring this profile again.' })
  if (!verifiedSetup || verifiedSetup.expiresAt <= Date.now() || verifiedPurpose !== 'setup') return res.status(403).json({ error: 'Connect and verify your Google account before saving setup.' })
  const selectedChannelId = typeof req.body?.channelId === 'string' ? req.body.channelId : ''
  const selectedChannel = verifiedSetup.channels.find((channel) => channel.id === selectedChannelId)
  if (!selectedChannel) return res.status(400).json({ error: 'Select a channel returned for the connected Google account.' })
  if (setupBusy) return res.status(409).json({ error: 'Setup is already being saved.' })

  setupBusy = true
  try {
    const config: SetupConfig = {
      completed: true,
      channelId: selectedChannel.id,
      channelName: selectedChannel.name,
      channelUrl: `https://www.youtube.com/channel/${selectedChannel.id}`,
      channelThumbnail: selectedChannel.thumbnail,
      verifiedEmail: verifiedSetup.email,
      googleSubject: verifiedSetup.subject,
      createdAt: new Date().toISOString(),
    }
    await fs.mkdir(appDataDir, { recursive: true })
    const tempFile = `${setupFile}.${randomBytes(6).toString('hex')}.tmp`
    await fs.writeFile(tempFile, JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    await fs.rename(tempFile, setupFile)
    setupConfig = config
    loggedOut = false
    invalidSavedSetup = false
    channelId = config.channelId
    verifiedSetup = null
    verifiedPurpose = null
    oauthAttempt = null
    res.json({ ok: true, channelName: config.channelName })
  } catch (error) {
    res.status(500).json({ error: setupErrorMessage(error) })
  } finally {
    setupBusy = false
  }
})

app.post('/api/setup/logout', (_req, res) => {
  if (!setupConfig?.completed) return res.status(409).json({ error: 'This user profile is not configured.' })
  void fs.mkdir(appDataDir, { recursive: true }).then(() => fs.writeFile(logoutFile, JSON.stringify({ loggedOut: true }), { encoding: 'utf8', mode: 0o600 })).then(async () => {
    loggedOut = true
    oauthAttempt = null
    verifiedSetup = null
    verifiedPurpose = null
    await clearOAuthTokens()
    setupError = ''
    res.setHeader('Cache-Control', 'no-store')
    res.json({ ok: true })
  }).catch((error) => res.status(500).json({ error: setupErrorMessage(error) }))
})

app.post('/api/setup/login', async (req, res) => {
  if (!setupConfig?.completed || !loggedOut) return res.status(409).json({ error: 'This profile is not waiting for Google sign-in.' })
  if (invalidSavedSetup) return res.status(409).json({ error: 'The saved setup is invalid and was preserved.' })
  if (!verifiedSetup || verifiedSetup.expiresAt <= Date.now() || verifiedPurpose !== 'login') return res.status(403).json({ error: 'Connect and verify your Google account before continuing.' })
  const selectedChannelId = typeof req.body?.channelId === 'string' ? req.body.channelId : ''
  const selectedChannel = verifiedSetup.channels.find((channel) => channel.id === selectedChannelId)
  if (!selectedChannel) return res.status(400).json({ error: 'Select a channel returned for the connected Google account.' })
  if (setupBusy) return res.status(409).json({ error: 'Sign-in is already being saved.' })

  setupBusy = true
  try {
    const config: SetupConfig = {
      ...setupConfig,
      channelId: selectedChannel.id,
      channelName: selectedChannel.name,
      channelUrl: `https://www.youtube.com/channel/${selectedChannel.id}`,
      channelThumbnail: selectedChannel.thumbnail,
      verifiedEmail: verifiedSetup.email,
      googleSubject: verifiedSetup.subject,
    }
    const tempFile = `${setupFile}.${randomBytes(6).toString('hex')}.tmp`
    await fs.writeFile(tempFile, JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    await fs.rename(tempFile, setupFile)
    await fs.unlink(logoutFile).catch((error) => {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error
    })
    setupConfig = config
    channelId = config.channelId
    loggedOut = false
    verifiedSetup = null
    verifiedPurpose = null
    oauthAttempt = null
    setupError = ''
    res.json({ ok: true, channelName: config.channelName, verifiedEmail: config.verifiedEmail })
  } catch (error) {
    res.status(500).json({ error: setupErrorMessage(error) })
  } finally {
    setupBusy = false
  }
})

app.post('/api/setup/reset', async (req, res) => {
  if (!setupConfig) return res.status(409).json({ error: 'This user profile is not configured.' })
  if (setupBusy) return res.status(409).json({ error: 'A setup change is already in progress.' })
  if (typeof req.body?.confirmation !== 'string' || req.body.confirmation !== 'RESET') {
    return res.status(400).json({ error: 'Type RESET to confirm clearing the saved channel setup.' })
  }
  setupBusy = true
  try {
    if (setupConfig.passwordHash && setupConfig.passwordSalt) {
      const password = typeof req.body?.password === 'string' ? req.body.password : ''
      const candidate = Buffer.from(await scrypt(password, setupConfig.passwordSalt, 64, { N: 16_384, r: 8, p: 1 }))
      const savedHash = Buffer.from(setupConfig.passwordHash, 'base64')
      if (candidate.length !== savedHash.length || !timingSafeEqual(candidate, savedHash)) {
        return res.status(401).json({ error: 'The password is incorrect.' })
      }
    } else {
      if (!verifiedSetup || verifiedSetup.expiresAt <= Date.now() || verifiedPurpose !== 'reset'
        || verifiedSetup.subject !== setupConfig.googleSubject
        || !verifiedSetup.channels.some((channel) => channel.id === setupConfig!.channelId)) {
        return res.status(403).json({ error: 'Reconnect the Google account that owns this channel before resetting setup.' })
      }
    }
    await fs.unlink(setupFile)
    setupConfig = null
    invalidSavedSetup = false
    channelId = defaultChannelId
    verifiedSetup = null
    verifiedPurpose = null
    await clearOAuthTokens()
    oauthAttempt = null
    res.json({ ok: true })
  } catch (error) {
    res.status(500).json({ error: setupErrorMessage(error) })
  } finally {
    setupBusy = false
  }
})

app.get('/api/subscribers/recent', async (_req, res) => {
  if (!setupConfig?.completed || loggedOut) return res.status(401).json({ error: 'Sign in before viewing recent subscribers.' })
  if (!subscriberAccessToken || subscriberAccessExpiresAt <= Date.now()) {
    try { await refreshAccessToken('subscribers') }
    catch (error) { return res.status(403).json({ error: setupErrorMessage(error) }) }
  }
  try {
    const url = new URL(`${apiBase}/subscriptions`)
    url.search = new URLSearchParams({ part: 'snippet,subscriberSnippet', myRecentSubscribers: 'true', maxResults: '50' }).toString()
    const response = await fetch(url, { headers: { Authorization: `Bearer ${subscriberAccessToken}` } })
    const body = await response.json() as {
      items?: Array<{ snippet?: { publishedAt?: string; title?: string }; subscriberSnippet?: { title?: string; channelId?: string; thumbnails?: Record<string, { url?: string }> } }>
      error?: { message?: string }
    }
    if (!response.ok) return res.status(response.status).json({ error: body.error?.message || 'YouTube could not return recent subscribers.' })
    const subscribers = (body.items || []).flatMap((item) => {
      const subscriber = item.subscriberSnippet
      if (!subscriber?.channelId || !subscriber.title) return []
      return [{
        channelId: subscriber.channelId,
        title: subscriber.title,
        thumbnail: subscriber.thumbnails?.high?.url || subscriber.thumbnails?.medium?.url || subscriber.thumbnails?.default?.url || null,
        subscribedAt: item.snippet?.publishedAt || null,
      }]
    })
    res.setHeader('Cache-Control', 'no-store')
    res.json({ subscribers, limited: true })
  } catch (error) {
    res.status(502).json({ error: setupErrorMessage(error) })
  }
})

app.post('/api/videos/tags', async (req, res) => {
  if (!setupConfig?.completed || loggedOut) return res.status(401).json({ error: 'Sign in before updating video tags.' })
  if (!tagAccessToken || tagAccessExpiresAt <= Date.now()) {
    try { await refreshAccessToken('tags') }
    catch (error) { return res.status(403).json({ error: setupErrorMessage(error) }) }
  }
  let operations: Array<{ videoId: string; tags: string[]; mode: 'replace' | 'append' }>
  if (req.body?.applyToAll === true) {
    if (!Array.isArray(req.body.tags) || req.body.tags.some((tag: unknown) => typeof tag !== 'string')) {
      return res.status(400).json({ error: 'Enter valid common tags before applying them to all videos.' })
    }
    const commonTags = [...new Set((req.body.tags as string[]).map((tag) => tag.trim()).filter(Boolean))]
    const commonLength = commonTags.reduce((sum, tag) => sum + tag.length + (tag.includes(' ') ? 2 : 0), 0) + Math.max(0, commonTags.length - 1)
    if (commonLength > 500) return res.status(400).json({ error: `Common tags exceed YouTube's 500 character limit (${commonLength}/500).` })
    operations = []
    try {
      const channelUrl = new URL(`${apiBase}/channels`)
      channelUrl.search = new URLSearchParams({ part: 'id,contentDetails', mine: 'true' }).toString()
      const channelResponse = await fetch(channelUrl, { headers: { Authorization: `Bearer ${tagAccessToken}` } })
      const channelBody = await channelResponse.json() as { items?: Array<{ id: string; contentDetails?: { relatedPlaylists?: { uploads?: string } } }>; error?: { message?: string } }
      const ownedChannel = channelBody.items?.find((item) => item.id === setupConfig!.channelId)
      const uploadsId = ownedChannel?.contentDetails?.relatedPlaylists?.uploads
      if (!channelResponse.ok || !uploadsId) throw new Error(channelBody.error?.message || 'Could not find the channel uploads playlist.')
      let pageToken = ''
      do {
        const playlistUrl = new URL(`${apiBase}/playlistItems`)
        playlistUrl.search = new URLSearchParams({ part: 'contentDetails', playlistId: uploadsId, maxResults: '50', ...(pageToken ? { pageToken } : {}) }).toString()
        const playlistResponse = await fetch(playlistUrl, { headers: { Authorization: `Bearer ${tagAccessToken}` } })
        const playlistBody = await playlistResponse.json() as { items?: Array<{ contentDetails?: { videoId?: string } }>; nextPageToken?: string; error?: { message?: string } }
        if (!playlistResponse.ok) throw new Error(playlistBody.error?.message || 'Could not list all channel videos.')
        operations.push(...(playlistBody.items || []).flatMap((item) => item.contentDetails?.videoId ? [{ videoId: item.contentDetails.videoId, tags: commonTags, mode: 'replace' as const }] : []))
        pageToken = playlistBody.nextPageToken || ''
      } while (pageToken)
      if (!operations.length) return res.status(400).json({ error: 'No videos were found in the channel uploads playlist.' })
    } catch (error) {
      return res.status(502).json({ error: setupErrorMessage(error) })
    }
  } else {
    const requestOperations = req.body?.operations
    if (!Array.isArray(requestOperations) || requestOperations.length === 0 || requestOperations.length > 2000) {
      return res.status(400).json({ error: 'Choose at least one video to update.' })
    }
    if (requestOperations.some((operation: any) => !operation || typeof operation.videoId !== 'string'
      || !/^[A-Za-z0-9_-]{11}$/.test(operation.videoId)
      || !Array.isArray(operation.tags) || operation.tags.some((tag: unknown) => typeof tag !== 'string')
      || !['replace', 'append'].includes(operation.mode))) {
      return res.status(400).json({ error: 'The video tag update request is invalid.' })
    }
    operations = requestOperations
  }
  const uniqueOperations = [...new Map(operations.map((operation) => [operation.videoId, operation] as const)).values()]
  let updated = 0
  try {
    for (let index = 0; index < uniqueOperations.length; index += 50) {
      const batch = uniqueOperations.slice(index, index + 50)
      const videoUrl = new URL(`${apiBase}/videos`)
      videoUrl.search = new URLSearchParams({ part: 'snippet', id: batch.map((operation) => operation.videoId).join(',') }).toString()
      const videoResponse = await fetch(videoUrl, { headers: { Authorization: `Bearer ${tagAccessToken}` } })
      const videoBody = await videoResponse.json() as { items?: Array<{ id: string; snippet?: { title?: string; description?: string; categoryId?: string; defaultLanguage?: string; tags?: string[]; channelId?: string } }>; error?: { message?: string } }
      if (!videoResponse.ok) throw new Error(videoBody.error?.message || 'YouTube could not read the selected video details.')
      const details = new Map((videoBody.items || []).map((video) => [video.id, video]))
      for (const operation of batch) {
        const video = details.get(operation.videoId)
        const snippet = video?.snippet
        if (!video || !snippet || snippet.channelId !== setupConfig.channelId || !snippet.title || !snippet.categoryId) {
          throw new Error(`Could not confirm video ${operation.videoId} belongs to the selected channel.`)
        }
        const requestedTags = operation.tags.map((tag) => tag.trim()).filter(Boolean)
        const finalTags = operation.mode === 'append'
          ? [...new Set([...(snippet.tags || []), ...requestedTags])]
          : [...new Set(requestedTags)]
        const tagLength = finalTags.reduce((sum, tag) => sum + tag.length + (tag.includes(' ') ? 2 : 0), 0) + Math.max(0, finalTags.length - 1)
        if (tagLength > 500) throw new Error(`Tag limit exceeded for “${snippet.title}” (${tagLength}/500 characters).`)
        const updateUrl = new URL(`${apiBase}/videos`)
        updateUrl.search = new URLSearchParams({ part: 'snippet' }).toString()
        const updateResponse = await fetch(updateUrl, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${tagAccessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: video.id, snippet: {
            title: snippet.title,
            description: snippet.description || '',
            categoryId: snippet.categoryId,
            ...(snippet.defaultLanguage ? { defaultLanguage: snippet.defaultLanguage } : {}),
            tags: finalTags,
          } }),
        })
        const updateBody = await updateResponse.json() as { error?: { message?: string; errors?: Array<{ reason?: string }> } }
        if (!updateResponse.ok) {
          const reason = updateBody.error?.errors?.[0]?.reason
          if (reason === 'invalidTags') throw new Error(`YouTube rejected tags for “${snippet.title}”: the tag character limit or a tag value is invalid. ${updateBody.error.message || ''}`.trim())
          throw new Error(`Could not update “${snippet.title}”: ${updateBody.error?.message || 'YouTube rejected the update.'}`)
        }
        updated += 1
      }
    }
    res.json({ ok: true, updated })
  } catch (error) {
    res.status(502).json({ error: setupErrorMessage(error), updated })
  }
})

type ApiError = { error?: { message?: string; errors?: Array<{ reason?: string }> } }
type ChannelResponse = { items?: Array<{ id: string; snippet: { title: string; description?: string; thumbnails?: Record<string, { url: string }> }; statistics: { subscriberCount?: string; videoCount?: string; viewCount?: string }; contentDetails: { relatedPlaylists: { uploads: string } } }> }
type PlaylistResponse = { items?: Array<{ snippet: { title: string; publishedAt: string; thumbnails?: Record<string, { url: string }> }; contentDetails: { videoId: string } }>; nextPageToken?: string }
type VideosResponse = { items?: Array<{ id: string; snippet: { title: string; publishedAt: string; tags?: string[]; thumbnails?: Record<string, { url: string }> }; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string }; contentDetails?: { duration?: string }; status?: { privacyStatus?: 'public' | 'unlisted' | 'private' } }> }

async function youtube<T>(resource: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`${apiBase}/${resource}`)
  Object.entries({ ...params, key: apiKey! }).forEach(([key, value]) => url.searchParams.set(key, value))
  const response = await fetch(url)
  const body = await response.json() as T & ApiError
  if (!response.ok) {
    const reason = body.error?.errors?.[0]?.reason
    if (reason === 'quotaExceeded') throw new Error('The YouTube Data API quota has been reached. Try again later or check your Google Cloud quota.')
    if (reason === 'keyInvalid' || reason === 'badRequest') throw new Error('The YouTube API key is invalid or not configured for YouTube Data API v3.')
    throw new Error(body.error?.message || `YouTube API request failed (${response.status}).`)
  }
  return body
}

function formatDuration(value?: string): string | null {
  if (!value) return null
  const match = value.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/)
  if (!match) return null
  const hours = Number(match[1] || 0)
  const minutes = Number(match[2] || 0)
  const seconds = Number(match[3] || 0)
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}` : `${minutes}:${String(seconds).padStart(2, '0')}`
}

function thumbnail(thumbnails?: Record<string, { url: string }>): string | null {
  return thumbnails?.medium?.url || thumbnails?.high?.url || thumbnails?.default?.url || null
}

app.get('/api/health', (_req, res) => res.json({ ok: true }))

// Serve channel avatars from this origin so browser cross-origin response blocking
// does not hide an otherwise valid YouTube thumbnail.
app.get('/api/channel-thumbnail', async (req, res) => {
  const rawUrl = req.query.url
  if (typeof rawUrl !== 'string') {
    res.status(400).end()
    return
  }
  let imageUrl: URL
  try {
    imageUrl = new URL(rawUrl)
  } catch {
    res.status(400).end()
    return
  }
  if (imageUrl.protocol !== 'https:' || !['yt3.ggpht.com', 'yt3.googleusercontent.com'].includes(imageUrl.hostname)) {
    res.status(400).end()
    return
  }
  try {
    const image = await fetch(imageUrl, { headers: { Accept: 'image/avif,image/webp,image/*,*/*;q=0.8' } })
    const contentType = image.headers.get('content-type') || ''
    if (!image.ok || !contentType.startsWith('image/')) {
      res.status(502).end()
      return
    }
    res.setHeader('Content-Type', contentType)
    res.setHeader('Cache-Control', 'public, max-age=3600')
    res.send(Buffer.from(await image.arrayBuffer()))
  } catch {
    res.status(502).end()
  }
})

app.get('/api/channel', async (_req, res) => {
  if (loggedOut) {
    res.status(401).json({ error: 'Sign in with Google to continue to the dashboard.' })
    return
  }
  if (!channelId) {
    res.status(409).json({ error: 'Complete the one-time channel setup before loading analytics.' })
    return
  }
  if (!apiKey) {
    const envPath = process.env.APP_CONFIG_DIR ? path.join(process.env.APP_CONFIG_DIR, '.env') : '.env'
    res.status(503).json({ error: `YouTube API is not configured. Add YOUTUBE_API_KEY to ${envPath}; see README.md for setup.` })
    return
  }
  try {
    const channelResult = await youtube<ChannelResponse>('channels', { part: 'snippet,statistics,contentDetails', id: channelId })
    const channel = channelResult.items?.[0]
    if (!channel) {
      res.status(404).json({ error: `No channel found for ID ${channelId}. Check YOUTUBE_CHANNEL_ID in your .env file.` })
      return
    }

    // The uploads playlist is the canonical way to enumerate every video belonging to a channel.
    // Keep requesting pages until YouTube stops returning nextPageToken.
    const playlistItems: NonNullable<PlaylistResponse['items']> = []
    let pageToken: string | undefined
    do {
      const page = await youtube<PlaylistResponse>('playlistItems', {
        part: 'snippet,contentDetails', playlistId: channel.contentDetails.relatedPlaylists.uploads,
        maxResults: '50', ...(pageToken ? { pageToken } : {}),
      })
      playlistItems.push(...(page.items || []))
      pageToken = page.nextPageToken
    } while (pageToken)

    const ids = [...new Set(playlistItems.map((item) => item.contentDetails.videoId).filter(Boolean))]
    const details: NonNullable<VideosResponse['items']> = []
    // videos.list accepts at most 50 IDs per request.
    for (let index = 0; index < ids.length; index += 50) {
      const result = await youtube<VideosResponse>('videos', { part: 'snippet,statistics,contentDetails,status', id: ids.slice(index, index + 50).join(',') })
      details.push(...(result.items || []))
    }

    const detailsById = new Map(details.map((item) => [item.id, item]))
    const refreshedAt = new Date().toISOString()
    const videos = playlistItems.flatMap((item) => {
      const id = item.contentDetails.videoId
      const detail = detailsById.get(id)
      // Video metadata may disappear between playlist enumeration and lookup. Preserve the row
      // with N/A metrics instead of silently dropping it.
      return [{
        id,
        title: detail?.snippet.title || item.snippet.title,
        tags: detail?.snippet.tags || [],
        publishedAt: detail?.snippet.publishedAt || item.snippet.publishedAt,
        views: detail?.statistics?.viewCount != null ? Number(detail.statistics.viewCount) : null,
        likes: detail?.statistics?.likeCount != null ? Number(detail.statistics.likeCount) : null,
        comments: detail?.statistics?.commentCount != null ? Number(detail.statistics.commentCount) : null,
        visibility: detail ? (detail.status?.privacyStatus === 'unlisted' ? 'Unlisted' : detail.status?.privacyStatus === 'private' ? 'Private' : 'Public') : 'Unavailable',
        duration: detail ? formatDuration(detail.contentDetails?.duration) : null,
        lastUpdated: refreshedAt,
        thumbnail: thumbnail(detail?.snippet.thumbnails || item.snippet.thumbnails),
        url: `https://www.youtube.com/watch?v=${id}`,
      }]
    })

    res.setHeader('Cache-Control', 'no-store')
  res.json({
      channel: {
        id: channel.id, title: channel.snippet.title, description: channel.snippet.description || '',
        thumbnail: thumbnail(channel.snippet.thumbnails),
        subscribers: channel.statistics.subscriberCount == null ? null : Number(channel.statistics.subscriberCount),
        videoCount: videos.length,
        viewCount: Number(channel.statistics.viewCount || 0),
      },
      videos,
      refreshedAt,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message === 'fetch failed') {
      console.error('YouTube Data API network request failed:', error instanceof Error ? error.cause : 'unknown cause')
      res.status(502).json({ error: 'The backend could not reach YouTube Data API. Check your internet connection, then refresh. If it continues, check the server terminal for the network error.' })
      return
    }
    res.status(502).json({ error: message || 'Unable to fetch YouTube channel data.' })
  }
})

const clientDist = path.resolve(process.env.CLIENT_DIST_DIR || path.join(process.cwd(), 'dist'))
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(clientDist))
  app.get('*', (_req, res) => res.sendFile(path.join(clientDist, 'index.html')))
}

void readSetup().then((saved) => {
  setupConfig = saved
  channelId = saved?.channelId || defaultChannelId
  return readLogoutState()
}).then((isLoggedOut) => {
  loggedOut = isLoggedOut
  return isLoggedOut ? clearOAuthTokens() : readOAuthTokens()
}).then(() => {
  return readInstagramToken().then(() => new Promise<void>((resolve) => {
    server = app.listen(port, host, () => {
      const address = server?.address()
      const listeningPort = address && typeof address === 'object' ? address.port : port
      console.log(`YouTube analytics server listening on http://${host}:${listeningPort}`)
      resolve()
    })
  }))
}).then(() => startInstagramCallbackListener()).then(() => {
  const address = server?.address()
  const listeningPort = address && typeof address === 'object' ? address.port : port
  if (process.send) process.send({
    type: 'server-ready',
    port: listeningPort,
    instagramCallbackConfigured: Boolean(instagramAppId && instagramAppSecret),
    instagramCallbackReady,
    instagramCallbackPort,
  })
}).catch((error) => {
  console.error('Unable to read the saved MyYoutubeRecord setup:', error)
  process.exitCode = 1
})

process.on('message', (message: unknown) => {
  if (message && typeof message === 'object' && 'type' in message && message.type === 'shutdown') {
    instagramCallbackServer?.close()
    if (server) server.close(() => process.exit(0))
    else process.exit(0)
  }
})
