// ============================================================================
// Media Vid — SEALED AUTHENTICATION CORE (auth-core.mjs)
// ----------------------------------------------------------------------------
// Everything that controls who may use Media Vid lives in this one file:
//   - the Supabase project connection (URL + publishable key, hardcoded below)
//   - sign-up, sign-in, e-mail verification, resend, sign-out and session logic
//   - the request auth gate (every route except the public ones below is denied)
//   - the sign-in / sign-up page itself (embedded HTML/CSS/JS, served from memory)
//
// Rules:
//   - Supabase settings are NOT read from environment variables or config files.
//   - The login page is NOT read from public/ — deleting or editing files there
//     cannot remove or change the sign-in / sign-up screen.
//   - server.mjs checks the SHA-256 of this file at startup (AUTH_CORE_SHA256)
//     and refuses to start if it is missing or modified, then runs a live
//     self-test to prove the gate blocks signed-out requests.
//
// Only the public publishable key belongs here (it is a browser-safe client
// key; Postgres RLS protects the data). Never put a secret/service_role key or
// a Supabase Management API token in this file.
// ============================================================================

import crypto from 'node:crypto';

export const AUTH_BACKEND = Object.freeze({
  projectRef: 'jbfykzhlhvcmtwijpgbz',
  supabaseUrl: 'https://jbfykzhlhvcmtwijpgbz.supabase.co',
  publishableKey: 'sb_publishable_RZQx0CSHVrFbWMAGc2v6Eg_IPmWBfR9',
});

// Hard fail if the hardcoded connection ever stops pointing at the real project.
if (
  AUTH_BACKEND.supabaseUrl !== `https://${AUTH_BACKEND.projectRef}.supabase.co` ||
  !/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(AUTH_BACKEND.publishableKey)
) {
  throw new Error('Auth backend constants are invalid');
}

// ---------------------------------------------------------------------------
// Small HTTP helpers (kept local so this module has no dependencies)
// ---------------------------------------------------------------------------
function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Payload too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

// ============================================================
// Supabase Auth + Database (accounts, preferences, activity log)
// - Users sign up / sign in through Supabase Auth (GoTrue REST API).
// - Sessions live in an HttpOnly cookie; the server verifies the access token
//   with Supabase and silently refreshes it when it expires.
// - Profiles, preferences and activity are stored in Supabase Postgres and
//   accessed through PostgREST with the user's own token (RLS enforced).
// ============================================================
const SUPABASE_URL = AUTH_BACKEND.supabaseUrl.replace(/\/+$/, '');
const SUPABASE_PUBLISHABLE_KEY = AUTH_BACKEND.publishableKey;
const SESSION_COOKIE = 'me_session';
const SESSION_QUERY_PARAM = '_st';
const SESSION_HANDOFF_PARAM = '_h';
const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days
const HANDOFF_TTL_MS = 90 * 1000; // short-lived one-time navigation handoff
const sessionHandoffs = new Map(); // handoff code -> { session, expiresAt }
const PASSWORD_MIN_LENGTH = 8;
const AUTH_USER_CACHE_MS = 30 * 1000;
const PREF_SORT_FIELDS = new Set(['name', 'mtimeMs', 'size', 'typeLabel']);

const authUserCache = new Map(); // access token -> { user, cacheUntil }
const authRefreshInflight = new Map(); // refresh token -> Promise<session|null>
const authRefreshRotated = new Map(); // rotated refresh token -> { session, cacheUntil }
const pendingPreferences = new Map(); // user id -> { prefs, expiresAt } (chosen at sign-up, applied once the email is verified)
const PENDING_PREFS_TTL_MS = 24 * 60 * 60 * 1000;
const AUTH_CONFIRM_TYPES = new Set(['signup', 'email', 'magiclink', 'invite', 'recovery', 'email_change']);

function cacheAuthUser(accessToken, user) {
  if (authUserCache.size > 500) authUserCache.clear();
  authUserCache.set(accessToken, { user, cacheUntil: Date.now() + AUTH_USER_CACHE_MS });
}

function rememberPendingPreferences(userId, prefs) {
  if (!userId || !prefs) return;
  if (pendingPreferences.size > 500) {
    const now = Date.now();
    for (const [key, value] of pendingPreferences) if (value.expiresAt <= now) pendingPreferences.delete(key);
    if (pendingPreferences.size > 500) pendingPreferences.clear();
  }
  pendingPreferences.set(userId, { prefs, expiresAt: Date.now() + PENDING_PREFS_TTL_MS });
}

// Returns and forgets the preferences captured when the account was created
function takePendingPreferences(userId) {
  const entry = pendingPreferences.get(userId);
  if (!entry) return null;
  pendingPreferences.delete(userId);
  return entry.expiresAt > Date.now() ? entry.prefs : null;
}

async function supabaseFetch(pathname, { method = 'GET', token, body, headers = {} } = {}) {
  const finalHeaders = { apikey: SUPABASE_PUBLISHABLE_KEY, ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined && !finalHeaders['Content-Type']) finalHeaders['Content-Type'] = 'application/json';
  const res = await fetch(`${SUPABASE_URL}${pathname}`, {
    method,
    headers: finalHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  return { ok: res.ok, status: res.status, data };
}

function normalizeUser(raw) {
  if (!raw || !raw.id) return null;
  const email = String(raw.email || '');
  const metaName = raw.user_metadata && typeof raw.user_metadata.display_name === 'string'
    ? raw.user_metadata.display_name.trim()
    : '';
  return {
    id: raw.id,
    email,
    displayName: metaName || (email ? email.split('@')[0] : 'User'),
    createdAt: raw.created_at || null,
    lastSignInAt: raw.last_sign_in_at || null,
  };
}

function publicUser(user, profile) {
  return {
    id: user.id,
    email: (profile && profile.email) || user.email,
    displayName: (profile && profile.display_name) || user.displayName,
    createdAt: (profile && profile.created_at) || user.createdAt,
    lastLoginAt: (profile && profile.last_login_at) || null,
  };
}

function toSession(data) {
  if (!data || typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string') return null;
  const expiresAt = Number(data.expires_at) || Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600);
  return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresAt };
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    const raw = part.slice(idx + 1).trim();
    try { out[key] = decodeURIComponent(raw); } catch { out[key] = raw; }
  }
  return out;
}

function encodeSessionCookie(session) {
  return Buffer.from(JSON.stringify({ a: session.accessToken, r: session.refreshToken, e: session.expiresAt }), 'utf8').toString('base64url');
}

function decodeSessionCookie(raw) {
  try {
    const j = JSON.parse(Buffer.from(String(raw || ''), 'base64url').toString('utf8'));
    if (!j || typeof j.a !== 'string' || typeof j.r !== 'string' || typeof j.e !== 'number') return null;
    return { accessToken: j.a, refreshToken: j.r, expiresAt: j.e };
  } catch {
    return null;
  }
}

function isSecureRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return Boolean(req.socket && req.socket.encrypted) || proto === 'https';
}

function buildSessionCookie(req, value, maxAge) {
  const parts = [`${SESSION_COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  if (isSecureRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

function setSessionCookie(req, res, session) {
  res.setHeader('Set-Cookie', buildSessionCookie(req, encodeSessionCookie(session), SESSION_MAX_AGE));
}

function clearSessionCookie(req, res) {
  res.setHeader('Set-Cookie', buildSessionCookie(req, '', 0));
}

function issueHandoff(session) {
  const now = Date.now();
  for (const [code, entry] of sessionHandoffs) {
    if (entry.expiresAt <= now) sessionHandoffs.delete(code);
  }
  while (sessionHandoffs.size > 500) {
    const oldest = sessionHandoffs.keys().next().value;
    if (oldest === undefined) break;
    sessionHandoffs.delete(oldest);
  }
  const code = crypto.randomBytes(24).toString('base64url');
  sessionHandoffs.set(code, { session, expiresAt: now + HANDOFF_TTL_MS });
  return code;
}

function takeHandoff(code) {
  if (!code) return null;
  const entry = sessionHandoffs.get(code);
  if (!entry) return null;
  sessionHandoffs.delete(code);
  if (entry.expiresAt <= Date.now()) return null;
  return entry.session;
}

function requestUrlFor(req) {
  try {
    return new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    return null;
  }
}

function requestSessionCandidates(req, urlObj) {
  const candidates = [];
  const authorization = String(req.headers.authorization || '');
  const bearer = authorization.match(/^Bearer\s+(.+)$/i);
  if (bearer && bearer[1].trim()) candidates.push({ raw: bearer[1].trim(), transport: 'header' });
  const headerToken = req.headers['x-session-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    candidates.push({ raw: headerToken.trim(), transport: 'header' });
  }
  if (urlObj && urlObj.searchParams) {
    const queryToken = urlObj.searchParams.get(SESSION_QUERY_PARAM);
    if (queryToken && queryToken.trim()) candidates.push({ raw: queryToken.trim(), transport: 'query' });
  }
  const cookieToken = parseCookies(req)[SESSION_COOKIE];
  if (cookieToken) candidates.push({ raw: cookieToken, transport: 'cookie' });
  return candidates;
}

async function validateSessionToken(session) {
  let current = session;
  let refreshed = false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (current.expiresAt <= nowSec + 30) {
    const next = await refreshSupabaseSession(current);
    if (!next) return null;
    current = next;
    refreshed = true;
  }
  let user = await verifyAccessToken(current.accessToken);
  if (!user && !refreshed) {
    const next = await refreshSupabaseSession(current);
    if (next) {
      current = next;
      refreshed = true;
      user = await verifyAccessToken(current.accessToken);
    }
  }
  if (!user) return null;
  return { user, session: current, refreshed };
}

async function verifyAccessToken(accessToken) {
  const now = Date.now();
  const cached = authUserCache.get(accessToken);
  if (cached && cached.cacheUntil > now) return cached.user;
  const r = await supabaseFetch('/auth/v1/user', { token: accessToken }).catch(() => null);
  if (!r || !r.ok) return null;
  const user = normalizeUser(r.data);
  if (!user) return null;
  cacheAuthUser(accessToken, user);
  return user;
}

async function refreshSupabaseSession(session) {
  const key = session.refreshToken;
  // A refresh token that was just rotated still resolves to its new session, so
  // parallel requests carrying the previous cookie do not trip reuse detection.
  const rotated = authRefreshRotated.get(key);
  if (rotated && rotated.cacheUntil > Date.now()) return rotated.session;
  if (authRefreshInflight.has(key)) return authRefreshInflight.get(key);
  const pending = (async () => {
    const r = await supabaseFetch('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      body: { refresh_token: key },
    }).catch(() => null);
    if (!r || !r.ok) return null;
    const next = toSession(r.data);
    if (next) {
      if (authRefreshRotated.size > 500) authRefreshRotated.clear();
      authRefreshRotated.set(key, { session: next, cacheUntil: Date.now() + 2 * 60 * 1000 });
    }
    return next;
  })().finally(() => authRefreshInflight.delete(key));
  authRefreshInflight.set(key, pending);
  return pending;
}

// Resolves the signed-in user from the session cookie, a one-time navigation
// handoff code (?_h=), or a bearer/query session token (Authorization: Bearer,
// X-Session-Token, ?_st=). The token transports keep login working in embedded
// previews/proxies that strip Cookie headers, and refresh tokens when needed.
async function resolveSession(req, res, urlObj = null) {
  const url = urlObj || requestUrlFor(req);

  const handoffCode = url && url.searchParams ? url.searchParams.get(SESSION_HANDOFF_PARAM) : '';
  if (handoffCode) {
    const handed = takeHandoff(handoffCode);
    if (handed) {
      const result = await validateSessionToken(handed);
      if (result) {
        setSessionCookie(req, res, result.session);
        res.setHeader('X-Session-Token', encodeSessionCookie(result.session));
        return { user: result.user, session: result.session, transport: 'handoff' };
      }
    }
  }

  let sawCookie = false;
  for (const candidate of requestSessionCandidates(req, url)) {
    if (candidate.transport === 'cookie') sawCookie = true;
    const decoded = decodeSessionCookie(candidate.raw);
    if (!decoded) continue;
    const result = await validateSessionToken(decoded);
    if (!result) continue;
    if (candidate.transport === 'cookie') {
      if (result.refreshed) setSessionCookie(req, res, result.session);
      return { user: result.user, session: result.session, transport: 'cookie' };
    }
    if (result.refreshed) setSessionCookie(req, res, result.session);
    res.setHeader('X-Session-Token', encodeSessionCookie(result.session));
    return { user: result.user, session: result.session, transport: candidate.transport };
  }
  if (sawCookie) clearSessionCookie(req, res);
  return null;
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) && value.length <= 254;
}

function mapAuthError(result, mode) {
  const d = (result && result.data) || {};
  const code = String(d.error_code || d.code || d.error || '').toLowerCase();
  const msg = String(d.msg || d.message || d.error_description || '').toLowerCase();
  if (result && result.status === 429) {
    return mode === 'signup'
      ? 'We could not send the verification email right now. Please wait a few minutes and try again.'
      : 'Too many attempts right now. Please wait a moment and try again.';
  }
  if (code.includes('already') || code.includes('exists') || msg.includes('already registered') || msg.includes('already been registered')) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (code.includes('weak_password') || msg.includes('password')) {
    return `Choose a stronger password (at least ${PASSWORD_MIN_LENGTH} characters).`;
  }
  if (code.includes('email_not_confirmed') || msg.includes('not confirmed')) {
    return 'Please confirm your email address before signing in.';
  }
  if (code.includes('invalid_credentials') || msg.includes('invalid login')) {
    return 'Incorrect email or password.';
  }
  if (code.includes('email_address_invalid') || msg.includes('unable to validate email')) {
    return 'Enter a valid email address.';
  }
  if (msg.includes('rate limit') || code.includes('rate_limit') || code.includes('over_email_send_rate_limit') || msg.includes('security purposes')) {
    return 'Too many emails requested right now. Please wait a few minutes and try again.';
  }
  if (msg.includes('error sending') || msg.includes('smtp') || msg.includes('confirmation email')) {
    return 'We could not send the verification email right now. Please try again in a moment.';
  }
  return mode === 'signup' ? 'Could not create the account. Please try again.' : 'Could not sign in. Please try again.';
}

function mapAuthErrorStatus(result) {
  if (result.status === 429) return 429;
  const d = result.data || {};
  const code = String(d.error_code || d.code || d.error || '').toLowerCase();
  const msg = String(d.msg || d.message || '').toLowerCase();
  if (code.includes('already') || code.includes('exists') || msg.includes('already registered') || msg.includes('already been registered')) return 409;
  if (result.status === 400 || result.status === 422) return 400;
  return 502;
}

async function fetchProfile(auth) {
  const r = await supabaseFetch(
    `/rest/v1/profiles?id=eq.${encodeURIComponent(auth.user.id)}&select=id,email,display_name,created_at,last_login_at`,
    { token: auth.session.accessToken }
  ).catch(() => null);
  if (!r || !r.ok || !Array.isArray(r.data)) return null;
  return r.data[0] || null;
}

const PREF_COLUMNS = 'theme,view_mode,sort_field,sort_asc,inspector_open';

function normalizePreferencesRow(row) {
  if (!row) return null;
  return {
    theme: row.theme,
    viewMode: row.view_mode,
    sortField: row.sort_field,
    sortAsc: row.sort_asc,
    inspectorOpen: row.inspector_open,
  };
}

async function fetchPreferences(auth) {
  const r = await supabaseFetch(
    `/rest/v1/user_preferences?user_id=eq.${encodeURIComponent(auth.user.id)}&select=${PREF_COLUMNS}`,
    { token: auth.session.accessToken }
  ).catch(() => null);
  const row = r && r.ok && Array.isArray(r.data) ? r.data[0] : null;
  return normalizePreferencesRow(row);
}

// Upserts the user's preferences and returns the stored row
async function upsertPreferences(auth, prefs) {
  const r = await supabaseFetch(`/rest/v1/user_preferences?on_conflict=user_id&select=${PREF_COLUMNS}`, {
    method: 'POST',
    token: auth.session.accessToken,
    body: { user_id: auth.user.id, ...prefs },
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
  }).catch(() => null);
  const row = r && r.ok && Array.isArray(r.data) ? r.data[0] : null;
  if (row) return normalizePreferencesRow(row);
  return fetchPreferences(auth);
}

function sanitizePreferences(body) {
  if (!body || typeof body !== 'object') return null;
  const out = {};
  if (body.theme === 'light' || body.theme === 'dark') out.theme = body.theme;
  if (body.viewMode === 'grid' || body.viewMode === 'details') out.view_mode = body.viewMode;
  if (PREF_SORT_FIELDS.has(body.sortField)) out.sort_field = body.sortField;
  if (typeof body.sortAsc === 'boolean') out.sort_asc = body.sortAsc;
  if (typeof body.inspectorOpen === 'boolean') out.inspector_open = body.inspectorOpen;
  return Object.keys(out).length ? out : null;
}

// Records the sign-in time and returns the user's profile row
async function markLoginAndGetProfile(auth) {
  const r = await supabaseFetch(
    `/rest/v1/profiles?id=eq.${encodeURIComponent(auth.user.id)}&select=id,email,display_name,created_at,last_login_at`,
    {
      method: 'PATCH',
      token: auth.session.accessToken,
      body: { last_login_at: new Date().toISOString() },
      headers: { Prefer: 'return=representation' },
    }
  ).catch(() => null);
  if (r && r.ok && Array.isArray(r.data) && r.data[0]) return r.data[0];
  return fetchProfile(auth);
}

// Fire-and-forget audit trail in Supabase (never blocks or breaks the request)
export function logActivity(auth, action, detail = {}) {
  if (!auth || !auth.user || !auth.session) return;
  supabaseFetch('/rest/v1/activity_log', {
    method: 'POST',
    token: auth.session.accessToken,
    body: { user_id: auth.user.id, action, detail },
    headers: { Prefer: 'return=minimal' },
  }).catch(() => {});
}

async function handleAuthSignup(req, res) {
  const body = await readJsonBody(req);
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const displayName = String(body.displayName || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60);

  if (!isValidEmail(email)) return sendJson(res, 400, { error: 'Enter a valid email address.' });
  if (password.length < PASSWORD_MIN_LENGTH) {
    return sendJson(res, 400, { error: `Password must be at least ${PASSWORD_MIN_LENGTH} characters.` });
  }
  if (password.length > 128) return sendJson(res, 400, { error: 'Password is too long (128 characters max).' });

  const r = await supabaseFetch('/auth/v1/signup', {
    method: 'POST',
    body: { email, password, data: displayName ? { display_name: displayName } : {} },
  }).catch(() => ({ ok: false, status: 0, data: null }));
  if (!r.ok) return sendJson(res, mapAuthErrorStatus(r), { error: mapAuthError(r, 'signup') });

  const session = toSession(r.data);
  if (!session) {
    // Email confirmation is required before a session can start. The account is
    // created (the DB trigger seeds profile + defaults) and Supabase emails a
    // verification link. Preferences chosen on this device are applied once the
    // user opens that link (or signs in for the first time afterwards).
    const pendingRaw = (r.data && r.data.user) || r.data;
    const pendingUser = normalizeUser(pendingRaw);
    const initialPrefs = sanitizePreferences(body.preferences);
    if (pendingUser && initialPrefs) rememberPendingPreferences(pendingUser.id, initialPrefs);
    // For an email that already has an account, Supabase answers with an
    // obfuscated user (no identities) and does not send mail, to avoid leaking
    // which addresses are registered.
    const alreadyRegistered = Array.isArray(pendingRaw && pendingRaw.identities) && pendingRaw.identities.length === 0;
    return sendJson(res, 200, {
      ok: true,
      needsConfirmation: true,
      email,
      message: alreadyRegistered
        ? 'If that email is not registered yet, we just sent it a verification link. Check your inbox and spam folder.'
        : 'Account created. We sent a verification link to your email. Open it to activate your account, then sign in.',
    });
  }

  const user = normalizeUser(r.data.user) || await verifyAccessToken(session.accessToken);
  if (!user) return sendJson(res, 502, { error: 'Account created, but the session could not be verified. Try signing in.' });
  cacheAuthUser(session.accessToken, user);

  const auth = { user, session };
  setSessionCookie(req, res, session);
  logActivity(auth, 'auth.signup', { email });

  // Carry over the Explorer preferences of this device for brand-new accounts
  const initialPrefs = sanitizePreferences(body.preferences);
  const [profile, preferences] = await Promise.all([
    markLoginAndGetProfile(auth),
    initialPrefs ? upsertPreferences(auth, initialPrefs) : fetchPreferences(auth),
  ]);
  return sendJson(res, 201, {
    ok: true,
    user: publicUser(user, profile),
    preferences,
    sessionToken: encodeSessionCookie(session),
    handoff: issueHandoff(session),
  });
}

async function handleAuthLogin(req, res) {
  const body = await readJsonBody(req);
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (!email || !password) return sendJson(res, 400, { error: 'Enter your email and password.' });

  const r = await supabaseFetch('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email, password },
  }).catch(() => ({ ok: false, status: 0, data: null }));
  if (!r.ok) {
    const d = r.data || {};
    const code = String(d.error_code || d.error || '').toLowerCase();
    if (r.status === 429) return sendJson(res, 429, { error: 'Too many sign-in attempts. Please wait a moment and try again.' });
    if (code.includes('email_not_confirmed')) {
      return sendJson(res, 403, {
        error: 'Please confirm your email address before signing in. Check your inbox for the verification link.',
        code: 'EMAIL_NOT_CONFIRMED',
      });
    }
    if (r.status === 400 || r.status === 401) return sendJson(res, 401, { error: 'Incorrect email or password.' });
    return sendJson(res, 502, { error: 'Could not reach the authentication service. Please try again.' });
  }

  const session = toSession(r.data);
  if (!session) return sendJson(res, 502, { error: 'Unexpected response from the authentication service.' });
  const user = normalizeUser(r.data.user) || await verifyAccessToken(session.accessToken);
  if (!user) return sendJson(res, 502, { error: 'Could not read the signed-in user.' });
  cacheAuthUser(session.accessToken, user);

  const auth = { user, session };
  setSessionCookie(req, res, session);
  logActivity(auth, 'auth.login', { email });
  const pending = takePendingPreferences(user.id);
  const [profile, preferences] = await Promise.all([
    markLoginAndGetProfile(auth),
    pending ? upsertPreferences(auth, pending) : fetchPreferences(auth),
  ]);
  return sendJson(res, 200, {
    ok: true,
    user: publicUser(user, profile),
    preferences,
    sessionToken: encodeSessionCookie(session),
    handoff: issueHandoff(session),
  });
}

async function handleAuthLogout(req, res, urlObj) {
  const auth = await resolveSession(req, res, urlObj);
  clearSessionCookie(req, res);
  if (auth) {
    authUserCache.delete(auth.session.accessToken);
    logActivity(auth, 'auth.logout', {});
    await supabaseFetch('/auth/v1/logout', { method: 'POST', token: auth.session.accessToken }).catch(() => {});
  }
  return sendJson(res, 200, { ok: true });
}

async function handleAuthMe(req, res, urlObj) {
  const auth = await resolveSession(req, res, urlObj);
  if (!auth) return sendJson(res, 401, { error: 'Not authenticated', code: 'UNAUTHENTICATED' });
  const [profile, preferences] = await Promise.all([fetchProfile(auth), fetchPreferences(auth)]);
  const payload = {
    user: publicUser(auth.user, profile),
    preferences,
    sessionToken: encodeSessionCookie(auth.session),
  };
  if (urlObj && urlObj.searchParams.get('handoff') === '1') {
    payload.handoff = issueHandoff(auth.session);
  }
  return sendJson(res, 200, payload);
}

function redirectResponse(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  return res.end();
}

// Re-sends the Supabase sign-up confirmation email (rate-limited by Supabase)
async function handleAuthResend(req, res) {
  const body = await readJsonBody(req);
  const email = String(body.email || '').trim().toLowerCase();
  if (!isValidEmail(email)) return sendJson(res, 400, { error: 'Enter a valid email address.' });

  const r = await supabaseFetch('/auth/v1/resend', {
    method: 'POST',
    body: { type: 'signup', email },
  }).catch(() => ({ ok: false, status: 0, data: null }));
  if (!r.ok) {
    if (r.status === 429) {
      return sendJson(res, 429, {
        error: 'A verification email was sent recently. Please wait a few minutes before requesting another.',
        code: 'EMAIL_RATE_LIMITED',
      });
    }
    const d = r.data || {};
    const msg = String(d.msg || d.message || '').toLowerCase();
    if (msg.includes('error sending') || msg.includes('smtp')) {
      return sendJson(res, 502, { error: 'We could not send the verification email right now. Please try again in a moment.' });
    }
    if (r.status === 400) return sendJson(res, 400, { error: 'Enter a valid email address.' });
    return sendJson(res, 502, { error: 'Could not send the verification email right now. Please try again shortly.' });
  }
  return sendJson(res, 200, {
    ok: true,
    message: 'If that account is waiting for email verification, a new verification link is on its way. Check your inbox and spam folder.',
  });
}

// Target of the "Verify email address" link in the sign-up confirmation email.
// The email template points here with ?token_hash=...&type=signup, so the
// one-time token is verified server-side and the browser lands signed in.
async function handleAuthConfirm(req, res, urlObj) {
  const tokenHash = String(urlObj.searchParams.get('token_hash') || '').trim();
  const rawType = String(urlObj.searchParams.get('type') || 'signup').trim().toLowerCase();
  const type = AUTH_CONFIRM_TYPES.has(rawType) ? rawType : 'signup';
  const failure = (reason) => redirectResponse(res, `/login.html?verify=${encodeURIComponent(reason)}`);
  if (!tokenHash) return failure('missing');

  const r = await supabaseFetch('/auth/v1/verify', {
    method: 'POST',
    body: { type, token_hash: tokenHash },
  }).catch(() => ({ ok: false, status: 0, data: null }));
  if (!r.ok) {
    const d = r.data || {};
    const code = String(d.error_code || d.code || d.error || '').toLowerCase();
    const msg = String(d.msg || d.message || '').toLowerCase();
    const expired = code.includes('expired') || msg.includes('expired') || r.status === 410;
    return failure(expired ? 'expired' : 'invalid');
  }

  const session = toSession(r.data);
  if (!session) return failure('invalid');
  const user = normalizeUser(r.data.user) || await verifyAccessToken(session.accessToken);
  if (!user) return failure('invalid');
  cacheAuthUser(session.accessToken, user);

  const auth = { user, session };
  setSessionCookie(req, res, session);
  logActivity(auth, 'auth.verified', { type });
  const pending = takePendingPreferences(user.id);
  await Promise.all([
    markLoginAndGetProfile(auth),
    pending ? upsertPreferences(auth, pending) : Promise.resolve(null),
  ]);
  // Always land on the main page, carrying the session in the URL only for
  // this one navigation so the app can store it if cookies are stripped.
  return redirectResponse(res, `/?_st=${encodeURIComponent(encodeSessionCookie(session))}`);
}

// Exchanges the tokens Supabase appends to the URL fragment after a default
// confirmation link is verified (the free-tier default template cannot be
// customized) for our HttpOnly session cookie.
async function handleAuthSession(req, res) {
  const body = await readJsonBody(req);
  const accessToken = typeof body.accessToken === 'string' ? body.accessToken : '';
  const refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken : '';
  const expiresIn = Number(body.expiresIn) || 3600;
  if (!accessToken || !refreshToken) {
    return sendJson(res, 400, { error: 'Missing session tokens.', code: 'INVALID_SESSION' });
  }

  const user = await verifyAccessToken(accessToken);
  if (!user) {
    return sendJson(res, 401, {
      error: 'This verification link is invalid or has expired. Sign in to request a new one.',
      code: 'INVALID_SESSION',
    });
  }

  const session = {
    accessToken,
    refreshToken,
    expiresAt: Math.floor(Date.now() / 1000) + Math.max(60, Math.min(expiresIn, 24 * 60 * 60)),
  };
  const auth = { user, session };
  setSessionCookie(req, res, session);
  logActivity(auth, 'auth.verified', { type: 'signup', via: 'email_link' });
  const pending = takePendingPreferences(user.id);
  const [profile, preferences] = await Promise.all([
    markLoginAndGetProfile(auth),
    pending ? upsertPreferences(auth, pending) : fetchPreferences(auth),
  ]);
  return sendJson(res, 200, {
    ok: true,
    user: publicUser(user, profile),
    preferences,
    sessionToken: encodeSessionCookie(session),
    handoff: issueHandoff(session),
  });
}

// Static app-shell files that contain no private data and must load even when
// an embedded preview proxy strips cookies before the request reaches us.
const PUBLIC_SHELL_ASSETS = new Set(['/styles.css', '/app.js', '/backup.js', '/favicon.ico']);

export function isPublicShellAsset(pathname) {
  return PUBLIC_SHELL_ASSETS.has(pathname) || pathname.startsWith('/vendor/');
}

// ============================================================================
// Embedded sign-in / sign-up page (served from memory — never read from disk)
// ============================================================================
const LOGIN_HTML = "<!DOCTYPE html>\n<html lang=\"en\" data-theme=\"light\">\n<head>\n  <meta charset=\"UTF-8\" />\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\" />\n  <title>Sign in · Arena Market Workspace</title>\n  <meta name=\"color-scheme\" content=\"light dark\" />\n  <link rel=\"stylesheet\" href=\"/login.css\" />\n</head>\n<body class=\"auth-page\">\n  <div class=\"auth-backdrop\" aria-hidden=\"true\"></div>\n\n  <header class=\"auth-topbar\">\n    <div class=\"auth-brand\">\n      <span class=\"brand-badge\" aria-hidden=\"true\">\n        <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linejoin=\"round\"><path d=\"M3.5 7.2A2.2 2.2 0 0 1 5.7 5h3.6l2 2.2h7a2.2 2.2 0 0 1 2.2 2.2v7.4a2.2 2.2 0 0 1-2.2 2.2H5.7a2.2 2.2 0 0 1-2.2-2.2V7.2Z\"/></svg>\n      </span>\n      <span class=\"brand-name\">Arena Market Workspace</span>\n    </div>\n    <button class=\"auth-theme-btn\" id=\"authThemeBtn\" type=\"button\" title=\"Switch light / dark theme\" aria-label=\"Switch light or dark theme\">\n      <svg id=\"authIconMoon\" viewBox=\"0 0 20 20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\">\n        <path d=\"M15.2 12.6A6 6 0 0 1 7.4 4.8a6.2 6.2 0 1 0 7.8 7.8Z\" stroke-linejoin=\"round\"/>\n      </svg>\n      <svg id=\"authIconSun\" class=\"hidden\" viewBox=\"0 0 20 20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\">\n        <circle cx=\"10\" cy=\"10\" r=\"3.6\"/>\n        <path d=\"M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4\" stroke-linecap=\"round\"/>\n      </svg>\n    </button>\n  </header>\n\n  <main class=\"auth-main\">\n    <section class=\"auth-card\" aria-labelledby=\"authTitle\">\n      <div class=\"auth-card-head\">\n        <div class=\"auth-logo\" aria-hidden=\"true\">\n          <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linejoin=\"round\"><path d=\"M3.5 7.2A2.2 2.2 0 0 1 5.7 5h3.6l2 2.2h7a2.2 2.2 0 0 1 2.2 2.2v7.4a2.2 2.2 0 0 1-2.2 2.2H5.7a2.2 2.2 0 0 1-2.2-2.2V7.2Z\"/></svg>\n        </div>\n        <h1 id=\"authTitle\">Welcome back</h1>\n        <p id=\"authSubtitle\">Sign in to open your Arena Market Workspace.</p>\n      </div>\n\n      <div class=\"auth-tabs\" role=\"tablist\" aria-label=\"Account access\">\n        <button class=\"auth-tab active\" id=\"tabLogin\" type=\"button\" role=\"tab\" aria-selected=\"true\" aria-controls=\"authForm\" data-mode=\"login\">Sign in</button>\n        <button class=\"auth-tab\" id=\"tabSignup\" type=\"button\" role=\"tab\" aria-selected=\"false\" aria-controls=\"authForm\" data-mode=\"signup\">Create account</button>\n      </div>\n\n      <div class=\"auth-alert hidden\" id=\"authAlert\" role=\"alert\" aria-live=\"polite\"></div>\n\n      <div class=\"auth-resend hidden\" id=\"authResendRow\">\n        <span id=\"authResendHint\">Didn’t get the email?</span>\n        <button type=\"button\" class=\"auth-link-btn\" id=\"btnResend\">Resend verification email</button>\n      </div>\n\n      <form id=\"authForm\" novalidate autocomplete=\"on\">\n        <div class=\"auth-field hidden\" id=\"fieldName\">\n          <label for=\"inputName\">Display name</label>\n          <input id=\"inputName\" name=\"name\" type=\"text\" autocomplete=\"name\" placeholder=\"e.g. Alex\" maxlength=\"60\" />\n        </div>\n        <div class=\"auth-field\">\n          <label for=\"inputEmail\">Email</label>\n          <input id=\"inputEmail\" name=\"email\" type=\"email\" autocomplete=\"email\" placeholder=\"you@example.com\" required />\n        </div>\n        <div class=\"auth-field\">\n          <label for=\"inputPassword\">Password</label>\n          <div class=\"auth-password-wrap\">\n            <input id=\"inputPassword\" name=\"password\" type=\"password\" autocomplete=\"current-password\" placeholder=\"Your password\" required />\n            <button type=\"button\" class=\"auth-eye\" id=\"btnTogglePassword\" aria-label=\"Show password\" title=\"Show password\">\n              <svg class=\"eye-open\" viewBox=\"0 0 20 20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2.2 10s2.9-4.8 7.8-4.8S17.8 10 17.8 10s-2.9 4.8-7.8 4.8S2.2 10 2.2 10Z\"/><circle cx=\"10\" cy=\"10\" r=\"2.2\"/></svg>\n              <svg class=\"eye-closed hidden\" viewBox=\"0 0 20 20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3.2 3.2l13.6 13.6M8.3 5.4A8 8 0 0 1 10 5.2c4.9 0 7.8 4.8 7.8 4.8a13.6 13.6 0 0 1-2.6 3.1M12.4 14.4A8 8 0 0 1 10 14.8C5.1 14.8 2.2 10 2.2 10a13.7 13.7 0 0 1 3-3.4\"/></svg>\n            </button>\n          </div>\n          <p class=\"auth-hint hidden\" id=\"passwordHint\">Use at least 8 characters.</p>\n        </div>\n        <button type=\"submit\" class=\"auth-submit\" id=\"authSubmit\">\n          <span class=\"auth-spinner hidden\" id=\"authSpinner\" aria-hidden=\"true\"></span>\n          <span id=\"authSubmitLabel\">Sign in</span>\n        </button>\n      </form>\n\n      <p class=\"auth-foot\">\n        <svg viewBox=\"0 0 20 20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M10 2.5 4 5v4.6c0 3.7 2.5 6.4 6 7.9 3.5-1.5 6-4.2 6-7.9V5l-6-2.5Z\"/><path d=\"m7.5 10 1.8 1.8 3.4-3.6\"/></svg>\n        <span>Accounts, preferences &amp; activity are stored securely in Supabase.</span>\n      </p>\n    </section>\n  </main>\n\n  <script src=\"/login.js\" type=\"module\"></script>\n</body>\n</html>\n";
const LOGIN_CSS = "/* Sign in / Create account page — shares Media Vid's light & dark palette */\n\n:root,\n[data-theme=\"light\"] {\n  --bg-page: #eef2f7;\n  --bg-card: #ffffff;\n  --bg-input: #ffffff;\n  --bg-chrome: #f3f5f8;\n  --bg-hover: rgba(15, 23, 42, 0.05);\n  --tab-active-bg: #ffffff;\n  --text-primary: #181c24;\n  --text-secondary: #525c6d;\n  --text-muted: #768094;\n  --border-subtle: #e4e8ee;\n  --border-strong: #cfd6e0;\n  --accent: #0067c0;\n  --accent-hover: #0057a3;\n  --accent-contrast: #ffffff;\n  --accent-soft: rgba(0, 103, 192, 0.12);\n  --danger: #c42b30;\n  --danger-bg: rgba(209, 52, 56, 0.09);\n  --danger-border: rgba(209, 52, 56, 0.3);\n  --success: #0b6e40;\n  --success-bg: rgba(16, 160, 90, 0.11);\n  --success-border: rgba(16, 160, 90, 0.35);\n  --card-shadow: 0 24px 64px rgba(15, 23, 42, 0.13), 0 2px 6px rgba(15, 23, 42, 0.06);\n  --focus-ring: 0 0 0 3px rgba(0, 103, 192, 0.2);\n}\n\n[data-theme=\"dark\"] {\n  --bg-page: #14161b;\n  --bg-card: #1f2229;\n  --bg-input: #232730;\n  --bg-chrome: #181b21;\n  --bg-hover: rgba(255, 255, 255, 0.06);\n  --tab-active-bg: #2b303b;\n  --text-primary: #f1f3f7;\n  --text-secondary: #a7b0c0;\n  --text-muted: #7d879b;\n  --border-subtle: rgba(255, 255, 255, 0.075);\n  --border-strong: rgba(255, 255, 255, 0.16);\n  --accent: #4cc2ff;\n  --accent-hover: #73ceff;\n  --accent-contrast: #06121e;\n  --accent-soft: rgba(76, 194, 255, 0.14);\n  --danger: #ff7b7f;\n  --danger-bg: rgba(255, 107, 111, 0.12);\n  --danger-border: rgba(255, 107, 111, 0.36);\n  --success: #4cd995;\n  --success-bg: rgba(76, 217, 149, 0.12);\n  --success-border: rgba(76, 217, 149, 0.34);\n  --card-shadow: 0 28px 72px rgba(0, 0, 0, 0.5), 0 2px 8px rgba(0, 0, 0, 0.35);\n  --focus-ring: 0 0 0 3px rgba(76, 194, 255, 0.26);\n}\n\n* {\n  box-sizing: border-box;\n}\n\n.hidden {\n  display: none !important;\n}\n\nhtml,\nbody {\n  min-height: 100%;\n}\n\n.auth-page {\n  margin: 0;\n  min-height: 100vh;\n  display: flex;\n  flex-direction: column;\n  position: relative;\n  overflow-x: hidden;\n  background: var(--bg-page);\n  color: var(--text-primary);\n  font-family: \"Segoe UI Variable Text\", \"Segoe UI\", system-ui, -apple-system, \"Helvetica Neue\", Arial, sans-serif;\n  -webkit-font-smoothing: antialiased;\n  text-rendering: optimizeLegibility;\n}\n\n.auth-backdrop {\n  position: fixed;\n  inset: 0;\n  pointer-events: none;\n  background:\n    radial-gradient(900px 540px at 10% -10%, rgba(0, 103, 192, 0.17), transparent 62%),\n    radial-gradient(760px 480px at 96% 6%, rgba(76, 194, 255, 0.18), transparent 60%),\n    radial-gradient(720px 540px at 50% 116%, rgba(0, 103, 192, 0.1), transparent 66%);\n}\n\n[data-theme=\"dark\"] .auth-backdrop {\n  background:\n    radial-gradient(900px 560px at 10% -10%, rgba(76, 194, 255, 0.16), transparent 62%),\n    radial-gradient(760px 500px at 96% 6%, rgba(126, 96, 255, 0.16), transparent 60%),\n    radial-gradient(720px 540px at 50% 116%, rgba(76, 194, 255, 0.08), transparent 66%);\n}\n\n/* Top bar */\n.auth-topbar {\n  position: relative;\n  z-index: 1;\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  padding: 16px 22px;\n}\n\n.auth-brand {\n  display: inline-flex;\n  align-items: center;\n  gap: 10px;\n}\n\n.brand-badge {\n  width: 30px;\n  height: 30px;\n  border-radius: 8px;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  color: #ffffff;\n  background: linear-gradient(135deg, #0a74d4, #3aa8ff);\n  box-shadow: 0 4px 12px rgba(0, 103, 192, 0.28);\n}\n\n.brand-badge svg {\n  width: 18px;\n  height: 18px;\n}\n\n.brand-name {\n  font-size: 13.5px;\n  font-weight: 650;\n  letter-spacing: 0.01em;\n  color: var(--text-primary);\n}\n\n.auth-theme-btn {\n  width: 34px;\n  height: 34px;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  border: 1px solid transparent;\n  border-radius: 8px;\n  background: transparent;\n  color: var(--text-primary);\n  cursor: pointer;\n  transition: background 0.12s ease;\n}\n\n.auth-theme-btn:hover {\n  background: var(--bg-hover);\n}\n\n.auth-theme-btn svg {\n  width: 18px;\n  height: 18px;\n}\n\n/* Card */\n.auth-main {\n  position: relative;\n  z-index: 1;\n  flex: 1;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  padding: 12px 16px 48px;\n}\n\n.auth-card {\n  width: min(414px, 100%);\n  background: var(--bg-card);\n  border: 1px solid var(--border-subtle);\n  border-radius: 18px;\n  padding: 30px 28px 22px;\n  box-shadow: var(--card-shadow);\n}\n\n.auth-card-head {\n  text-align: center;\n}\n\n.auth-logo {\n  width: 54px;\n  height: 54px;\n  margin: 0 auto 14px;\n  border-radius: 15px;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  color: #ffffff;\n  background: linear-gradient(135deg, #0a74d4, #3aa8ff);\n  box-shadow: 0 10px 24px rgba(0, 103, 192, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.28);\n}\n\n.auth-logo svg {\n  width: 28px;\n  height: 28px;\n}\n\n.auth-card h1 {\n  margin: 0;\n  font-size: 23px;\n  font-weight: 650;\n  letter-spacing: -0.01em;\n  color: var(--text-primary);\n}\n\n.auth-card-head p {\n  margin: 6px 0 0;\n  font-size: 13px;\n  line-height: 1.45;\n  color: var(--text-secondary);\n}\n\n/* Segmented tabs */\n.auth-tabs {\n  display: grid;\n  grid-template-columns: 1fr 1fr;\n  gap: 4px;\n  padding: 4px;\n  margin: 20px 0 16px;\n  background: var(--bg-chrome);\n  border: 1px solid var(--border-subtle);\n  border-radius: 10px;\n}\n\n.auth-tab {\n  height: 34px;\n  border: none;\n  border-radius: 7px;\n  background: transparent;\n  color: var(--text-secondary);\n  font: inherit;\n  font-size: 13px;\n  font-weight: 600;\n  cursor: pointer;\n  transition: background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;\n}\n\n.auth-tab:hover:not(.active) {\n  color: var(--text-primary);\n}\n\n.auth-tab.active {\n  background: var(--tab-active-bg);\n  color: var(--text-primary);\n  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.16);\n}\n\n.auth-tab:focus-visible {\n  outline: 2px solid var(--accent);\n  outline-offset: 1px;\n}\n\n/* Alert */\n.auth-alert {\n  margin-bottom: 14px;\n  padding: 9px 11px;\n  border-radius: 8px;\n  font-size: 12.5px;\n  line-height: 1.45;\n  border: 1px solid transparent;\n}\n\n.auth-alert.error {\n  background: var(--danger-bg);\n  border-color: var(--danger-border);\n  color: var(--danger);\n}\n\n.auth-alert.success {\n  background: var(--success-bg);\n  border-color: var(--success-border);\n  color: var(--success);\n}\n\n/* Resend verification email row */\n.auth-resend {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  justify-content: space-between;\n  gap: 4px 10px;\n  margin: -4px 0 14px;\n  padding: 8px 11px;\n  border: 1px dashed var(--border-strong);\n  border-radius: 8px;\n  font-size: 12.5px;\n  line-height: 1.4;\n  color: var(--text-secondary);\n}\n\n.auth-link-btn {\n  border: none;\n  background: transparent;\n  padding: 0;\n  font: inherit;\n  font-weight: 650;\n  color: var(--accent);\n  cursor: pointer;\n  text-decoration: underline;\n  text-underline-offset: 2px;\n}\n\n.auth-link-btn:hover:not(:disabled) {\n  color: var(--accent-hover);\n}\n\n.auth-link-btn:focus-visible {\n  outline: 2px solid var(--accent);\n  outline-offset: 2px;\n  border-radius: 3px;\n}\n\n.auth-link-btn:disabled {\n  opacity: 0.65;\n  cursor: default;\n}\n\n/* Fields */\n.auth-field {\n  margin-bottom: 14px;\n}\n\n.auth-field label {\n  display: block;\n  margin-bottom: 6px;\n  font-size: 12.5px;\n  font-weight: 600;\n  color: var(--text-primary);\n}\n\n.auth-field input {\n  width: 100%;\n  height: 40px;\n  padding: 0 12px;\n  border: 1px solid var(--border-strong);\n  border-radius: 8px;\n  background: var(--bg-input);\n  color: var(--text-primary);\n  font: inherit;\n  font-size: 13.5px;\n  transition: border-color 0.14s ease, box-shadow 0.14s ease;\n}\n\n.auth-field input::placeholder {\n  color: var(--text-muted);\n}\n\n.auth-field input:focus {\n  outline: none;\n  border-color: var(--accent);\n  box-shadow: var(--focus-ring);\n}\n\n.auth-password-wrap {\n  position: relative;\n}\n\n.auth-password-wrap input {\n  padding-right: 44px;\n}\n\n.auth-eye {\n  position: absolute;\n  top: 50%;\n  right: 4px;\n  transform: translateY(-50%);\n  width: 32px;\n  height: 32px;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  border: none;\n  border-radius: 6px;\n  background: transparent;\n  color: var(--text-muted);\n  cursor: pointer;\n}\n\n.auth-eye:hover {\n  background: var(--bg-hover);\n  color: var(--text-primary);\n}\n\n.auth-eye svg {\n  width: 18px;\n  height: 18px;\n}\n\n.auth-hint {\n  margin: 6px 2px 0;\n  font-size: 11.5px;\n  color: var(--text-muted);\n}\n\n/* Submit */\n.auth-submit {\n  width: 100%;\n  height: 42px;\n  margin-top: 4px;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 8px;\n  border: none;\n  border-radius: 9px;\n  background: var(--accent);\n  color: var(--accent-contrast);\n  font: inherit;\n  font-size: 13.5px;\n  font-weight: 650;\n  cursor: pointer;\n  transition: background 0.14s ease, transform 0.08s ease, opacity 0.14s ease;\n}\n\n.auth-submit:hover:not(:disabled) {\n  background: var(--accent-hover);\n}\n\n.auth-submit:active:not(:disabled) {\n  transform: scale(0.99);\n}\n\n.auth-submit:focus-visible {\n  outline: 2px solid var(--accent);\n  outline-offset: 2px;\n}\n\n.auth-submit:disabled {\n  opacity: 0.72;\n  cursor: default;\n}\n\n.auth-spinner {\n  width: 15px;\n  height: 15px;\n  border: 2px solid currentColor;\n  border-right-color: transparent;\n  border-radius: 50%;\n  animation: auth-spin 0.7s linear infinite;\n}\n\n@keyframes auth-spin {\n  to {\n    transform: rotate(360deg);\n  }\n}\n\n.auth-foot {\n  display: flex;\n  align-items: flex-start;\n  gap: 7px;\n  margin: 18px 0 0;\n  padding-top: 14px;\n  border-top: 1px solid var(--border-subtle);\n  font-size: 11.5px;\n  line-height: 1.5;\n  color: var(--text-muted);\n}\n\n.auth-foot svg {\n  flex-shrink: 0;\n  width: 15px;\n  height: 15px;\n  margin-top: 1px;\n}\n\n@media (max-width: 440px) {\n  .auth-topbar {\n    padding: 12px 14px;\n  }\n  .auth-main {\n    padding: 6px 12px 32px;\n    align-items: flex-start;\n  }\n  .auth-card {\n    padding: 24px 18px 18px;\n    border-radius: 16px;\n  }\n  .auth-card h1 {\n    font-size: 21px;\n  }\n}\n\n@media (prefers-reduced-motion: reduce) {\n  .auth-spinner {\n    animation-duration: 1.6s;\n  }\n  .auth-tab,\n  .auth-submit,\n  .auth-field input {\n    transition: none;\n  }\n}\n";
const LOGIN_JS = "// Arena Market Workspace — Sign in / Create account (Supabase Auth through /api/auth/*)\n\nconst $ = (id) => document.getElementById(id);\n\nconst alertBox = $('authAlert');\nconst resendRow = $('authResendRow');\nconst resendHint = $('authResendHint');\nconst btnResend = $('btnResend');\nconst form = $('authForm');\nconst tabLogin = $('tabLogin');\nconst tabSignup = $('tabSignup');\nconst fieldName = $('fieldName');\nconst inputName = $('inputName');\nconst inputEmail = $('inputEmail');\nconst inputPassword = $('inputPassword');\nconst passwordHint = $('passwordHint');\nconst submitBtn = $('authSubmit');\nconst submitLabel = $('authSubmitLabel');\nconst spinner = $('authSpinner');\nconst togglePw = $('btnTogglePassword');\nconst themeBtn = $('authThemeBtn');\n\nconst PASSWORD_MIN = 8;\nconst params = new URLSearchParams(location.search);\n\nconst SESSION_TOKEN_KEY = 'me_session_token';\nconst AUTORESTORE_GUARD_KEY = 'me_autorestore_at';\n\nfunction loginStores() {\n  const stores = [];\n  try { const s = window.sessionStorage; if (s) stores.push(s); } catch {}\n  try { const s = window.localStorage; if (s) stores.push(s); } catch {}\n  return stores;\n}\n\nfunction readLocal(key) {\n  try { return window.localStorage.getItem(key); } catch { return null; }\n}\n\nfunction writeLocal(key, value) {\n  try { window.localStorage.setItem(key, value); } catch {}\n}\n\nfunction readStoredToken() {\n  for (const store of loginStores()) {\n    try {\n      const value = store.getItem(SESSION_TOKEN_KEY);\n      if (value) return value;\n    } catch {}\n  }\n  return '';\n}\n\nfunction storeToken(token) {\n  const value = String(token || '');\n  for (const store of loginStores()) {\n    try {\n      if (value) store.setItem(SESSION_TOKEN_KEY, value);\n      else store.removeItem(SESSION_TOKEN_KEY);\n    } catch {}\n  }\n}\n\nfunction tokenizedUrl(url, token) {\n  if (!token) return url;\n  return url + (url.includes('?') ? '&' : '?') + '_st=' + encodeURIComponent(token);\n}\n\n// After signing in, always open the main page. The handoff code is a short-lived\n// one-time code; the session token is stored by this page for the app's API calls.\nfunction mainPageTarget(data, fallbackToken) {\n  if (data && data.handoff) return '/?_h=' + encodeURIComponent(data.handoff);\n  const token = (data && data.sessionToken) || fallbackToken;\n  return token ? '/?_st=' + encodeURIComponent(token) : '/';\n}\nlet mode = params.get('mode') === 'signup' ? 'signup' : 'login';\nlet busy = false;\nlet resendBusy = false;\nlet resendEmail = ''; // set after a sign-up / unconfirmed sign-in, otherwise the typed email is used\n\nfunction showResend(email, hint) {\n  resendEmail = email || '';\n  resendHint.textContent = hint || 'Didn’t get the email?';\n  resendRow.classList.remove('hidden');\n  btnResend.disabled = false;\n  btnResend.textContent = 'Resend verification email';\n}\n\nfunction hideResend() {\n  resendEmail = '';\n  resendRow.classList.add('hidden');\n}\n\n// Display preferences stored on this device, carried into new accounts\nfunction localPreferences() {\n  const sf = readLocal('explorer_sort_field');\n  return {\n    theme: readLocal('explorer_theme') === 'dark' ? 'dark' : 'light',\n    viewMode: readLocal('explorer_view') === 'details' ? 'details' : 'grid',\n    sortField: ['name', 'mtimeMs', 'size', 'typeLabel'].includes(sf) ? sf : 'name',\n    sortAsc: readLocal('explorer_sort_asc') !== 'false',\n    inspectorOpen: readLocal('explorer_inspector') !== 'false',\n  };\n}\n\nfunction showAlert(message, kind = 'error') {\n  if (!message) {\n    alertBox.className = 'auth-alert hidden';\n    alertBox.textContent = '';\n    return;\n  }\n  alertBox.className = `auth-alert ${kind}`;\n  alertBox.textContent = message;\n}\n\nfunction setMode(next, { keepAlert = false } = {}) {\n  mode = next === 'signup' ? 'signup' : 'login';\n  const isSignup = mode === 'signup';\n\n  tabLogin.classList.toggle('active', !isSignup);\n  tabSignup.classList.toggle('active', isSignup);\n  tabLogin.setAttribute('aria-selected', String(!isSignup));\n  tabSignup.setAttribute('aria-selected', String(isSignup));\n\n  fieldName.classList.toggle('hidden', !isSignup);\n  passwordHint.classList.toggle('hidden', !isSignup);\n\n  $('authTitle').textContent = isSignup ? 'Create your account' : 'Welcome back';\n  $('authSubtitle').textContent = isSignup\n    ? 'Sign up to start using Arena Market Workspace on any device.'\n    : 'Sign in to open your Arena Market Workspace.';\n  submitLabel.textContent = isSignup ? 'Create account' : 'Sign in';\n  inputPassword.setAttribute('autocomplete', isSignup ? 'new-password' : 'current-password');\n  inputPassword.placeholder = isSignup ? `At least ${PASSWORD_MIN} characters` : 'Your password';\n  document.title = `${isSignup ? 'Create account' : 'Sign in'} · Arena Market Workspace`;\n\n  if (!keepAlert) {\n    showAlert('');\n    hideResend();\n  }\n}\n\nfunction setBusy(next) {\n  busy = next;\n  submitBtn.disabled = next;\n  spinner.classList.toggle('hidden', !next);\n  if (next) {\n    submitLabel.textContent = mode === 'signup' ? 'Creating account…' : 'Signing in…';\n  } else {\n    submitLabel.textContent = mode === 'signup' ? 'Create account' : 'Sign in';\n  }\n}\n\ntabLogin.addEventListener('click', () => {\n  if (busy) return;\n  setMode('login');\n  inputEmail.focus();\n});\n\ntabSignup.addEventListener('click', () => {\n  if (busy) return;\n  setMode('signup');\n  inputName.focus();\n});\n\ntogglePw.addEventListener('click', () => {\n  const show = inputPassword.type === 'password';\n  inputPassword.type = show ? 'text' : 'password';\n  togglePw.setAttribute('aria-label', show ? 'Hide password' : 'Show password');\n  togglePw.title = show ? 'Hide password' : 'Show password';\n  togglePw.querySelector('.eye-open').classList.toggle('hidden', show);\n  togglePw.querySelector('.eye-closed').classList.toggle('hidden', !show);\n  inputPassword.focus();\n});\n\nform.addEventListener('submit', async (e) => {\n  e.preventDefault();\n  if (busy) return;\n\n  const email = inputEmail.value.trim();\n  const password = inputPassword.value;\n  const displayName = inputName.value.trim();\n\n  if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/.test(email)) {\n    showAlert('Enter a valid email address.');\n    inputEmail.focus();\n    return;\n  }\n  if (mode === 'signup' && password.length < PASSWORD_MIN) {\n    showAlert(`Password must be at least ${PASSWORD_MIN} characters.`);\n    inputPassword.focus();\n    return;\n  }\n  if (!password) {\n    showAlert('Enter your password.');\n    inputPassword.focus();\n    return;\n  }\n  if (mode === 'signup' && password.length > 128) {\n    showAlert('Password is too long (128 characters max).');\n    inputPassword.focus();\n    return;\n  }\n\n  showAlert('');\n  setBusy(true);\n  try {\n    const res = await fetch(`/api/auth/${mode === 'signup' ? 'signup' : 'login'}`, {\n      method: 'POST',\n      headers: { 'Content-Type': 'application/json' },\n      body: JSON.stringify(mode === 'signup' ? { email, password, displayName, preferences: localPreferences() } : { email, password }),\n    });\n    const data = await res.json().catch(() => ({}));\n\n    if (res.ok && data.ok) {\n      if (data.needsConfirmation) {\n        setBusy(false);\n        setMode('login', { keepAlert: true });\n        showAlert(data.message || 'Account created. Check your email for the verification link, then sign in.', 'success');\n        showResend(email);\n        inputPassword.value = '';\n        inputPassword.focus();\n        return;\n      }\n      if (data.sessionToken) storeToken(data.sessionToken);\n      submitLabel.textContent = mode === 'signup' ? 'Account created — opening…' : 'Signed in — opening…';\n      location.replace(mainPageTarget(data, data.sessionToken));\n      return;\n    }\n\n    showAlert(data.error || (res.status === 429\n      ? 'Too many attempts. Please wait a moment and try again.'\n      : 'Something went wrong. Please try again.'));\n    if (data.code === 'EMAIL_NOT_CONFIRMED') showResend(email);\n  } catch {\n    showAlert('Could not reach the server. Check your connection and try again.');\n  }\n  setBusy(false);\n});\n\n// Ask Supabase to resend the sign-up verification email\nbtnResend.addEventListener('click', async () => {\n  if (resendBusy) return;\n  const email = (resendEmail || inputEmail.value.trim()).toLowerCase();\n  if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/.test(email)) {\n    showAlert('Enter your email address above, then request a new verification email.');\n    inputEmail.focus();\n    return;\n  }\n  resendBusy = true;\n  btnResend.disabled = true;\n  btnResend.textContent = 'Sending…';\n  try {\n    const res = await fetch('/api/auth/resend', {\n      method: 'POST',\n      headers: { 'Content-Type': 'application/json' },\n      body: JSON.stringify({ email }),\n    });\n    const data = await res.json().catch(() => ({}));\n    if (res.ok && data.ok) {\n      resendEmail = email;\n      showAlert(data.message || 'If that account is waiting for email verification, a new link is on its way.', 'success');\n    } else {\n      showAlert(data.error || 'Could not send the verification email right now. Please try again.');\n    }\n  } catch {\n    showAlert('Could not reach the server. Check your connection and try again.');\n  }\n  resendBusy = false;\n  btnResend.disabled = false;\n  btnResend.textContent = 'Resend verification email';\n});\n\n// Outcome of clicking a verification link that could not sign the user in\nfunction handleVerifyResult() {\n  const verify = params.get('verify');\n  if (!verify) return;\n  if (verify === 'expired') {\n    showAlert('This verification link has expired. Sign in to request a new verification email.', 'error');\n    showResend('', 'Need a new link?');\n  } else if (verify === 'missing') {\n    showAlert('This verification link is incomplete. Request a new verification email below.', 'error');\n    showResend('', 'Need a new link?');\n  } else {\n    showAlert('This verification link is invalid or has already been used. Sign in to request a new one.', 'error');\n    showResend('', 'Need a new link?');\n  }\n  // Drop ?verify=… so a refresh does not repeat the message\n  if (history.replaceState) {\n    const rest = new URLSearchParams(params);\n    rest.delete('verify');\n    const qs = rest.toString();\n    history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);\n  }\n}\n\n// Supabase's default confirmation email verifies on Supabase and redirects here\n// with the session in the URL fragment (#access_token=…&refresh_token=…), or an\n// #error=… when the link is invalid or already used. Exchange the tokens for our\n// HttpOnly cookie and open the app; never leave them sitting in the address bar.\nconst hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));\nconst hashAccessToken = hashParams.get('access_token');\nconst hashRefreshToken = hashParams.get('refresh_token');\nconst hashError = hashParams.get('error') || hashParams.get('error_code');\n\nfunction clearAuthHash() {\n  if (!location.hash) return;\n  if (history.replaceState) history.replaceState(null, '', `${location.pathname}${location.search}`);\n}\n\nasync function completeEmailVerification(accessToken, refreshToken) {\n  showAlert('Verifying your email address…', 'success');\n  clearAuthHash();\n  try {\n    const res = await fetch('/api/auth/session', {\n      method: 'POST',\n      headers: { 'Content-Type': 'application/json' },\n      body: JSON.stringify({\n        accessToken,\n        refreshToken,\n        expiresIn: Number(hashParams.get('expires_in')) || undefined,\n      }),\n    });\n    const data = await res.json().catch(() => ({}));\n    if (res.ok && data.ok) {\n      if (data.sessionToken) storeToken(data.sessionToken);\n      showAlert('Email verified — opening Arena Market Workspace…', 'success');\n      location.replace(mainPageTarget(data, data.sessionToken));\n      return;\n    }\n    showAlert(data.error || 'This verification link is invalid or has expired. Sign in to request a new one.', 'error');\n  } catch {\n    showAlert('Could not reach the server. Check your connection and try again.', 'error');\n  }\n  showResend('', 'Need a new link?');\n}\n\n// Theme: shares the explorer_theme preference with Media Vid\nfunction applyTheme(theme) {\n  document.documentElement.setAttribute('data-theme', theme);\n  $('authIconMoon').classList.toggle('hidden', theme === 'dark');\n  $('authIconSun').classList.toggle('hidden', theme === 'light');\n}\n\nlet theme = readLocal('explorer_theme') === 'dark' ? 'dark' : 'light';\napplyTheme(theme);\nthemeBtn.addEventListener('click', () => {\n  theme = theme === 'light' ? 'dark' : 'light';\n  writeLocal('explorer_theme', theme);\n  applyTheme(theme);\n});\n\n// Embedded previews/proxies may strip cookies. When this browser tab already\n// holds a session token, silently reopen the main page through a fresh handoff.\nasync function autoRestoreSession() {\n  let token = '';\n  try { token = readStoredToken(); } catch { return false; }\n  if (!token) return false;\n  try {\n    const last = Number(window.sessionStorage.getItem(AUTORESTORE_GUARD_KEY) || 0);\n    if (last && Date.now() - last < 4000) return false;\n  } catch {}\n  try {\n    const res = await fetch(tokenizedUrl('/api/auth/me?handoff=1', token), { cache: 'no-store' });\n    const data = await res.json().catch(() => ({}));\n    if (!res.ok || !data.user) {\n      if (res.status === 401) storeToken('');\n      return false;\n    }\n    const fresh = data.sessionToken || token;\n    storeToken(fresh);\n    try { window.sessionStorage.setItem(AUTORESTORE_GUARD_KEY, String(Date.now())); } catch {}\n    location.replace(mainPageTarget(data, fresh));\n    return true;\n  } catch {\n    return false;\n  }\n}\n\nsetMode(mode);\nif (hashError) {\n  const desc = `${hashParams.get('error_code') || ''} ${hashParams.get('error_description') || ''}`.toLowerCase();\n  showAlert(\n    desc.includes('expired') || desc.includes('invalid') || desc.includes('otp')\n      ? 'This verification link has expired or has already been used. Sign in to request a new one.'\n      : 'This verification link could not be completed. Sign in to request a new one.',\n    'error'\n  );\n  showResend('', 'Need a new link?');\n  clearAuthHash();\n} else if (hashAccessToken && hashRefreshToken) {\n  completeEmailVerification(hashAccessToken, hashRefreshToken);\n} else if (readStoredToken()) {\n  showAlert('Opening your Arena Market Workspace…', 'success');\n  autoRestoreSession().then((opened) => {\n    if (opened) return;\n    showAlert('');\n    handleVerifyResult();\n    if (mode === 'signup') inputName.focus();\n    else inputEmail.focus();\n  }, () => {\n    showAlert('');\n    handleVerifyResult();\n    if (mode === 'signup') inputName.focus();\n    else inputEmail.focus();\n  });\n} else {\n  handleVerifyResult();\n  if (mode === 'signup') inputName.focus();\n  else inputEmail.focus();\n}\n";

const EMBEDDED_LOGIN_ASSETS = Object.freeze({
  '/login.html': { contentType: 'text/html; charset=utf-8', body: LOGIN_HTML },
  '/login.css': { contentType: 'text/css; charset=utf-8', body: LOGIN_CSS },
  '/login.js': { contentType: 'text/javascript; charset=utf-8', body: LOGIN_JS },
});

function serveLoginAsset(req, res, pathname) {
  const asset = EMBEDDED_LOGIN_ASSETS[pathname];
  const buf = Buffer.from(asset.body, 'utf8');
  res.writeHead(200, {
    'Content-Type': asset.contentType,
    'Content-Length': buf.length,
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : buf);
}

// Handles every route that is reachable without signing in. Returns true when
// the request has been answered. Anything this function does not match falls
// through to authorizeRequest() below, which requires a valid Supabase session.
export async function handlePublicAuthRoutes(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method;

  // ---- Auth API (each handler validates its own input / session) ----
  if (method === 'POST' && pathname === '/api/auth/signup') { await handleAuthSignup(req, res); return true; }
  if (method === 'POST' && pathname === '/api/auth/login') { await handleAuthLogin(req, res); return true; }
  if (method === 'POST' && pathname === '/api/auth/resend') { await handleAuthResend(req, res); return true; }
  if (method === 'POST' && pathname === '/api/auth/logout') { await handleAuthLogout(req, res, urlObj); return true; }
  if (method === 'POST' && pathname === '/api/auth/session') { await handleAuthSession(req, res); return true; }
  if (method === 'GET' && pathname === '/api/auth/me') { await handleAuthMe(req, res, urlObj); return true; }
  // Target of the verification link when a custom email template points here
  if (method === 'GET' && pathname === '/auth/confirm') { await handleAuthConfirm(req, res, urlObj); return true; }

  // ---- Embedded login page (public). Signed-in visitors go straight to the Explorer ----
  if (pathname === '/login.html' || pathname === '/login.css' || pathname === '/login.js') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 404, { error: 'Not found' });
      return true;
    }
    if (pathname === '/login.html') {
      const existing = await resolveSession(req, res, urlObj);
      if (existing) {
        res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
        res.end();
        return true;
      }
    }
    serveLoginAsset(req, res, pathname);
    return true;
  }

  return false;
}

// THE AUTH GATE. Returns the signed-in { user, session } or answers the request
// itself (302 to the login page for HTML navigations, 401 JSON for API/media
// requests) and returns null. Every non-public route must pass through here.
export async function authorizeRequest(req, res, urlObj) {
  const auth = await resolveSession(req, res, urlObj);
  const wantsHtml = (req.method === 'GET' || req.method === 'HEAD') && String(req.headers.accept || '').includes('text/html');
  if (auth) {
    // A browser navigation arriving from the login page carries a one-time
    // handoff code. Swap it for the session token with one redirect, so the
    // app receives its token from the URL and never depends on cookies or
    // storage surviving between the login page and the app page.
    if (auth.transport === 'handoff' && wantsHtml && urlObj.searchParams.has(SESSION_HANDOFF_PARAM)) {
      const target = new URL(urlObj.href);
      target.searchParams.delete(SESSION_HANDOFF_PARAM);
      target.searchParams.set(SESSION_QUERY_PARAM, encodeSessionCookie(auth.session));
      res.writeHead(302, { Location: `${target.pathname}${target.search}`, 'Cache-Control': 'no-store' });
      res.end();
      return null;
    }
    return auth;
  }

  const pathname = urlObj.pathname;
  if (wantsHtml && !pathname.startsWith('/api/')) {
    const nextParam = pathname === '/' || pathname === '/index.html' ? '' : `?next=${encodeURIComponent(pathname + urlObj.search)}`;
    res.writeHead(302, { Location: `/login.html${nextParam}`, 'Cache-Control': 'no-store' });
    res.end();
    return null;
  }
  sendJson(res, 401, { error: 'Authentication required', code: 'UNAUTHENTICATED' });
  return null;
}

// Routes that act on the signed-in account. Call only after authorizeRequest().
export async function handleAuthenticatedAuthRoutes(req, res, urlObj, auth) {
  const pathname = urlObj.pathname;
  // API: save the signed-in user's Explorer preferences in Supabase
  if ((req.method === 'PUT' || req.method === 'POST') && pathname === '/api/preferences') {
    const body = await readJsonBody(req);
    const clean = sanitizePreferences(body);
    if (!clean) {
      sendJson(res, 400, { error: 'Invalid preferences payload' });
      return true;
    }
    const r = await supabaseFetch('/rest/v1/user_preferences?on_conflict=user_id', {
      method: 'POST',
      token: auth.session.accessToken,
      body: { user_id: auth.user.id, ...clean },
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    }).catch(() => null);
    if (!r || !r.ok) {
      sendJson(res, 502, { error: 'Could not save preferences' });
      return true;
    }
    sendJson(res, 200, { ok: true });
    return true;
  }
  return false;
}
