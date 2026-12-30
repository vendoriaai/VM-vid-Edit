// Media Vid — Modern Minimal Windows 11 Explorer Client

const state = {
  mode: 'folder', // 'folder' | 'category' | 'search'
  currentPath: '',
  parentPath: null,
  breadcrumbs: [{ name: 'Vault', path: '' }],
  activeCategory: null,
  searchQuery: '',
  items: [],
  selectedPaths: new Set(),
  lastClickedIndex: -1,
  viewMode: localStorage.getItem('explorer_view') || 'grid', // 'grid' | 'details'
  sortField: localStorage.getItem('explorer_sort_field') || 'name',
  sortAsc: localStorage.getItem('explorer_sort_asc') !== 'false',
  inspectorOpen: localStorage.getItem('explorer_inspector') !== 'false',
  theme: localStorage.getItem('explorer_theme') || 'light',
  history: [{ mode: 'folder', path: '', category: null }],
  historyIndex: 0,
  tree: [],
  expandedFolders: new Set(['']),
  clipboard: { paths: [], cut: false },
  stats: null,
  lightboxIndex: -1,
  currentAudioPath: null,
  // Herk Edit Kit Studio state
  skillsData: null,
  selectedSkillId: 'edit-video',
  selectedSkillFile: 'SKILL.md',
  cardsData: null,
  cardsFilter: 'all', // 'all' | 'vox-explainer' | 'kallaway' | 'tier1' | 'tier2'
  cardsQuery: '',
  selectedCardId: null,
};

// Responsive layout: at ≤860px the two side panes become toggleable overlay drawers
const DRAWER_MQ = window.matchMedia('(max-width: 860px)');
const layout = {
  drawerMode: DRAWER_MQ.matches,
  sidebarCollapsed: false, // desktop preference: hide the left navigation pane
  leftDrawerOpen: false,   // narrow screens: left drawer visibility
  rightDrawerOpen: false,  // narrow screens: right inspector drawer visibility
};

// Cached video thumbnails & durations: Map<path, { dataUrl, duration, width, height }>
const videoMetaCache = new Map();
const thumbQueue = [];
let activeThumbWorkers = 0;

// SVG Icon Helpers (Clean Fluent / Windows 11 Duotone)
const ICONS = {
  folder: `<svg class="type-svg" viewBox="0 0 48 48" fill="none">
    <path d="M5 12.5A3.5 3.5 0 0 1 8.5 9h10.4c1.1 0 2.1.5 2.8 1.3l2.5 3h15.3a3.5 3.5 0 0 1 3.5 3.5v20.7a3.5 3.5 0 0 1-3.5 3.5H8.5A3.5 3.5 0 0 1 5 37.5v-25Z" fill="var(--folder-back)"/>
    <path d="M5 17.5A2.5 2.5 0 0 1 7.5 15h33a2.5 2.5 0 0 1 2.5 2.5v20a3.5 3.5 0 0 1-3.5 3.5H8.5A3.5 3.5 0 0 1 5 37.5v-20Z" fill="var(--folder-fill)"/>
  </svg>`,
  folderMini: `<svg viewBox="0 0 20 20" fill="none">
    <path d="M2 5.5A1.5 1.5 0 0 1 3.5 4h4.2l1.3 1.5h7.5A1.5 1.5 0 0 1 18 7v8.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 2 15.5v-10Z" fill="var(--folder-fill)" stroke="var(--folder-stroke)" stroke-width="0.7"/>
  </svg>`,
  video: `<svg class="type-svg" viewBox="0 0 48 48" fill="none">
    <rect x="6" y="10" width="36" height="28" rx="5" fill="rgba(37,99,235,0.13)" stroke="var(--cat-video)" stroke-width="2"/>
    <path d="M20 18.2L30.5 24 20 29.8V18.2Z" fill="var(--cat-video)"/>
  </svg>`,
  audio: `<svg class="type-svg" viewBox="0 0 48 48" fill="none">
    <rect x="7" y="8" width="34" height="32" rx="6" fill="rgba(13,148,136,0.13)" stroke="var(--cat-audio)" stroke-width="2"/>
    <path d="M15 24v0M19.5 18.5v11M24 14v20M28.5 19.5v9M33 22v4" stroke="var(--cat-audio)" stroke-width="2.6" stroke-linecap="round"/>
  </svg>`,
  image: `<svg class="type-svg" viewBox="0 0 48 48" fill="none">
    <rect x="7" y="9" width="34" height="30" rx="5" fill="rgba(124,58,237,0.12)" stroke="var(--cat-image)" stroke-width="2"/>
    <circle cx="17.5" cy="18.5" r="3" fill="var(--cat-image)"/>
    <path d="M10 35l9.5-9.5 6.5 6.5 5-5 7 8" stroke="var(--cat-image)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,
  document: `<svg class="type-svg" viewBox="0 0 48 48" fill="none">
    <path d="M12 7h16l9 9v23a3 3 0 0 1-3 3H12a3 3 0 0 1-3-3V10a3 3 0 0 1 3-3Z" fill="rgba(100,116,139,0.11)" stroke="var(--cat-doc)" stroke-width="2"/>
    <path d="M28 7v9h9M15 24h16M15 30h11" stroke="var(--cat-doc)" stroke-width="2" stroke-linecap="round"/>
  </svg>`,
  archive: `<svg class="type-svg" viewBox="0 0 48 48" fill="none">
    <rect x="8" y="9" width="32" height="30" rx="4" fill="rgba(217,119,6,0.12)" stroke="#d97706" stroke-width="2"/>
    <path d="M24 9v18M21 14h6M21 19h6M21 24h6" stroke="#d97706" stroke-width="2.2" stroke-linecap="round"/>
  </svg>`,
};

function getItemSvg(item, mini = false) {
  if (item.isDirectory) return mini ? ICONS.folderMini : ICONS.folder;
  if (item.category === 'video') return ICONS.video;
  if (item.category === 'audio') return ICONS.audio;
  if (item.category === 'image') return ICONS.image;
  if (item.category === 'archive') return ICONS.archive;
  return ICONS.document;
}

// Formatting Utilities
function formatBytes(bytes) {
  if (bytes == null || Number.isNaN(bytes)) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

function formatDate(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg, durationMs = 2400) {
  const stack = document.getElementById('toastStack');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, durationMs);
}

// ============================================================
// Session token transport (works even when a preview proxy strips cookies)
// ============================================================
const SESSION_TOKEN_KEY = 'me_session_token';
const SESSION_TOKEN_PARAM = '_st';
const SESSION_HANDOFF_PARAM = '_h';
const AUTORESTORE_GUARD_KEY = 'me_autorestore_at';
let sessionToken = '';

function sessionStores() {
  const stores = [];
  try { const s = window.sessionStorage; if (s) stores.push(s); } catch {}
  try { const s = window.localStorage; if (s) stores.push(s); } catch {}
  return stores;
}

function storageWorks() {
  for (const store of sessionStores()) {
    try {
      const probe = '__me_probe__';
      store.setItem(probe, '1');
      store.removeItem(probe);
      return true;
    } catch {}
  }
  return false;
}

function readStoredSessionToken() {
  for (const store of sessionStores()) {
    try {
      const value = store.getItem(SESSION_TOKEN_KEY);
      if (value) return value;
    } catch {}
  }
  return '';
}

function storeSessionToken(token) {
  sessionToken = String(token || '');
  for (const store of sessionStores()) {
    try {
      if (sessionToken) store.setItem(SESSION_TOKEN_KEY, sessionToken);
      else store.removeItem(SESSION_TOKEN_KEY);
    } catch {}
  }
}

// Adds the session token to a same-origin URL for requests the browser makes
// itself (img/video/audio/iframe/download links), which cannot carry headers.
function authUrl(url) {
  if (!url || typeof url !== 'string' || !sessionToken) return url;
  if (!url.startsWith('/') || url.startsWith('//')) return url;
  const hashIdx = url.indexOf('#');
  const hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
  const base = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  if (new RegExp(`[?&]${SESSION_TOKEN_PARAM}=`).test(base)) return url;
  return `${base}${base.includes('?') ? '&' : '?'}${SESSION_TOKEN_PARAM}=${encodeURIComponent(sessionToken)}${hash}`;
}

function downloadUrl(url) {
  const authed = authUrl(url);
  return `${authed}${authed.includes('?') ? '&' : '?'}download=1`;
}

(function initSessionTransport() {
  let fromUrl = '';
  let canStore = false;
  try {
    const url = new URL(location.href);
    fromUrl = url.searchParams.get(SESSION_TOKEN_PARAM) || '';
    const hasNavParam = Boolean(fromUrl) || url.searchParams.has(SESSION_HANDOFF_PARAM);
    canStore = storageWorks();
    // Hide the token from the address bar/history once storage can carry it
    // across reloads. Without usable storage, keep ?_st in the URL so a reload
    // in a locked-down embedded frame still authenticates.
    if (canStore && hasNavParam) {
      try {
        url.searchParams.delete(SESSION_TOKEN_PARAM);
        url.searchParams.delete(SESSION_HANDOFF_PARAM);
        history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      } catch {}
    }
  } catch {}
  if (fromUrl) storeSessionToken(fromUrl);
  else sessionToken = readStoredSessionToken();

  const nativeFetch = window.fetch.bind(window);
  window.fetch = function mediaVidAuthFetch(input, init) {
    let nextInput = input;
    let nextInit = init;
    try {
      const raw = typeof input === 'string' ? input : (input instanceof URL ? input.href : '');
      if (sessionToken && raw) {
        const resolved = new URL(raw, location.href);
        const authExempt = resolved.pathname === '/api/auth/login'
          || resolved.pathname === '/api/auth/signup'
          || resolved.pathname === '/api/auth/resend'
          || resolved.pathname === '/api/auth/session';
        if (resolved.origin === location.origin && !authExempt) {
          if (typeof input === 'string') nextInput = authUrl(input);
          else nextInput = new URL(authUrl(resolved.pathname + resolved.search + resolved.hash), resolved.origin);
          const headers = new Headers(nextInit?.headers || undefined);
          if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${sessionToken}`);
          nextInit = { ...(nextInit || {}), headers };
        }
      }
    } catch {}
    const pending = nativeFetch(nextInput, nextInit);
    pending.then((res) => {
      try {
        const fresh = res.headers.get('X-Session-Token');
        if (!fresh || fresh === sessionToken) return;
        let responsePath = '';
        try { responsePath = new URL(res.url || location.href, location.href).pathname; } catch {}
        if (responsePath !== '/api/auth/logout') storeSessionToken(fresh);
      } catch {}
    }).catch(() => {});
    return pending;
  };
})();

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) handleSessionExpired();
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

// ============================================================
// Account & Cloud Preferences (Supabase Auth via /api/auth/*)
// ============================================================
const SORT_FIELDS = new Set(['name', 'mtimeMs', 'size', 'typeLabel']);
const auth = { user: null, ready: false };
let prefSaveTimer = 0;
let sessionRedirecting = false;

function handleSessionExpired() {
  if (sessionRedirecting) return;
  sessionRedirecting = true;
  storeSessionToken('');
  clearTimeout(prefSaveTimer);
  const here = location.pathname + location.search;
  const next = here && here !== '/' && !here.startsWith('/login') ? `?next=${encodeURIComponent(here)}` : '';
  location.replace(`/login.html${next}`);
}

function currentPreferences() {
  return {
    theme: state.theme === 'dark' ? 'dark' : 'light',
    viewMode: state.viewMode === 'details' ? 'details' : 'grid',
    sortField: SORT_FIELDS.has(state.sortField) ? state.sortField : 'name',
    sortAsc: Boolean(state.sortAsc),
    inspectorOpen: Boolean(state.inspectorOpen),
  };
}

function setSyncNote(text, kind = 'ok') {
  const row = document.getElementById('accountSyncRow');
  const note = document.getElementById('accountSyncNote');
  if (!row || !note) return;
  row.dataset.state = kind;
  note.textContent = text;
}

async function savePreferencesNow() {
  if (!auth.ready) return;
  setSyncNote('Saving preferences…', 'busy');
  try {
    const res = await fetch('/api/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(currentPreferences()),
      keepalive: true,
    });
    if (res.status === 401) {
      handleSessionExpired();
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    setSyncNote('Preferences synced', 'ok');
  } catch {
    setSyncNote('Could not sync preferences', 'err');
  }
}

function scheduleSavePreferences() {
  if (!auth.ready) return;
  clearTimeout(prefSaveTimer);
  prefSaveTimer = setTimeout(savePreferencesNow, 450);
}

function applyPreferences(prefs) {
  if (!prefs) return;
  state.theme = prefs.theme === 'dark' ? 'dark' : 'light';
  state.viewMode = prefs.viewMode === 'details' ? 'details' : 'grid';
  state.sortField = SORT_FIELDS.has(prefs.sortField) ? prefs.sortField : 'name';
  state.sortAsc = prefs.sortAsc !== false;
  state.inspectorOpen = prefs.inspectorOpen !== false;
  localStorage.setItem('explorer_theme', state.theme);
  localStorage.setItem('explorer_view', state.viewMode);
  localStorage.setItem('explorer_sort_field', state.sortField);
  localStorage.setItem('explorer_sort_asc', String(state.sortAsc));
  localStorage.setItem('explorer_inspector', String(state.inspectorOpen));
  applyTheme();
  applyLayoutState();
}

function accountInitials(name, email) {
  const source = String(name || '').trim() || String(email || '').trim();
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function renderAccount() {
  if (!auth.user) return;
  const name = auth.user.displayName || auth.user.email || 'Account';
  const email = auth.user.email || '';
  const initials = accountInitials(auth.user.displayName, email);
  document.getElementById('accountAvatar').textContent = initials;
  document.getElementById('accountAvatarLg').textContent = initials;
  document.getElementById('accountName').textContent = name;
  document.getElementById('accountMenuName').textContent = name;
  document.getElementById('accountMenuEmail').textContent = email;
  document.getElementById('btnAccount').title = `${name}${email ? ` · ${email}` : ''}`;
}

const accountMenu = (() => {
  const btn = document.getElementById('btnAccount');
  const menu = document.getElementById('accountMenu');
  let open = false;
  function setOpen(next) {
    open = next;
    menu.classList.toggle('hidden', !open);
    btn.setAttribute('aria-expanded', String(open));
  }
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(!open);
  });
  document.addEventListener('click', (e) => {
    if (open && !e.target.closest('#accountWrap')) setOpen(false);
  });
  document.getElementById('btnLogout').addEventListener('click', async () => {
    auth.ready = false;
    clearTimeout(prefSaveTimer);
    setOpen(false);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    storeSessionToken('');
    location.replace('/login.html');
  });
  return { close: () => setOpen(false), isOpen: () => open };
})();

// ============================================================
// Chat Memory (sync Chat Memory/chat-history.json <-> Supabase)
// ============================================================
const memoryUi = (() => {
  const syncBtn = document.getElementById('btnSyncMemory');
  const downloadBtn = document.getElementById('btnDownloadMemory');
  let busy = false;

  function refresh() {
    if (!syncBtn || !downloadBtn) return;
    const ready = Boolean(auth.user && auth.ready);
    syncBtn.disabled = !ready || busy;
    downloadBtn.disabled = !ready || busy;
    syncBtn.dataset.state = busy ? 'busy' : '';
    downloadBtn.dataset.state = busy ? 'busy' : '';
    syncBtn.title = ready
      ? 'Sync Memory: upload Chat Memory/chat-history.json to Supabase'
      : 'Sign in to sync Chat Memory';
    downloadBtn.title = ready
      ? 'Download Memory: fetch your Supabase memory into Chat Memory/chat-history.json'
      : 'Sign in to download Chat Memory';
  }

  async function run(kind) {
    if (busy || !auth.ready) return;
    busy = true;
    refresh();
    try {
      if (kind === 'sync') {
        const res = await apiJson('/api/memory/sync', { method: 'POST' });
        const sessions = `${res.sessionCount} session${res.sessionCount === 1 ? '' : 's'}`;
        const messages = `${res.messageCount} message${res.messageCount === 1 ? '' : 's'}`;
        showToast(`Memory synced to Supabase (${sessions}, ${messages})`);
      } else {
        const res = await apiJson('/api/memory/download', { method: 'POST' });
        const sessions = `${res.sessionCount} session${res.sessionCount === 1 ? '' : 's'}`;
        showToast(`Memory downloaded to ${res.path} (${sessions})`);
        if (typeof refreshCurrent === 'function') refreshCurrent().catch(() => {});
        if (typeof loadTree === 'function') loadTree().catch(() => {});
      }
    } catch (err) {
      showToast(err.message || (kind === 'sync' ? 'Could not sync memory' : 'Could not download memory'), 6500);
    } finally {
      busy = false;
      refresh();
    }
  }

  if (syncBtn) syncBtn.addEventListener('click', () => run('sync'));
  if (downloadBtn) downloadBtn.addEventListener('click', () => run('download'));
  refresh();
  return { refresh };
})();

// Returns false only when the visitor is being redirected to the sign-in page.
async function initAuth() {
  try {
    const res = await fetch('/api/auth/me', { cache: 'no-store' });
    if (res.status === 401) {
      handleSessionExpired();
      return false;
    }
    if (!res.ok) return true;
    const data = await res.json().catch(() => ({}));
    if (!data.user) return true;
    if (data.sessionToken) storeSessionToken(data.sessionToken);
    try { sessionStorage.removeItem(AUTORESTORE_GUARD_KEY); } catch {}
    auth.user = data.user;
    auth.ready = true;
    renderAccount();
    memoryUi.refresh();
    if (data.preferences) applyPreferences(data.preferences);
    else scheduleSavePreferences(); // first sign-in: keep this device's preferences
    return true;
  } catch {
    return true;
  }
}

// Theme & Layout Persistence
function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  document.getElementById('iconMoon').classList.toggle('hidden', state.theme === 'dark');
  document.getElementById('iconSun').classList.toggle('hidden', state.theme === 'light');
}

function isInspectorVisible() {
  return layout.drawerMode ? layout.rightDrawerOpen : state.inspectorOpen;
}

function ensureInspectorVisible() {
  // On narrow screens the inspector stays a closed drawer unless the user opens it
  if (layout.drawerMode || state.inspectorOpen) return;
  state.inspectorOpen = true;
  localStorage.setItem('explorer_inspector', 'true');
  applyLayoutState();
}

function closeLeftDrawerOnNavigate() {
  if (layout.drawerMode && layout.leftDrawerOpen) {
    layout.leftDrawerOpen = false;
    applyLayoutState();
  }
}

function applyLayoutState() {
  const container = document.getElementById('itemsContainer');
  const detailsHeader = document.getElementById('detailsHeader');
  const skillsView = document.getElementById('skillsView');
  const cardsView = document.getElementById('cardsView');
  const isDetails = state.viewMode === 'details';
  const isFileMode = state.mode !== 'skills' && state.mode !== 'cards';

  container.classList.toggle('hidden', !isFileMode);
  container.classList.toggle('grid-mode', !isDetails);
  container.classList.toggle('details-mode', isDetails);
  detailsHeader.classList.toggle('hidden', !isFileMode || !isDetails || state.items.length === 0);

  skillsView.classList.toggle('hidden', state.mode !== 'skills');
  cardsView.classList.toggle('hidden', state.mode !== 'cards');
  if (!isFileMode) {
    document.getElementById('emptyState').classList.add('hidden');
  }

  document.getElementById('btnViewGrid').classList.toggle('active', !isDetails);
  document.getElementById('btnViewDetails').classList.toggle('active', isDetails);
  document.getElementById('statusGridBtn').classList.toggle('active', !isDetails);
  document.getElementById('statusDetailsBtn').classList.toggle('active', isDetails);

  // Desktop: panes collapse in-flow. Narrow (drawer mode): panes are overlay drawers
  // driven by body classes, hidden until their toolbar button is pressed.
  const isDrawer = layout.drawerMode;
  const sidebar = document.getElementById('sidebar');
  sidebar.classList.toggle('collapsed', !isDrawer && layout.sidebarCollapsed);
  document.body.classList.toggle('is-drawer-mode', isDrawer);
  document.body.classList.toggle('drawer-left-open', isDrawer && layout.leftDrawerOpen);

  const inspector = document.getElementById('inspectorPane');
  inspector.classList.toggle('collapsed', !isDrawer && !state.inspectorOpen);
  document.body.classList.toggle('drawer-right-open', isDrawer && layout.rightDrawerOpen);

  const sidebarVisible = isDrawer ? layout.leftDrawerOpen : !layout.sidebarCollapsed;
  document.getElementById('btnSidebarToggle').classList.toggle('active-toggle', sidebarVisible);
  document.getElementById('btnSidebarToggle').setAttribute('aria-expanded', String(sidebarVisible));
  document.getElementById('btnToggleInspector').classList.toggle('active-toggle', isInspectorVisible());
  document.getElementById('btnToggleInspector').setAttribute('aria-expanded', String(isInspectorVisible()));

  document.getElementById('sortField').value = state.sortField;
  document.getElementById('sortAscIcon').style.transform = state.sortAsc ? 'rotate(0deg)' : 'rotate(180deg)';

  scheduleCmdLayout();
}

// Sorting (Folders always first, just like Windows Explorer)
function getSortedItems() {
  const arr = [...state.items];
  const dirMul = state.sortAsc ? 1 : -1;
  arr.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) {
      return a.isDirectory ? -1 : 1;
    }
    if (state.sortField === 'size') {
      return (a.size - b.size) * dirMul;
    }
    if (state.sortField === 'mtimeMs') {
      return (a.mtimeMs - b.mtimeMs) * dirMul;
    }
    if (state.sortField === 'typeLabel') {
      const cmp = a.typeLabel.localeCompare(b.typeLabel);
      if (cmp !== 0) return cmp * dirMul;
    }
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * dirMul;
  });
  return arr;
}

// Navigation & Data Loading
async function navigateFolder(relPath, pushHistory = true) {
  state.mode = 'folder';
  state.activeCategory = null;
  state.searchQuery = '';
  document.getElementById('searchInput').value = '';
  document.getElementById('btnClearSearch').classList.add('hidden');

  const data = await apiJson(`/api/list?path=${encodeURIComponent(relPath)}`);
  state.currentPath = data.path;
  state.parentPath = data.parentPath;
  state.breadcrumbs = data.breadcrumbs;
  state.items = data.items;
  state.selectedPaths.clear();
  state.lastClickedIndex = -1;

  // Auto-expand ancestor folders in sidebar tree
  if (state.currentPath) {
    let acc = '';
    for (const seg of state.currentPath.split('/')) {
      acc = acc ? `${acc}/${seg}` : seg;
      state.expandedFolders.add(acc);
    }
  }

  if (pushHistory) {
    state.history = state.history.slice(0, state.historyIndex + 1);
    state.history.push({ mode: 'folder', path: state.currentPath, category: null });
    state.historyIndex = state.history.length - 1;
  }

  renderAll();
}

async function navigateCategory(category, pushHistory = true) {
  state.mode = 'category';
  state.activeCategory = category;
  state.searchQuery = '';
  document.getElementById('searchInput').value = '';
  document.getElementById('btnClearSearch').classList.add('hidden');

  const data = await apiJson(`/api/search?category=${encodeURIComponent(category)}`);
  state.items = data.items;
  state.selectedPaths.clear();
  state.lastClickedIndex = -1;

  if (pushHistory) {
    state.history = state.history.slice(0, state.historyIndex + 1);
    state.history.push({ mode: 'category', path: state.currentPath, category });
    state.historyIndex = state.history.length - 1;
  }

  renderAll();
}

async function navigateSkills(pushHistory = true) {
  state.mode = 'skills';
  state.activeCategory = null;
  state.searchQuery = '';
  document.getElementById('searchInput').value = '';
  document.getElementById('btnClearSearch').classList.add('hidden');

  if (!state.skillsData) {
    state.skillsData = await apiJson('/api/skills');
    if (state.skillsData.skillsCount) {
      document.getElementById('badgeSkills').textContent = state.skillsData.skillsCount;
    }
    if (state.skillsData.styleCardsCount) {
      document.getElementById('badgeCards').textContent = state.skillsData.styleCardsCount;
    }
  }
  if (!state.selectedSkillId && state.skillsData.skills?.length) {
    state.selectedSkillId = state.skillsData.skills[0].id;
  }

  if (pushHistory) {
    state.history = state.history.slice(0, state.historyIndex + 1);
    state.history.push({ mode: 'skills', path: state.currentPath, category: null });
    state.historyIndex = state.history.length - 1;
  }

  renderAll();
}

async function navigateCards(pushHistory = true) {
  state.mode = 'cards';
  state.activeCategory = null;
  document.getElementById('searchInput').value = state.cardsQuery;
  document.getElementById('btnClearSearch').classList.toggle('hidden', !state.cardsQuery);

  if (!state.cardsData) {
    state.cardsData = await apiJson('/api/style-cards');
    if (state.cardsData.cardCount) {
      document.getElementById('badgeCards').textContent = state.cardsData.cardCount;
    }
  }
  if (!state.selectedCardId && state.cardsData.cards?.length) {
    state.selectedCardId = state.cardsData.cards[0].id;
  }

  if (pushHistory) {
    state.history = state.history.slice(0, state.historyIndex + 1);
    state.history.push({ mode: 'cards', path: state.currentPath, category: null });
    state.historyIndex = state.history.length - 1;
  }

  renderAll();
}

async function runSearch(query) {
  const q = query.trim();
  document.getElementById('btnClearSearch').classList.toggle('hidden', !q);
  if (state.mode === 'cards') {
    state.cardsQuery = q.toLowerCase();
    renderCardsStudio();
    renderToolbarAndStatus();
    return;
  }
  if (state.mode === 'skills') {
    state.searchQuery = q.toLowerCase();
    renderSkillsStudio();
    renderToolbarAndStatus();
    return;
  }
  if (!q) {
    if (state.activeCategory) {
      return navigateCategory(state.activeCategory, false);
    }
    return navigateFolder(state.currentPath, false);
  }
  state.mode = 'search';
  state.searchQuery = q;
  const scope = state.activeCategory ? '' : state.currentPath;
  const cat = state.activeCategory || 'all';
  const data = await apiJson(
    `/api/search?q=${encodeURIComponent(q)}&category=${encodeURIComponent(cat)}&path=${encodeURIComponent(scope)}`
  );
  state.items = data.items;
  state.selectedPaths.clear();
  renderAll();
}

async function refreshCurrent() {
  await Promise.all([loadTree(), loadStats()]);
  if (state.mode === 'skills') {
    state.skillsData = null;
    await navigateSkills(false);
  } else if (state.mode === 'cards') {
    state.cardsData = null;
    await navigateCards(false);
  } else if (state.mode === 'search' && state.searchQuery) {
    await runSearch(state.searchQuery);
  } else if (state.mode === 'category' && state.activeCategory) {
    await navigateCategory(state.activeCategory, false);
  } else {
    await navigateFolder(state.currentPath, false);
  }
}

async function loadTree() {
  const data = await apiJson('/api/tree');
  state.tree = data.tree || [];
  renderTree();
}

async function loadStats() {
  const data = await apiJson('/api/stats');
  state.stats = data;
  renderStats();
}

// Render Functions
function renderAll() {
  renderTopNav();
  renderSidebarHighlights();
  renderTree();
  if (state.mode === 'skills') {
    applyLayoutState();
    renderSkillsStudio();
  } else if (state.mode === 'cards') {
    applyLayoutState();
    renderCardsStudio();
  } else {
    renderItems();
  }
  renderToolbarAndStatus();
  renderInspector();
}

function renderTopNav() {
  document.getElementById('btnBack').disabled = state.historyIndex <= 0;
  document.getElementById('btnForward').disabled = state.historyIndex >= state.history.length - 1;
  document.getElementById('btnUp').disabled = state.mode !== 'folder' || state.parentPath === null;

  const crumbIcon = document.getElementById('crumbLeadIcon');
  crumbIcon.innerHTML = ICONS.folderMini;

  const listEl = document.getElementById('breadcrumbList');
  listEl.innerHTML = '';

  if (state.mode === 'skills') {
    const btn = document.createElement('button');
    btn.className = 'crumb-btn current';
    btn.textContent = 'Herk Edit Kit › Installed Skills (15)';
    listEl.appendChild(btn);
  } else if (state.mode === 'cards') {
    const btn = document.createElement('button');
    btn.className = 'crumb-btn current';
    btn.textContent = 'Herk Edit Kit › Style Library Motion Cards (406)';
    listEl.appendChild(btn);
  } else if (state.mode === 'category') {
    const names = { video: 'Videos', audio: 'Audio', image: 'Pictures', document: 'Documents' };
    const btn = document.createElement('button');
    btn.className = 'crumb-btn current';
    btn.textContent = `Vault › ${names[state.activeCategory] || 'Library'}`;
    listEl.appendChild(btn);
  } else {
    state.breadcrumbs.forEach((crumb, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.className = 'crumb-sep';
        sep.textContent = '›';
        listEl.appendChild(sep);
      }
      const btn = document.createElement('button');
      btn.className = 'crumb-btn' + (idx === state.breadcrumbs.length - 1 ? ' current' : '');
      btn.textContent = crumb.name;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        navigateFolder(crumb.path);
      });
      listEl.appendChild(btn);
    });
  }

  const folderLabel = state.currentPath
    ? state.currentPath.split('/').pop()
    : 'Vault';
  document.getElementById('searchInput').placeholder =
    state.mode === 'skills'
      ? 'Filter 15 installed skills…'
      : state.mode === 'cards'
      ? 'Search 406 motion cards (stat, timeline, vox, kallaway)…'
      : state.mode === 'category'
      ? `Search ${state.activeCategory}s`
      : `Search ${folderLabel}`;

  const banner = document.getElementById('filterBanner');
  const bannerText = document.getElementById('filterBannerText');
  if (state.mode === 'category') {
    banner.classList.remove('hidden');
    bannerText.textContent = `Library view: showing all ${state.activeCategory} files across Vault (${state.items.length})`;
  } else if (state.mode === 'search') {
    banner.classList.remove('hidden');
    bannerText.textContent = `Search results for "${state.searchQuery}" (${state.items.length} found)`;
  } else {
    banner.classList.add('hidden');
  }
}

function renderSidebarHighlights() {
  document.querySelectorAll('.sidebar .nav-item').forEach((btn) => {
    const navType = btn.dataset.nav;
    let isActive = false;
    if (navType === 'folder' && state.mode === 'folder' && state.currentPath === '') {
      isActive = true;
    } else if (navType === 'category' && state.mode === 'category' && btn.dataset.category === state.activeCategory) {
      isActive = true;
    } else if (navType === 'skills' && state.mode === 'skills') {
      isActive = true;
    } else if (navType === 'cards' && state.mode === 'cards') {
      isActive = true;
    }
    btn.classList.toggle('active', isActive);
  });
}

function renderTree() {
  const container = document.getElementById('folderTree');
  container.innerHTML = '';

  function appendNodes(nodes, depth) {
    for (const node of nodes) {
      const hasChildren = node.children && node.children.length > 0;
      const isExpanded = state.expandedFolders.has(node.path);
      const isActive = state.mode === 'folder' && state.currentPath === node.path;

      const row = document.createElement('div');
      row.className = 'tree-row' + (isActive ? ' active' : '');
      row.style.paddingLeft = `${8 + depth * 14}px`;
      row.dataset.folderPath = node.path;

      const chev = document.createElement('span');
      chev.className = 'tree-chevron' + (isExpanded ? ' expanded' : '');
      if (hasChildren) {
        chev.innerHTML = `<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 2.5L7.8 6 4 9.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
        chev.addEventListener('click', (e) => {
          e.stopPropagation();
          if (state.expandedFolders.has(node.path)) {
            state.expandedFolders.delete(node.path);
          } else {
            state.expandedFolders.add(node.path);
          }
          renderTree();
        });
      }
      row.appendChild(chev);

      const icon = document.createElement('span');
      icon.className = 'tree-folder-icon';
      icon.innerHTML = ICONS.folderMini;
      row.appendChild(icon);

      const label = document.createElement('span');
      label.className = 'tree-label';
      label.textContent = node.name;
      row.appendChild(label);

      row.addEventListener('click', () => {
        closeLeftDrawerOnNavigate();
        navigateFolder(node.path);
      });
      attachFolderDropTarget(row, node.path);

      container.appendChild(row);

      if (hasChildren && isExpanded) {
        appendNodes(node.children, depth + 1);
      }
    }
  }

  if (state.tree.length === 0) {
    const hint = document.createElement('div');
    hint.style.cssText = 'padding: 6px 10px; font-size: 11.5px; color: var(--text-muted);';
    hint.textContent = 'No subfolders yet';
    container.appendChild(hint);
    return;
  }

  appendNodes(state.tree, 0);
}

function renderStats() {
  if (!state.stats) return;
  const s = state.stats;
  document.getElementById('badgeVideo').textContent = s.byCategory.video.count;
  document.getElementById('badgeAudio').textContent = s.byCategory.audio.count;
  document.getElementById('badgeImage').textContent = s.byCategory.image.count;
  document.getElementById('badgeDoc').textContent = s.byCategory.document.count;

  document.getElementById('storageUsedText').textContent = formatBytes(s.totalBytes);
  document.getElementById('storageMetaText').textContent =
    `${s.totalFiles} file${s.totalFiles === 1 ? '' : 's'} · ${s.totalFolders} folder${s.totalFolders === 1 ? '' : 's'}`;

  const total = Math.max(s.totalBytes, 1);
  const vPct = (s.byCategory.video.bytes / total) * 100;
  const aPct = (s.byCategory.audio.bytes / total) * 100;
  const iPct = (s.byCategory.image.bytes / total) * 100;
  const oPct = Math.max(0, 100 - vPct - aPct - iPct);

  document.getElementById('barVideo').style.width = `${vPct}%`;
  document.getElementById('barAudio').style.width = `${aPct}%`;
  document.getElementById('barImage').style.width = `${iPct}%`;
  document.getElementById('barOther').style.width = `${s.totalBytes > 0 ? oPct : 0}%`;
}

// Client-Side Video Thumbnail & Metadata Extractor
function requestVideoThumbnail(item, imgEl, badgeEl) {
  if (videoMetaCache.has(item.path)) {
    const cached = videoMetaCache.get(item.path);
    if (cached.dataUrl && imgEl) {
      imgEl.src = cached.dataUrl;
      imgEl.classList.remove('hidden');
    }
    if (cached.duration && badgeEl) {
      badgeEl.textContent = formatDuration(cached.duration);
    }
    return;
  }

  thumbQueue.push({ item, imgEl, badgeEl });
  pumpThumbQueue();
}

function pumpThumbQueue() {
  while (activeThumbWorkers < 2 && thumbQueue.length > 0) {
    const job = thumbQueue.shift();
    activeThumbWorkers += 1;
    extractVideoMeta(job.item)
      .then((meta) => {
        if (meta && job.imgEl && job.imgEl.isConnected && meta.dataUrl) {
          job.imgEl.src = meta.dataUrl;
          job.imgEl.classList.remove('hidden');
        }
        if (meta && job.badgeEl && job.badgeEl.isConnected && meta.duration) {
          job.badgeEl.textContent = formatDuration(meta.duration);
        }
      })
      .finally(() => {
        activeThumbWorkers -= 1;
        pumpThumbQueue();
      });
  }
}

function extractVideoMeta(item) {
  if (videoMetaCache.has(item.path)) {
    return Promise.resolve(videoMetaCache.get(item.path));
  }

  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = authUrl(item.url);

    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      video.removeAttribute('src');
      video.load();
      if (val) videoMetaCache.set(item.path, val);
      resolve(val);
    };

    const timer = setTimeout(() => finish(null), 6500);

    video.addEventListener('loadedmetadata', () => {
      const targetTime = Number.isFinite(video.duration) && video.duration > 0.5
        ? Math.min(1.2, video.duration * 0.25)
        : 0.1;
      video.currentTime = targetTime;
    }, { once: true });

    video.addEventListener('seeked', () => {
      clearTimeout(timer);
      try {
        const vw = video.videoWidth || 320;
        const vh = video.videoHeight || 180;
        const scale = Math.min(1, 360 / vw);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vw * scale));
        canvas.height = Math.max(1, Math.round(vh * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
        finish({
          dataUrl,
          duration: video.duration,
          width: vw,
          height: vh,
        });
      } catch {
        finish({
          dataUrl: null,
          duration: video.duration,
          width: video.videoWidth,
          height: video.videoHeight,
        });
      }
    }, { once: true });

    video.addEventListener('error', () => {
      clearTimeout(timer);
      finish(null);
    }, { once: true });
  });
}

function renderItems() {
  applyLayoutState();
  const sorted = getSortedItems();
  const container = document.getElementById('itemsContainer');
  const emptyEl = document.getElementById('emptyState');
  container.innerHTML = '';

  if (sorted.length === 0) {
    emptyEl.classList.remove('hidden');
    document.getElementById('emptyTitle').textContent =
      state.mode === 'search'
        ? 'No matching items found'
        : state.mode === 'category'
        ? `No ${state.activeCategory} files yet`
        : 'This folder is empty';
    return;
  }

  emptyEl.classList.add('hidden');
  const cutSet = state.clipboard.cut ? new Set(state.clipboard.paths) : new Set();

  if (state.viewMode === 'grid') {
    sorted.forEach((item, index) => {
      const isSel = state.selectedPaths.has(item.path);
      const card = document.createElement('div');
      card.className = 'item-card' + (isSel ? ' selected' : '') + (cutSet.has(item.path) ? ' cut-dim' : '');
      card.dataset.path = item.path;
      card.draggable = true;

      const check = document.createElement('input');
      check.type = 'checkbox';
      check.className = 'card-check';
      check.checked = isSel;
      check.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleSelectItem(item.path, index, true, e.shiftKey);
      });
      card.appendChild(check);

      const thumb = document.createElement('div');
      thumb.className = 'card-thumb' + (item.isDirectory ? ' folder-thumb' : '');

      if (item.category === 'image') {
        const img = document.createElement('img');
        img.className = 'thumb-img';
        img.loading = 'lazy';
        img.src = authUrl(item.url);
        img.alt = item.name;
        thumb.appendChild(img);
      } else if (item.category === 'video') {
        thumb.insertAdjacentHTML('beforeend', ICONS.video);
        const img = document.createElement('img');
        img.className = 'thumb-img hidden';
        img.style.position = 'absolute';
        img.style.inset = '0';
        img.alt = item.name;
        thumb.appendChild(img);

        const playOverlay = document.createElement('div');
        playOverlay.className = 'thumb-play-pill';
        playOverlay.innerHTML = `<div class="thumb-play-circle"><svg viewBox="0 0 20 20" fill="currentColor"><path d="M6.5 4.5l9 5.5-9 5.5v-11z"/></svg></div>`;
        thumb.appendChild(playOverlay);

        const badge = document.createElement('span');
        badge.className = 'thumb-badge';
        badge.textContent = item.ext.slice(1).toUpperCase();
        thumb.appendChild(badge);

        requestVideoThumbnail(item, img, badge);
      } else if (item.category === 'audio') {
        thumb.insertAdjacentHTML('beforeend', ICONS.audio);
        const playOverlay = document.createElement('div');
        playOverlay.className = 'thumb-play-pill';
        playOverlay.innerHTML = `<div class="thumb-play-circle"><svg viewBox="0 0 20 20" fill="currentColor"><path d="M6.5 4.5l9 5.5-9 5.5v-11z"/></svg></div>`;
        thumb.appendChild(playOverlay);

        const badge = document.createElement('span');
        badge.className = 'thumb-badge';
        badge.textContent = item.ext.slice(1).toUpperCase();
        thumb.appendChild(badge);
      } else {
        thumb.insertAdjacentHTML('beforeend', getItemSvg(item, false));
        if (!item.isDirectory && item.ext) {
          const badge = document.createElement('span');
          badge.className = 'thumb-badge';
          badge.textContent = item.ext.slice(1).toUpperCase();
          thumb.appendChild(badge);
        }
      }

      card.appendChild(thumb);

      const nameEl = document.createElement('div');
      nameEl.className = 'card-name';
      nameEl.title = item.name;
      nameEl.textContent = item.name;
      card.appendChild(nameEl);

      const subEl = document.createElement('div');
      subEl.className = 'card-sub';
      subEl.textContent = item.isDirectory
        ? `${item.itemCount ?? 0} item${item.itemCount === 1 ? '' : 's'}`
        : formatBytes(item.size);
      card.appendChild(subEl);

      bindItemInteractions(card, item, index, sorted);
      container.appendChild(card);
    });
  } else {
    // Details View
    const selectAll = document.getElementById('selectAllCheckbox');
    selectAll.checked = sorted.length > 0 && state.selectedPaths.size === sorted.length;

    sorted.forEach((item, index) => {
      const isSel = state.selectedPaths.has(item.path);
      const row = document.createElement('div');
      row.className = 'detail-row' + (isSel ? ' selected' : '') + (cutSet.has(item.path) ? ' cut-dim' : '');
      row.dataset.path = item.path;
      row.draggable = true;

      const parentFolder = item.path.includes('/')
        ? item.path.slice(0, item.path.lastIndexOf('/'))
        : 'Vault';

      row.innerHTML = `
        <div class="col-check"><input type="checkbox" ${isSel ? 'checked' : ''} /></div>
        <div class="detail-name-cell">
          <span class="detail-mini-icon">${
            item.category === 'image'
              ? `<img src="${escapeHtml(authUrl(item.url))}" loading="lazy" alt="" />`
              : getItemSvg(item, true)
          }</span>
          <span class="detail-filename" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
          ${state.mode !== 'folder' ? `<span class="detail-subpath">in ${escapeHtml(parentFolder)}</span>` : ''}
        </div>
        <div class="detail-meta-cell">${formatDate(item.mtimeMs)}</div>
        <div class="detail-meta-cell col-type">${escapeHtml(item.typeLabel)}</div>
        <div class="detail-size-cell">${item.isDirectory ? '' : formatBytes(item.size)}</div>
      `;

      const cb = row.querySelector('input[type="checkbox"]');
      cb.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleSelectItem(item.path, index, true, e.shiftKey);
      });

      bindItemInteractions(row, item, index, sorted);
      container.appendChild(row);
    });
  }
}

function bindItemInteractions(el, item, index, sortedList) {
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    const multi = e.ctrlKey || e.metaKey;
    toggleSelectItem(item.path, index, multi, e.shiftKey, sortedList);
  });

  el.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    openItem(item, sortedList);
  });

  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!state.selectedPaths.has(item.path)) {
      state.selectedPaths.clear();
      state.selectedPaths.add(item.path);
      state.lastClickedIndex = index;
      renderItems();
      renderToolbarAndStatus();
      renderInspector();
    }
    openContextMenu(e.clientX, e.clientY, item, sortedList);
  });

  // Drag source for moving files into folders
  el.addEventListener('dragstart', (e) => {
    if (!state.selectedPaths.has(item.path)) {
      state.selectedPaths.clear();
      state.selectedPaths.add(item.path);
      renderItems();
      renderToolbarAndStatus();
    }
    const paths = Array.from(state.selectedPaths);
    e.dataTransfer.setData('application/x-explorer-paths', JSON.stringify(paths));
    e.dataTransfer.effectAllowed = 'move';
  });

  if (item.isDirectory) {
    attachFolderDropTarget(el, item.path);
  }
}

function attachFolderDropTarget(targetEl, destFolderPath) {
  targetEl.addEventListener('dragover', (e) => {
    if (e.dataTransfer.types.includes('application/x-explorer-paths') || e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      e.stopPropagation();
      targetEl.classList.add('drop-hover');
    }
  });

  targetEl.addEventListener('dragleave', () => {
    targetEl.classList.remove('drop-hover');
  });

  targetEl.addEventListener('drop', async (e) => {
    targetEl.classList.remove('drop-hover');
    if (e.dataTransfer.types.includes('application/x-explorer-paths')) {
      e.preventDefault();
      e.stopPropagation();
      try {
        const paths = JSON.parse(e.dataTransfer.getData('application/x-explorer-paths'));
        if (!paths.length) return;
        await apiJson('/api/move', {
          method: 'POST',
          body: JSON.stringify({ paths, destinationDir: destFolderPath, copy: false }),
        });
        showToast(`Moved ${paths.length} item${paths.length === 1 ? '' : 's'} to ${destFolderPath || 'Vault'}`);
        await refreshCurrent();
      } catch (err) {
        showToast(err.message);
      }
    } else if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      document.getElementById('dropOverlay').classList.add('hidden');
      const entries = await extractDroppedFiles(e.dataTransfer);
      uploadEntries(entries, destFolderPath);
    }
  });
}

function toggleSelectItem(itemPath, index, isToggle, isRange, sortedList = getSortedItems()) {
  if (isRange && state.lastClickedIndex !== -1) {
    const start = Math.min(state.lastClickedIndex, index);
    const end = Math.max(state.lastClickedIndex, index);
    if (!isToggle) state.selectedPaths.clear();
    for (let i = start; i <= end; i++) {
      if (sortedList[i]) state.selectedPaths.add(sortedList[i].path);
    }
  } else if (isToggle) {
    if (state.selectedPaths.has(itemPath)) {
      state.selectedPaths.delete(itemPath);
    } else {
      state.selectedPaths.add(itemPath);
    }
    state.lastClickedIndex = index;
  } else {
    state.selectedPaths.clear();
    state.selectedPaths.add(itemPath);
    state.lastClickedIndex = index;
  }

  renderItems();
  renderToolbarAndStatus();
  renderInspector();
}

function renderSkillsStudio() {
  const wrap = document.getElementById('skillsView');
  wrap.innerHTML = '';
  const data = state.skillsData;
  if (!data || !data.skills) {
    wrap.innerHTML = `<div style="padding:20px;color:var(--text-muted)">Loading installed skills…</div>`;
    return;
  }

  const q = (state.searchQuery || '').toLowerCase();
  const filtered = data.skills.filter(
    (s) =>
      !q ||
      s.id.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q) ||
      s.group.toLowerCase().includes(q)
  );

  const hero = document.createElement('div');
  hero.className = 'studio-hero';
  hero.innerHTML = `
    <div>
      <div class="studio-hero-title">Herk Edit Kit v${escapeHtml(data.kitVersion || '2.0.0')} — ${data.skillsCount} Installed Agent Skills</div>
      <div class="studio-hero-sub">Mirrored across <code>.claude/skills</code> &amp; <code>.agents/skills</code> · FFmpeg + GSAP 3.14 + HyperFrames ready</div>
    </div>
    <div class="studio-hero-actions">
      <button class="cmd-btn" id="btnHeroBrowseVaultKit">Open Vault Kit Folder</button>
      <button class="cmd-btn" id="btnHeroDoctor">Verify Kit (11 Tests)</button>
      <button class="cmd-btn primary-solid" id="btnHeroRunPipeline">Run Skill Tool…</button>
    </div>
  `;
  wrap.appendChild(hero);

  hero.querySelector('#btnHeroBrowseVaultKit')?.addEventListener('click', () => {
    navigateFolder('Herk Edit Kit');
  });
  hero.querySelector('#btnHeroDoctor')?.addEventListener('click', () => {
    openSkillRunnerModal('kit-doctor');
  });
  hero.querySelector('#btnHeroRunPipeline')?.addEventListener('click', () => {
    openSkillRunnerModal('cut-silences');
  });

  const groups = new Map();
  for (const s of filtered) {
    if (!groups.has(s.group)) groups.set(s.group, []);
    groups.get(s.group).push(s);
  }

  for (const [groupName, groupSkills] of groups.entries()) {
    const sec = document.createElement('section');
    sec.className = 'skill-group-section';
    sec.innerHTML = `<h4 class="skill-group-heading">${escapeHtml(groupName)} (${groupSkills.length})</h4>`;
    const grid = document.createElement('div');
    grid.className = 'skills-grid';

    for (const skill of groupSkills) {
      const card = document.createElement('div');
      card.className = 'skill-card' + (state.selectedSkillId === skill.id ? ' selected' : '');
      card.innerHTML = `
        <div class="skill-card-top">
          <span class="skill-id">${escapeHtml(skill.id)}</span>
          <span class="skill-tag">${escapeHtml(skill.badge)}</span>
        </div>
        <div class="skill-desc">${escapeHtml(skill.description)}</div>
        <div class="skill-card-footer">
          <span>${skill.scriptCount} script${skill.scriptCount === 1 ? '' : 's'} · ${skill.referenceCount} ref${skill.referenceCount === 1 ? '' : 's'}</span>
          <span class="skill-cmd-chip">${escapeHtml(skill.claudeCmd)}</span>
        </div>
      `;
      card.addEventListener('click', () => {
        state.selectedSkillId = skill.id;
        state.selectedSkillFile = 'SKILL.md';
        ensureInspectorVisible();
        renderSkillsStudio();
        renderInspector();
      });
      card.addEventListener('dblclick', () => {
        if (skill.runnableTool === 'browse-cards') {
          navigateCards(true);
        } else if (skill.runnableTool) {
          openSkillRunnerModal(skill.runnableTool);
        } else {
          navigateFolder(`Herk Edit Kit/Skills/${skill.id}`);
        }
      });
      grid.appendChild(card);
    }

    sec.appendChild(grid);
    wrap.appendChild(sec);
  }
}

function getFilteredCards() {
  const all = state.cardsData?.cards || [];
  const f = state.cardsFilter;
  const q = (state.cardsQuery || '').toLowerCase();
  return all.filter((c) => {
    if (f === 'vox-explainer' && c.styleId !== 'vox-explainer') return false;
    if (f === 'kallaway' && c.styleId !== 'kallaway') return false;
    if (f === 'tier1' && c.tier !== 'tier1') return false;
    if (f === 'tier2' && c.tier !== 'tier2') return false;
    if (q) {
      const hay = `${c.id} ${c.name} ${c.purpose} ${c.description} ${c.styleName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderCardsStudio() {
  const wrap = document.getElementById('cardsView');
  wrap.innerHTML = '';
  if (!state.cardsData) {
    wrap.innerHTML = `<div style="padding:20px;color:var(--text-muted)">Loading 406 Style Library cards…</div>`;
    return;
  }

  const filtered = getFilteredCards();

  const hero = document.createElement('div');
  hero.className = 'studio-hero';
  hero.innerHTML = `
    <div>
      <div class="studio-hero-title">Style Library — ${state.cardsData.cardCount} Motion-Graphics Cards</div>
      <div class="studio-hero-sub">Click any card for live 1920×1080 GSAP animation preview · Double-click for theater view · Copy directly to Vault</div>
    </div>
    <div class="studio-hero-actions">
      <button class="cmd-btn" id="btnCardsOpenTemplates">Scene Templates in Vault</button>
    </div>
  `;
  wrap.appendChild(hero);
  hero.querySelector('#btnCardsOpenTemplates')?.addEventListener('click', () => {
    navigateFolder('Herk Edit Kit/Scene Templates');
  });

  const filterBar = document.createElement('div');
  filterBar.className = 'cards-filter-bar';
  const filters = [
    { id: 'all', label: `All (${state.cardsData.cardCount})` },
    { id: 'vox-explainer', label: '01 Vox Explainer (106)' },
    { id: 'kallaway', label: '02 Kallaway (300)' },
    { id: 'tier1', label: 'Tier 1: Full-Screen Takeovers' },
    { id: 'tier2', label: 'Tier 2: Face-Safe Overlays' },
  ];
  for (const pill of filters) {
    const btn = document.createElement('button');
    btn.className = 'pill-filter' + (state.cardsFilter === pill.id ? ' active' : '');
    btn.textContent = pill.label;
    btn.addEventListener('click', () => {
      state.cardsFilter = pill.id;
      const nextList = getFilteredCards();
      if (nextList.length && !nextList.some((c) => c.id === state.selectedCardId)) {
        state.selectedCardId = nextList[0].id;
      }
      renderCardsStudio();
      renderToolbarAndStatus();
      renderInspector();
    });
    filterBar.appendChild(btn);
  }
  wrap.appendChild(filterBar);

  const shown = filtered.slice(0, 160);
  const grid = document.createElement('div');
  grid.className = 'motion-cards-grid';

  for (const card of shown) {
    const tile = document.createElement('div');
    tile.className = 'motion-card-tile' + (state.selectedCardId === card.id ? ' selected' : '');
    const isVox = card.styleId === 'vox-explainer';
    tile.innerHTML = `
      <div class="mc-header">
        <span class="mc-style-badge ${isVox ? 'mc-style-vox' : 'mc-style-kal'}">${isVox ? 'VOX' : 'KALLAWAY'}</span>
        <span class="mc-tier">${escapeHtml(card.tier || 'card')}</span>
      </div>
      <div class="mc-title" title="${escapeHtml(card.id)}">${escapeHtml(card.name || card.id)}</div>
      <div class="mc-purpose">${escapeHtml(card.purpose || card.description || 'Animated GSAP card')}</div>
      <div class="mc-slots">${card.slots.length} editable slot${card.slots.length === 1 ? '' : 's'}</div>
    `;
    tile.addEventListener('click', () => {
      state.selectedCardId = card.id;
      ensureInspectorVisible();
      renderCardsStudio();
      renderInspector();
    });
    tile.addEventListener('dblclick', () => {
      openCardInLightbox(card);
    });
    grid.appendChild(tile);
  }

  wrap.appendChild(grid);

  if (filtered.length > shown.length) {
    const moreNote = document.createElement('div');
    moreNote.style.cssText = 'margin-top:14px;font-size:12px;color:var(--text-muted);text-align:center;';
    moreNote.textContent = `Showing first ${shown.length} of ${filtered.length} matching cards — use the top search bar to filter further.`;
    wrap.appendChild(moreNote);
  }
}

function openCardInLightbox(card) {
  state.lightboxIndex = 0;
  lightboxItems = [];
  const lb = document.getElementById('mediaLightbox');
  lb.classList.remove('hidden');
  document.getElementById('lightboxBadge').textContent = `${card.styleName} · ${card.tier}`;
  document.getElementById('lightboxTitle').textContent = `${card.id} (${card.file})`;
  document.getElementById('btnLightboxDownload').href = authUrl(card.previewUrl);
  document.getElementById('lightboxSpeed').classList.add('hidden');
  document.getElementById('btnLightboxPip').classList.add('hidden');
  document.getElementById('btnLightboxPrev').classList.add('hidden');
  document.getElementById('btnLightboxNext').classList.add('hidden');

  const stage = document.getElementById('stageMediaWrap');
  stage.innerHTML = `<iframe class="lightbox-card-iframe" src="${escapeHtml(authUrl(card.previewUrl))}" title="${escapeHtml(card.id)}"></iframe>`;
}

function renderToolbarAndStatus() {
  if (state.mode === 'skills') {
    document.getElementById('statusItemCount').textContent = `${state.skillsData?.skillsCount || 15} installed skills`;
    document.getElementById('statusSelSep').classList.add('hidden');
    document.getElementById('statusSelectionInfo').textContent = '';
    scheduleCmdLayout();
    return;
  }
  if (state.mode === 'cards') {
    const count = getFilteredCards().length;
    document.getElementById('statusItemCount').textContent = `${count} motion cards`;
    document.getElementById('statusSelSep').classList.add('hidden');
    document.getElementById('statusSelectionInfo').textContent = '';
    scheduleCmdLayout();
    return;
  }

  const selCount = state.selectedPaths.size;
  const selectedItems = state.items.filter((i) => state.selectedPaths.has(i.path));
  const singleFile = selCount === 1 && selectedItems[0] && !selectedItems[0].isDirectory;

  document.getElementById('btnCut').disabled = selCount === 0;
  document.getElementById('btnCopy').disabled = selCount === 0;
  document.getElementById('btnPaste').disabled = state.clipboard.paths.length === 0 || state.mode !== 'folder';
  document.getElementById('pasteLabel').textContent =
    state.clipboard.paths.length > 0 ? `Paste (${state.clipboard.paths.length})` : 'Paste';
  document.getElementById('btnRename').disabled = selCount !== 1;
  document.getElementById('btnShareLink').disabled = !singleFile;
  document.getElementById('btnDownload').disabled = selectedItems.filter((i) => !i.isDirectory).length === 0;
  document.getElementById('btnDelete').disabled = selCount === 0;

  document.getElementById('statusItemCount').textContent =
    `${state.items.length} item${state.items.length === 1 ? '' : 's'}`;

  const sep = document.getElementById('statusSelSep');
  const selInfo = document.getElementById('statusSelectionInfo');
  if (selCount > 0) {
    const selBytes = selectedItems.reduce((acc, it) => acc + (it.size || 0), 0);
    sep.classList.remove('hidden');
    selInfo.textContent =
      `${selCount} item${selCount === 1 ? '' : 's'} selected` +
      (selBytes > 0 ? `  (${formatBytes(selBytes)})` : '');
  } else {
    sep.classList.add('hidden');
    selInfo.textContent = '';
  }
  scheduleCmdLayout();
}

// Right-Side Details & Live Media Preview Pane
async function renderInspector() {
  if (!isInspectorVisible()) return;
  const pane = document.getElementById('inspectorContent');

  if (state.mode === 'skills') {
    const skill = state.skillsData?.skills?.find((s) => s.id === state.selectedSkillId);
    if (!skill) {
      pane.innerHTML = `<div class="inspector-subtitle">Select an installed skill to inspect its SKILL.md and scripts.</div>`;
      return;
    }

    pane.innerHTML = `
      <div class="inspector-title">${escapeHtml(skill.id)}</div>
      <div class="inspector-subtitle">${escapeHtml(skill.group)} · ${escapeHtml(skill.badge)}</div>
      <div class="inspector-actions" style="margin-top:8px">
        <button class="cmd-btn" id="btnCopyClaudeCmd" title="Copy Claude Code slash command">Copy ${escapeHtml(skill.claudeCmd)}</button>
        <button class="cmd-btn" id="btnCopyCodexCmd" title="Copy Codex skill command">Copy ${escapeHtml(skill.codexCmd)}</button>
        ${skill.runnableTool === 'browse-cards'
          ? `<button class="cmd-btn primary-solid" id="btnInspSkillAction">Browse 406 Cards</button>`
          : skill.runnableTool
          ? `<button class="cmd-btn primary-solid" id="btnInspSkillAction">Run Tool…</button>`
          : `<button class="cmd-btn" id="btnInspOpenVaultSkill">Open in Vault</button>`
        }
      </div>
      <div style="margin:10px 0 6px">
        <label class="runner-label">Inspect Skill File (${1 + skill.scripts.length + skill.references.length} files)</label>
        <select id="inspSkillFileSelect" class="dialog-input" style="padding:5px 8px;font-size:11.5px"></select>
      </div>
      <pre class="skill-md-box" id="inspSkillMdContent">Loading ${escapeHtml(state.selectedSkillFile)}…</pre>
    `;

    document.getElementById('btnCopyClaudeCmd')?.addEventListener('click', async () => {
      await copyText(skill.claudeCmd);
      showToast(`Copied ${skill.claudeCmd}`);
    });
    document.getElementById('btnCopyCodexCmd')?.addEventListener('click', async () => {
      await copyText(skill.codexCmd);
      showToast(`Copied ${skill.codexCmd}`);
    });
    document.getElementById('btnInspSkillAction')?.addEventListener('click', () => {
      if (skill.runnableTool === 'browse-cards') navigateCards(true);
      else if (skill.runnableTool) openSkillRunnerModal(skill.runnableTool);
    });
    document.getElementById('btnInspOpenVaultSkill')?.addEventListener('click', () => {
      navigateFolder(`Herk Edit Kit/Skills/${skill.id}`);
    });

    try {
      const detail = await apiJson(
        `/api/skills/detail?id=${encodeURIComponent(skill.id)}&file=${encodeURIComponent(state.selectedSkillFile)}`
      );
      const sel = document.getElementById('inspSkillFileSelect');
      if (sel) {
        sel.innerHTML = detail.files
          .map((f) => `<option value="${escapeHtml(f)}" ${f === state.selectedSkillFile ? 'selected' : ''}>${escapeHtml(f)}</option>`)
          .join('');
        sel.addEventListener('change', (e) => {
          state.selectedSkillFile = e.target.value;
          renderInspector();
        });
      }
      const mdEl = document.getElementById('inspSkillMdContent');
      if (mdEl) mdEl.textContent = detail.body || detail.raw;
    } catch (err) {
      const mdEl = document.getElementById('inspSkillMdContent');
      if (mdEl) mdEl.textContent = `Failed to read file: ${err.message}`;
    }
    return;
  }

  if (state.mode === 'cards') {
    const card = state.cardsData?.cards?.find((c) => c.id === state.selectedCardId);
    if (!card) {
      pane.innerHTML = `<div class="inspector-subtitle">Click any card to preview its live 1920×1080 GSAP animation.</div>`;
      return;
    }
    pane.innerHTML = `
      <iframe class="card-iframe-frame" src="${escapeHtml(authUrl(card.previewUrl))}" title="${escapeHtml(card.id)}"></iframe>
      <div class="inspector-title" style="margin-top:8px">${escapeHtml(card.name || card.id)}</div>
      <div class="inspector-subtitle">${escapeHtml(card.styleName)} · ${escapeHtml(card.tier)}</div>
      <div class="inspector-actions" style="margin-top:8px">
        <button class="cmd-btn primary-solid" id="btnInspCardTheater">Theater Preview</button>
        <button class="cmd-btn" id="btnInspCopyCardVault">Copy to Vault</button>
      </div>
      <div class="prop-list">
        <div class="prop-row"><span class="prop-key">Card ID</span><span class="prop-val">${escapeHtml(card.id)}</span></div>
        <div class="prop-row"><span class="prop-key">Purpose</span><span class="prop-val">${escapeHtml(card.purpose || '—')}</span></div>
        <div class="prop-row"><span class="prop-key">Source</span><span class="prop-val">${escapeHtml(card.styleFolder)}/${escapeHtml(card.file)}</span></div>
        <div class="prop-row"><span class="prop-key">Slots (${card.slots.length})</span><span class="prop-val">${card.slots.map((s) => escapeHtml(s.key || s.name || s)).join(', ') || 'None'}</span></div>
      </div>
    `;
    document.getElementById('btnInspCardTheater')?.addEventListener('click', () => openCardInLightbox(card));
    document.getElementById('btnInspCopyCardVault')?.addEventListener('click', async () => {
      try {
        const res = await apiJson('/api/skills/copy-card', {
          method: 'POST',
          body: JSON.stringify({
            styleFolder: card.styleFolder,
            file: card.file,
            destDir: 'Custom Cards',
          }),
        });
        await Promise.all([loadTree(), loadStats()]);
        showToast(`Copied ${card.id} + tokens.css to Vault/${res.folder}`);
      } catch (err) {
        showToast(err.message);
      }
    });
    return;
  }

  const selectedItems = state.items.filter((i) => state.selectedPaths.has(i.path));

  if (selectedItems.length === 0) {
    const folderName = state.mode === 'category'
      ? `${state.activeCategory[0].toUpperCase() + state.activeCategory.slice(1)} Library`
      : state.currentPath
      ? state.currentPath.split('/').pop()
      : 'Vault';
    const totalFolderBytes = state.items.reduce((s, i) => s + (i.size || 0), 0);
    const lanUrls = (state.stats?.networkUrls || []).slice(0, 2);

    pane.innerHTML = `
      <div class="inspector-preview-box">
        <div class="inspector-icon-hero">${ICONS.folder}</div>
      </div>
      <div class="inspector-title">${escapeHtml(folderName)}</div>
      <div class="inspector-subtitle">${state.items.length} item${state.items.length === 1 ? '' : 's'} · ${formatBytes(totalFolderBytes)}</div>

      <div class="mini-drop-zone" id="inspectorDropBtn">
        <strong>+ Click or drop files here</strong><br/>
        <span>Upload videos, audio, or any files into this folder</span>
      </div>

      <div class="prop-list">
        <div class="prop-row"><span class="prop-key">Location</span><span class="prop-val">/${escapeHtml(state.currentPath)}</span></div>
        <div class="prop-row"><span class="prop-key">Total Vault</span><span class="prop-val">${state.stats ? formatBytes(state.stats.totalBytes) : '—'}</span></div>
        ${lanUrls.map((u, idx) => `<div class="prop-row"><span class="prop-key">${idx === 0 ? 'Local URL' : 'LAN URL'}</span><span class="prop-val">${escapeHtml(u)}</span></div>`).join('')}
      </div>
    `;
    document.getElementById('inspectorDropBtn')?.addEventListener('click', () => {
      document.getElementById('hiddenFileInput').click();
    });
    return;
  }

  if (selectedItems.length > 1) {
    const totalBytes = selectedItems.reduce((s, i) => s + (i.size || 0), 0);
    pane.innerHTML = `
      <div class="inspector-preview-box">
        <div class="inspector-icon-hero">${ICONS.folder}</div>
      </div>
      <div class="inspector-title">${selectedItems.length} items selected</div>
      <div class="inspector-subtitle">Combined size: ${formatBytes(totalBytes)}</div>
      <div class="inspector-actions">
        <button class="cmd-btn" id="inspMultiDownload">Download files</button>
        <button class="cmd-btn danger-hover" id="inspMultiDelete">Delete selected</button>
      </div>
    `;
    document.getElementById('inspMultiDownload')?.addEventListener('click', downloadSelected);
    document.getElementById('inspMultiDelete')?.addEventListener('click', promptDeleteSelected);
    return;
  }

  const item = selectedItems[0];
  const fullStreamUrl = item.url ? `${window.location.origin}${item.url}` : '';
  const cachedMeta = videoMetaCache.get(item.path);

  let previewHtml = `<div class="inspector-icon-hero">${getItemSvg(item, false)}</div>`;
  if (item.category === 'video') {
    previewHtml = `<video controls preload="metadata" playsinline src="${escapeHtml(authUrl(item.url))}"></video>`;
  } else if (item.category === 'image') {
    previewHtml = `<img src="${escapeHtml(authUrl(item.url))}" alt="${escapeHtml(item.name)}" />`;
  } else if (item.isTextPreviewable) {
    previewHtml = `<pre id="inspectorTextPre">Loading preview…</pre>`;
  }

  pane.innerHTML = `
    <div class="inspector-preview-box">${previewHtml}</div>
    <div class="inspector-title">${escapeHtml(item.name)}</div>
    <div class="inspector-subtitle">${escapeHtml(item.typeLabel)}${item.isDirectory ? '' : ' · ' + formatBytes(item.size)}</div>

    <div class="inspector-actions">
      <button class="cmd-btn primary-solid" id="inspPrimaryOpen">
        ${item.isDirectory ? 'Open folder' : item.category === 'video' ? 'Theater player' : item.category === 'audio' ? 'Play audio' : 'Open preview'}
      </button>
      ${!item.isDirectory ? `<a class="cmd-btn" href="${escapeHtml(downloadUrl(item.url))}" download>Download</a>` : ''}
    </div>

    <div class="prop-list">
      <div class="prop-row"><span class="prop-key">Type</span><span class="prop-val">${escapeHtml(item.typeLabel)}</span></div>
      ${item.isDirectory
        ? `<div class="prop-row"><span class="prop-key">Contains</span><span class="prop-val">${item.itemCount ?? 0} items</span></div>`
        : `<div class="prop-row"><span class="prop-key">Size</span><span class="prop-val">${formatBytes(item.size)} (${item.size.toLocaleString()} bytes)</span></div>`
      }
      ${cachedMeta?.width ? `<div class="prop-row"><span class="prop-key">Dimensions</span><span class="prop-val">${cachedMeta.width} × ${cachedMeta.height}</span></div>` : ''}
      ${cachedMeta?.duration ? `<div class="prop-row"><span class="prop-key">Duration</span><span class="prop-val">${formatDuration(cachedMeta.duration)}</span></div>` : ''}
      <div class="prop-row"><span class="prop-key">Modified</span><span class="prop-val">${formatDate(item.mtimeMs)}</span></div>
      <div class="prop-row"><span class="prop-key">Path</span><span class="prop-val">/${escapeHtml(item.path)}</span></div>
    </div>

    ${!item.isDirectory ? `
      <div class="direct-url-box">
        <span class="direct-url-label">Direct Stream / Download Link</span>
        <div class="direct-url-row">
          <input type="text" readonly value="${escapeHtml(fullStreamUrl)}" id="inspStreamInput" />
          <button class="cmd-btn" id="inspCopyUrlBtn">Copy</button>
        </div>
      </div>
    ` : ''}
  `;

  document.getElementById('inspPrimaryOpen')?.addEventListener('click', () => {
    openItem(item, getSortedItems());
  });

  document.getElementById('inspCopyUrlBtn')?.addEventListener('click', async () => {
    await copyText(fullStreamUrl);
    showToast('Direct stream URL copied to clipboard');
  });

  if (item.isTextPreviewable) {
    try {
      const textData = await apiJson(`/api/text?path=${encodeURIComponent(item.path)}`);
      const pre = document.getElementById('inspectorTextPre');
      if (pre) {
        pre.textContent = textData.content + (textData.truncated ? '\n\n… [Truncated]' : '');
      }
    } catch {
      const pre = document.getElementById('inspectorTextPre');
      if (pre) pre.textContent = 'Unable to preview text.';
    }
  }
}

// Opening Items (Folder, Video Lightbox, Audio Dock, Image/Text Lightbox)
function openItem(item, currentList = getSortedItems()) {
  if (item.isDirectory) {
    navigateFolder(item.path);
    return;
  }
  if (item.category === 'audio') {
    playAudioInDock(item);
    return;
  }
  if (item.category === 'video' || item.category === 'image' || item.isTextPreviewable) {
    const previewables = currentList.filter(
      (i) => !i.isDirectory && (i.category === 'video' || i.category === 'image' || i.isTextPreviewable)
    );
    const idx = previewables.findIndex((i) => i.path === item.path);
    openLightbox(previewables, Math.max(0, idx));
    return;
  }
  window.open(authUrl(item.url), '_blank', 'noopener');
}

// Persistent Bottom Audio Dock
const audioEl = document.getElementById('dockAudioEl');

function playAudioInDock(item) {
  state.currentAudioPath = item.path;
  document.getElementById('audioDock').classList.remove('hidden');
  document.getElementById('audioTrackName').textContent = item.name;
  document.getElementById('audioTrackSub').textContent = `${item.typeLabel} · ${formatBytes(item.size)}`;
  document.getElementById('btnAudioDownload').href = downloadUrl(item.url);

  audioEl.src = authUrl(item.url);
  audioEl.playbackRate = Number(document.getElementById('audioSpeedSelect').value || 1);
  audioEl.play().catch(() => {});
}

function syncAudioPlayIcons() {
  const paused = audioEl.paused;
  document.getElementById('iconAudioPlay').classList.toggle('hidden', !paused);
  document.getElementById('iconAudioPause').classList.toggle('hidden', paused);
}

audioEl.addEventListener('play', syncAudioPlayIcons);
audioEl.addEventListener('pause', syncAudioPlayIcons);
audioEl.addEventListener('timeupdate', () => {
  document.getElementById('audioCurTime').textContent = formatDuration(audioEl.currentTime);
  if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
    document.getElementById('audioDurTime').textContent = formatDuration(audioEl.duration);
    document.getElementById('audioSeek').value = ((audioEl.currentTime / audioEl.duration) * 100).toFixed(2);
  }
});
audioEl.addEventListener('loadedmetadata', () => {
  document.getElementById('audioDurTime').textContent = formatDuration(audioEl.duration);
});
audioEl.addEventListener('ended', () => stepAudioTrack(1));

function stepAudioTrack(delta) {
  const audioList = getSortedItems().filter((i) => i.category === 'audio');
  if (audioList.length === 0) return;
  const idx = audioList.findIndex((i) => i.path === state.currentAudioPath);
  const nextIdx = (idx + delta + audioList.length) % audioList.length;
  playAudioInDock(audioList[nextIdx]);
}

document.getElementById('btnAudioPlayPause').addEventListener('click', () => {
  if (audioEl.paused) audioEl.play();
  else audioEl.pause();
});
document.getElementById('btnAudioPrev').addEventListener('click', () => stepAudioTrack(-1));
document.getElementById('btnAudioNext').addEventListener('click', () => stepAudioTrack(1));
document.getElementById('audioSeek').addEventListener('input', (e) => {
  if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
    audioEl.currentTime = (Number(e.target.value) / 100) * audioEl.duration;
  }
});
document.getElementById('audioSpeedSelect').addEventListener('change', (e) => {
  audioEl.playbackRate = Number(e.target.value);
});
document.getElementById('audioVolume').addEventListener('input', (e) => {
  audioEl.volume = Number(e.target.value);
});
document.getElementById('btnAudioClose').addEventListener('click', () => {
  audioEl.pause();
  audioEl.removeAttribute('src');
  state.currentAudioPath = null;
  document.getElementById('audioDock').classList.add('hidden');
});

// Theater Lightbox (Video / Image / Text)
let lightboxItems = [];

async function openLightbox(items, index) {
  lightboxItems = items;
  state.lightboxIndex = index;
  const item = lightboxItems[index];
  if (!item) return;

  // Pause side-pane preview video if any
  document.querySelectorAll('.inspector-preview-box video').forEach((v) => v.pause());

  const lb = document.getElementById('mediaLightbox');
  lb.classList.remove('hidden');

  document.getElementById('lightboxBadge').textContent = item.category.toUpperCase();
  document.getElementById('lightboxTitle').textContent = item.name;
  document.getElementById('btnLightboxDownload').href = downloadUrl(item.url);

  const isVideo = item.category === 'video';
  document.getElementById('lightboxSpeed').classList.toggle('hidden', !isVideo);
  document.getElementById('btnLightboxPip').classList.toggle('hidden', !isVideo);
  document.getElementById('btnLightboxPrev').classList.toggle('hidden', lightboxItems.length <= 1);
  document.getElementById('btnLightboxNext').classList.toggle('hidden', lightboxItems.length <= 1);

  const stage = document.getElementById('stageMediaWrap');
  stage.innerHTML = '';

  if (isVideo) {
    const vid = document.createElement('video');
    vid.controls = true;
    vid.autoplay = true;
    vid.playsInline = true;
    vid.src = authUrl(item.url);
    vid.playbackRate = Number(document.getElementById('lightboxSpeed').value || 1);
    stage.appendChild(vid);
  } else if (item.category === 'image') {
    const img = document.createElement('img');
    img.src = authUrl(item.url);
    img.alt = item.name;
    stage.appendChild(img);
  } else if (item.isTextPreviewable) {
    const pre = document.createElement('pre');
    pre.className = 'lightbox-code';
    pre.textContent = 'Loading…';
    stage.appendChild(pre);
    try {
      const res = await apiJson(`/api/text?path=${encodeURIComponent(item.path)}`);
      pre.textContent = res.content + (res.truncated ? '\n\n… [Truncated]' : '');
    } catch {
      pre.textContent = 'Could not load text content.';
    }
  }
}

function closeLightbox() {
  const stage = document.getElementById('stageMediaWrap');
  stage.querySelectorAll('video').forEach((v) => {
    v.pause();
    v.removeAttribute('src');
  });
  stage.innerHTML = '';
  document.getElementById('mediaLightbox').classList.add('hidden');
  state.lightboxIndex = -1;
}

document.getElementById('btnLightboxClose').addEventListener('click', closeLightbox);
document.getElementById('lightboxStage').addEventListener('click', (e) => {
  if (e.target.id === 'lightboxStage' || e.target.id === 'stageMediaWrap') {
    closeLightbox();
  }
});
document.getElementById('btnLightboxPrev').addEventListener('click', (e) => {
  e.stopPropagation();
  if (!lightboxItems.length) return;
  const next = (state.lightboxIndex - 1 + lightboxItems.length) % lightboxItems.length;
  openLightbox(lightboxItems, next);
});
document.getElementById('btnLightboxNext').addEventListener('click', (e) => {
  e.stopPropagation();
  if (!lightboxItems.length) return;
  const next = (state.lightboxIndex + 1) % lightboxItems.length;
  openLightbox(lightboxItems, next);
});
document.getElementById('lightboxSpeed').addEventListener('change', (e) => {
  const vid = document.querySelector('#stageMediaWrap video');
  if (vid) vid.playbackRate = Number(e.target.value);
});
document.getElementById('btnLightboxPip').addEventListener('click', async () => {
  const vid = document.querySelector('#stageMediaWrap video');
  if (vid && document.pictureInPictureEnabled) {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await vid.requestPictureInPicture();
    } catch {}
  }
});
document.getElementById('btnLightboxCopyUrl').addEventListener('click', async () => {
  const item = lightboxItems[state.lightboxIndex];
  if (item?.url) {
    await copyText(`${window.location.origin}${item.url}`);
    showToast('Direct stream URL copied');
  }
});

// Streaming Uploads (Multi-File + Recursive Folder Drag-and-Drop)

async function extractDroppedFiles(dataTransfer) {
  const results = [];
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entries = items
    .filter((it) => it.kind === 'file')
    .map((it) => (typeof it.webkitGetAsEntry === 'function' ? it.webkitGetAsEntry() : null));

  if (entries.some(Boolean)) {
    async function traverse(entry, prefix = '') {
      if (!entry) return;
      if (entry.isFile) {
        const file = await new Promise((res, rej) => entry.file(res, rej));
        results.push({ file, relativeName: prefix ? `${prefix}/${file.name}` : file.name });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const dirEntries = [];
        while (true) {
          const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
          if (!batch.length) break;
          dirEntries.push(...batch);
        }
        const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
        for (const child of dirEntries) {
          await traverse(child, nextPrefix);
        }
      }
    }
    for (const entry of entries) {
      await traverse(entry, '');
    }
    return results;
  }

  for (const file of Array.from(dataTransfer.files || [])) {
    results.push({ file, relativeName: file.webkitRelativePath || file.name });
  }
  return results;
}

// ---------------------------------------------------------------------------
// Resumable chunked uploader
//  • files are sent in small chunks; every finished chunk is stored on the server
//  • a dropped connection never deletes anything — it retries automatically
//    (with back-off, and instantly when the browser comes back online)
//  • Pause / Resume / Cancel per file
//  • after a reload or crash, unfinished uploads are listed and continue from
//    the last saved byte once the same file is selected again
// ---------------------------------------------------------------------------
const UPLOAD_CHUNK_MIN = 256 * 1024;
const UPLOAD_CHUNK_MAX = 16 * 1024 * 1024;
const UPLOAD_PARALLEL_FILES = 2;
let uploadChunkSize = 2 * 1024 * 1024; // adapts to connection quality
const uploadTasks = [];
const uploadQueue = [];

function uploadSleep(ms, task) {
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    const onOnline = () => done();
    window.addEventListener('online', onOnline);
    function done() {
      clearTimeout(t);
      window.removeEventListener('online', onOnline);
      if (task) task._wake = null;
      resolve();
    }
    if (task) task._wake = done;
  });
}

function uploadApi(method, url, body) {
  return fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  }).then(async (r) => {
    let data = {};
    try { data = await r.json(); } catch {}
    if (r.status === 401) handleSessionExpired();
    return { status: r.status, data };
  });
}

function ensureUploadDrawer() {
  document.getElementById('uploadDrawer').classList.remove('hidden');
}

function updateUploadHeader() {
  const live = uploadTasks.filter((t) => t.state !== 'cancelled');
  const active = live.filter((t) => ['queued', 'uploading', 'retrying'].includes(t.state));
  const retrying = live.filter((t) => t.state === 'retrying').length;
  const done = live.filter((t) => t.state === 'done').length;
  const waiting = live.filter((t) => ['paused', 'needs-file', 'error'].includes(t.state)).length;
  let title;
  if (active.length) {
    title = retrying
      ? `Reconnecting… ${done} of ${live.length} done`
      : `Uploading ${Math.min(done + 1, live.length)} of ${live.length}…`;
  } else if (waiting) {
    title = `${waiting} upload${waiting === 1 ? '' : 's'} paused${done ? ` · ${done} done` : ''}`;
  } else if (done) {
    title = `Uploaded ${done} file${done === 1 ? '' : 's'}`;
  } else {
    title = 'Uploads';
  }
  document.getElementById('uploadDrawerTitle').textContent = title;
}

function uploadIcon(kind) {
  const p = {
    pause: '<path d="M5.5 4v8M10.5 4v8" stroke-linecap="round"/>',
    play: '<path d="M5.5 3.8l6.5 4.2-6.5 4.2z" stroke-linejoin="round"/>',
    close: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke-linecap="round"/>',
    file: '<path d="M4 2.5h5l3 3v8H4z M9 2.5v3h3" stroke-linejoin="round"/>',
    retry: '<path d="M12.5 8a4.5 4.5 0 1 1-1.3-3.2M12.5 3v2.6H9.9" stroke-linecap="round" stroke-linejoin="round"/>',
  }[kind];
  return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6">${p}</svg>`;
}

class UploadTask {
  constructor({ file = null, relativeName, targetDir, size, sessionId = null, offset = 0 }) {
    this.file = file;
    this.relativeName = relativeName;
    this.targetDir = targetDir;
    this.size = file ? file.size : size;
    this.id = sessionId;
    this.offset = offset;
    this.state = file ? 'queued' : 'needs-file';
    this.failures = 0;
    this.xhr = null;
    this._wake = null;
    this._resolveResume = null;
    this.speed = 0;
    this.buildRow();
    this.render();
  }

  buildRow() {
    const row = document.createElement('div');
    row.className = 'upload-item';
    row.innerHTML = `
      <div class="upload-item-top">
        <span class="upload-item-name" title="${escapeHtml(this.relativeName)}">${escapeHtml(this.relativeName)}</span>
        <span class="upload-item-meta"></span>
        <span class="upload-item-actions">
          <button class="upload-act" data-act="toggle"></button>
          <button class="upload-act danger" data-act="cancel" title="Cancel and remove the partial upload">${uploadIcon('close')}<span>Cancel</span></button>
        </span>
      </div>
      <div class="upload-bar-track"><div class="upload-bar-fill" style="width:0%"></div></div>
      <div class="upload-item-note hidden"></div>`;
    this.row = row;
    this.metaEl = row.querySelector('.upload-item-meta');
    this.barEl = row.querySelector('.upload-bar-fill');
    this.noteEl = row.querySelector('.upload-item-note');
    this.toggleBtn = row.querySelector('[data-act="toggle"]');
    this.cancelBtn = row.querySelector('[data-act="cancel"]');
    this.toggleBtn.addEventListener('click', () => this.onToggle());
    this.cancelBtn.addEventListener('click', () => this.cancel());
    document.getElementById('uploadList').prepend(row);
  }

  pct(extra = 0) {
    if (!this.size) return this.state === 'done' ? 100 : 0;
    return Math.min(100, ((this.offset + extra) / this.size) * 100);
  }

  setNote(text) {
    this.noteEl.textContent = text || '';
    this.noteEl.classList.toggle('hidden', !text);
  }

  render(extra = 0, info = '') {
    const pct = this.pct(extra);
    const pctTxt = `${pct < 10 && pct > 0 ? pct.toFixed(1) : Math.floor(pct)}%`;
    this.barEl.style.width = `${pct}%`;
    this.barEl.classList.toggle('done', this.state === 'done');
    this.barEl.classList.toggle('error', this.state === 'error');
    this.barEl.classList.toggle('warn', ['retrying', 'paused', 'needs-file'].includes(this.state));
    const sizeTxt = `${formatBytes(this.offset + extra)} / ${formatBytes(this.size)}`;
    const meta = {
      queued: `Waiting · ${pctTxt}`,
      uploading: `${pctTxt}${this.speed ? ` · ${formatBytes(this.speed)}/s` : ''}`,
      retrying: info || `Reconnecting · ${pctTxt}`,
      paused: `Paused · ${pctTxt}`,
      'needs-file': `Interrupted · ${pctTxt} saved`,
      done: `Done · ${formatBytes(this.size)}`,
      error: info || 'Failed',
      cancelled: 'Cancelled',
    }[this.state];
    this.metaEl.textContent = meta;
    this.metaEl.title = sizeTxt;

    const canToggle = !['done', 'cancelled'].includes(this.state);
    this.toggleBtn.classList.toggle('hidden', !canToggle);
    this.cancelBtn.classList.toggle('hidden', ['done', 'cancelled'].includes(this.state));
    const btn = (icon, label, title, primary) => {
      this.toggleBtn.innerHTML = `${uploadIcon(icon)}<span>${label}</span>`;
      this.toggleBtn.title = title;
      this.toggleBtn.classList.toggle('primary', !!primary);
    };
    if (this.state === 'needs-file') btn('file', 'Resume', 'Select the same file again to continue from the saved point', true);
    else if (this.state === 'error') btn('retry', 'Resume', 'Retry from the saved point', true);
    else if (this.state === 'paused') btn('play', 'Resume', 'Continue uploading', true);
    else if (this.state === 'retrying') btn('play', 'Retry now', 'Retry immediately', true);
    else btn('pause', 'Pause', 'Pause — progress is kept', false);
    updateUploadHeader();
  }

  onToggle() {
    if (this.state === 'needs-file') return this.pickFile();
    if (this.state === 'paused' || this.state === 'error') return this.resume();
    if (this.state === 'retrying') { if (this._wake) this._wake(); return; }
    if (['uploading', 'queued'].includes(this.state)) return this.pause();
  }

  pause() {
    const wasQueued = this.state === 'queued';
    this.state = 'paused';
    if (this.xhr) this.xhr.abort();
    if (this._wake) this._wake();
    if (wasQueued) {
      const i = uploadQueue.indexOf(this);
      if (i >= 0) uploadQueue.splice(i, 1);
    }
    this.setNote('Paused. Everything uploaded so far is saved on the server.');
    this.render();
  }

  resume() {
    this.setNote('');
    this.failures = 0;
    if (this._resolveResume) {
      this.state = 'uploading';
      const r = this._resolveResume;
      this._resolveResume = null;
      r();
    } else {
      this.state = 'queued';
      enqueueUpload(this);
    }
    this.render();
  }

  async cancel() {
    const prev = this.state;
    this.state = 'cancelled';
    if (this.xhr) this.xhr.abort();
    if (this._wake) this._wake();
    if (this._resolveResume) { const r = this._resolveResume; this._resolveResume = null; r(); }
    const i = uploadQueue.indexOf(this);
    if (i >= 0) uploadQueue.splice(i, 1);
    if (this.id) uploadApi('DELETE', `/api/upload/session?id=${this.id}`).catch(() => {});
    this.setNote(prev === 'done' ? '' : 'Cancelled — partial data removed.');
    this.render();
    setTimeout(() => {
      this.row.remove();
      const j = uploadTasks.indexOf(this);
      if (j >= 0) uploadTasks.splice(j, 1);
      updateUploadHeader();
    }, 1600);
  }

  pickFile() {
    const input = document.createElement('input');
    input.type = 'file';
    input.addEventListener('change', () => {
      const f = input.files && input.files[0];
      if (!f) return;
      if (f.size !== this.size) {
        this.setNote(`That file is ${formatBytes(f.size)}, but the interrupted upload is ${formatBytes(this.size)}. Pick the same file.`);
        return;
      }
      this.file = f;
      this.setNote('');
      this.state = 'queued';
      this.render();
      enqueueUpload(this);
    });
    input.click();
  }

  sendChunk(blob, offset) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      this.xhr = xhr;
      xhr.open('PUT', authUrl(`/api/upload/chunk?id=${this.id}&offset=${offset}`), true);
      xhr.timeout = 120000;
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      if (sessionToken) xhr.setRequestHeader('Authorization', `Bearer ${sessionToken}`);
      let lastProgress = Date.now();
      const stall = setInterval(() => {
        if (Date.now() - lastProgress > 45000) xhr.abort(); // stalled connection
      }, 5000);
      xhr.upload.onprogress = (e) => {
        lastProgress = Date.now();
        if (this.state === 'uploading') this.render(e.loaded);
      };
      const finish = (fn) => { clearInterval(stall); this.xhr = null; fn(); };
      xhr.onload = () => finish(() => {
        let data = {};
        try { data = JSON.parse(xhr.responseText || '{}'); } catch {}
        resolve({ status: xhr.status, data });
      });
      xhr.onerror = () => finish(() => reject(new Error('network')));
      xhr.ontimeout = () => finish(() => reject(new Error('timeout')));
      xhr.onabort = () => finish(() => reject(new Error('abort')));
      xhr.send(blob);
    });
  }

  async waitWhilePaused() {
    if (this.state !== 'paused') return;
    await new Promise((r) => { this._resolveResume = r; });
  }

  async ensureSession() {
    const r = await uploadApi('POST', '/api/upload/session', {
      dir: this.targetDir,
      name: this.relativeName,
      size: this.size,
      lastModified: this.file.lastModified || 0,
      resumeId: this.id || undefined,
      conflict: 'rename',
    });
    if (r.status >= 500 || r.status === 0) throw new Error('server');
    if (r.status >= 400) {
      const err = new Error(r.data.error || `HTTP ${r.status}`);
      err.fatal = true;
      throw err;
    }
    this.id = r.data.id;
    this.offset = r.data.offset;
    if (r.data.resumed) this.setNote(`Resumed from ${formatBytes(this.offset)} — nothing re-uploaded.`);
  }

  async run() {
    this.state = 'uploading';
    this.render();
    let sessionReady = false;
    while (true) {
      await this.waitWhilePaused();
      if (this.state === 'cancelled') return;
      try {
        if (!sessionReady) {
          await this.ensureSession();
          sessionReady = true;
          this.render();
        }
        const end = Math.min(this.size, this.offset + uploadChunkSize);
        const startedAt = performance.now();
        const r = await this.sendChunk(this.file.slice(this.offset, end), this.offset);

        if (r.status === 200 || r.status === 201) {
          const sent = r.data.offset - this.offset;
          const secs = Math.max(0.05, (performance.now() - startedAt) / 1000);
          this.speed = this.speed ? this.speed * 0.6 + (sent / secs) * 0.4 : sent / secs;
          this.offset = r.data.offset;
          if (this.failures) this.setNote('Connection restored — continuing.');
          this.failures = 0;
          if (secs < 2.5 && uploadChunkSize < UPLOAD_CHUNK_MAX) uploadChunkSize *= 2;
          else if (secs > 12 && uploadChunkSize > UPLOAD_CHUNK_MIN) uploadChunkSize /= 2;
          if (r.data.done) {
            this.state = 'done';
            this.setNote('');
            this.render();
            return;
          }
          this.state = 'uploading';
          this.render();
          continue;
        }
        if (r.status === 409 && Number.isFinite(r.data.offset)) {
          this.offset = r.data.offset; // server already has more/less than we thought
          continue;
        }
        if (r.status === 404) { sessionReady = false; this.id = null; continue; }
        if (r.status === 413) { uploadChunkSize = Math.max(UPLOAD_CHUNK_MIN, uploadChunkSize / 4); continue; }
        if (r.status >= 400 && r.status < 500) {
          const err = new Error(r.data.error || `HTTP ${r.status}`);
          err.fatal = true;
          throw err;
        }
        throw new Error(`HTTP ${r.status}`); // 5xx / proxy errors -> retry
      } catch (err) {
        if (this.state === 'cancelled') return;
        if (this.state === 'paused') continue;
        if (err.fatal) {
          this.state = 'error';
          this.setNote(`${err.message}. Uploaded data is kept — press retry.`);
          this.render(0, 'Failed');
          await new Promise((r) => { this._resolveResume = r; });
          sessionReady = false;
          continue;
        }
        // Transient problem: keep the data, shrink chunks, back off, try again forever
        this.failures += 1;
        uploadChunkSize = Math.max(UPLOAD_CHUNK_MIN, uploadChunkSize / 2);
        sessionReady = false; // re-ask the server for the exact saved offset
        this.state = 'retrying';
        this.speed = 0;
        const wait = Math.min(30, 2 ** Math.min(this.failures, 5));
        const offline = navigator.onLine === false;
        this.setNote(offline
          ? 'You are offline. Upload will continue automatically when the connection returns.'
          : 'Connection dropped. Saved progress is safe; retrying automatically.');
        for (let s = wait; s > 0 && this.state === 'retrying'; s -= 1) {
          this.render(0, offline ? `Offline · ${Math.floor(this.pct())}% saved` : `Retry in ${s}s · ${Math.floor(this.pct())}% saved`);
          const before = Date.now();
          await uploadSleep(1000, this);
          if (Date.now() - before < 900) break; // woken by 'online' event or Retry now
        }
        if (navigator.onLine === false && this.state === 'retrying') {
          await new Promise((r) => window.addEventListener('online', r, { once: true }));
        }
        if (this.state === 'retrying') this.state = 'uploading';
      }
    }
  }
}

let activeUploadWorkers = 0;
function enqueueUpload(task) {
  if (!uploadQueue.includes(task)) uploadQueue.push(task);
  pumpUploadQueue();
}

function pumpUploadQueue() {
  while (activeUploadWorkers < UPLOAD_PARALLEL_FILES && uploadQueue.length) {
    const task = uploadQueue.shift();
    if (task.state !== 'queued') continue;
    activeUploadWorkers += 1;
    task.run().finally(async () => {
      activeUploadWorkers -= 1;
      updateUploadHeader();
      if (task.state === 'done') await refreshCurrent();
      pumpUploadQueue();
    });
  }
}

function uploadEntries(fileEntries, targetDir = state.mode === 'folder' ? state.currentPath : '') {
  if (!fileEntries.length) return;
  ensureUploadDrawer();
  for (const { file, relativeName } of fileEntries) {
    // If this exact file was interrupted before, attach to that row instead of making a new one
    const waiting = uploadTasks.find((t) => t.state === 'needs-file' && t.relativeName === relativeName
      && t.targetDir === targetDir && t.size === file.size);
    if (waiting) {
      waiting.file = file;
      waiting.state = 'queued';
      waiting.setNote('');
      waiting.render();
      enqueueUpload(waiting);
      continue;
    }
    const task = new UploadTask({ file, relativeName, targetDir });
    uploadTasks.push(task);
    enqueueUpload(task);
  }
  updateUploadHeader();
}

// On load: show uploads that were interrupted (closed tab, crash, lost network)
async function restoreInterruptedUploads() {
  let r;
  try { r = await uploadApi('GET', '/api/upload/sessions'); } catch { return; }
  const sessions = (r.data && r.data.sessions) || [];
  if (!sessions.length) return;
  ensureUploadDrawer();
  for (const s of sessions) {
    if (uploadTasks.some((t) => t.id === s.id)) continue;
    const task = new UploadTask({
      relativeName: s.name, targetDir: s.dir, size: s.size, sessionId: s.id, offset: s.offset,
    });
    task.setNote(`${formatBytes(s.offset)} of ${formatBytes(s.size)} is saved${s.dir ? ` in /${s.dir}` : ''}. Select or drop the same file to continue.`);
    uploadTasks.push(task);
  }
  updateUploadHeader();
}

// Keep an open tab on the newest UI build (reloads only when no upload is running;
// interrupted uploads are resumable after the reload anyway)
(function watchUiBuild() {
  const meta = document.querySelector('meta[name="ui-build"]');
  const current = meta ? meta.content : null;
  setInterval(async () => {
    try {
      const r = await fetch('/api/ui-build', { cache: 'no-store' });
      if (r.status === 401) { handleSessionExpired(); return; }
      if (!r.ok) return;
      const { build } = await r.json();
      if (!current || build === current) return;
      if (uploadTasks.some((t) => ['uploading', 'retrying', 'queued'].includes(t.state))) return;
      showToast('Media Vid updated — reloading…');
      setTimeout(() => location.reload(), 900);
    } catch {}
  }, 15000);
})();

window.addEventListener('beforeunload', (e) => {
  if (uploadTasks.some((t) => ['uploading', 'retrying', 'queued'].includes(t.state))) {
    e.preventDefault();
    e.returnValue = 'Uploads are still running. Progress is saved and can be resumed later.';
  }
});

// Fluent Modal Dialog Helper
function openFluentDialog({ title, desc = '', defaultValue = '', showInput = true, selectStem = false, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const backdrop = document.getElementById('dialogBackdrop');
    const titleEl = document.getElementById('dialogTitle');
    const descEl = document.getElementById('dialogDesc');
    const inputEl = document.getElementById('dialogInput');
    const cancelBtn = document.getElementById('btnDialogCancel');
    const confirmBtn = document.getElementById('btnDialogConfirm');

    titleEl.textContent = title;
    descEl.textContent = desc;
    descEl.classList.toggle('hidden', !desc);
    inputEl.classList.toggle('hidden', !showInput);
    inputEl.value = defaultValue;
    confirmBtn.textContent = confirmLabel;
    confirmBtn.className = danger ? 'cmd-btn primary-solid' : 'cmd-btn primary-solid';
    confirmBtn.style.background = danger ? 'var(--danger)' : '';

    backdrop.classList.remove('hidden');

    if (showInput) {
      setTimeout(() => {
        inputEl.focus();
        if (selectStem && defaultValue.includes('.') && !defaultValue.startsWith('.')) {
          inputEl.setSelectionRange(0, defaultValue.lastIndexOf('.'));
        } else {
          inputEl.select();
        }
      }, 20);
    } else {
      setTimeout(() => confirmBtn.focus(), 20);
    }

    const cleanup = (result) => {
      backdrop.classList.add('hidden');
      confirmBtn.style.background = '';
      confirmBtn.onclick = null;
      cancelBtn.onclick = null;
      inputEl.onkeydown = null;
      resolve(result);
    };

    confirmBtn.onclick = () => cleanup(showInput ? inputEl.value.trim() : true);
    cancelBtn.onclick = () => cleanup(null);
    inputEl.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        cleanup(inputEl.value.trim());
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cleanup(null);
      }
    };
  });
}

// File Operations (New Folder, Rename, Cut/Copy/Paste, Delete, Download, Copy URL)
async function promptNewFolder() {
  const targetDir = state.mode === 'folder' ? state.currentPath : '';
  const name = await openFluentDialog({
    title: 'Create new folder',
    desc: `Inside /${targetDir}`,
    defaultValue: 'New folder',
    showInput: true,
    confirmLabel: 'Create',
  });
  if (!name) return;
  try {
    const res = await apiJson('/api/mkdir', {
      method: 'POST',
      body: JSON.stringify({ dir: targetDir, name }),
    });
    if (state.mode !== 'folder') {
      await navigateFolder(targetDir);
    } else {
      await refreshCurrent();
    }
    state.selectedPaths.clear();
    state.selectedPaths.add(res.item.path);
    renderItems();
    renderInspector();
    showToast(`Created folder "${res.item.name}"`);
  } catch (err) {
    showToast(err.message);
  }
}

async function promptRenameSelected() {
  if (state.selectedPaths.size !== 1) return;
  const relPath = Array.from(state.selectedPaths)[0];
  const item = state.items.find((i) => i.path === relPath);
  if (!item) return;

  const newName = await openFluentDialog({
    title: 'Rename',
    defaultValue: item.name,
    showInput: true,
    selectStem: !item.isDirectory,
    confirmLabel: 'Save',
  });
  if (!newName || newName === item.name) return;

  try {
    const res = await apiJson('/api/rename', {
      method: 'POST',
      body: JSON.stringify({ path: item.path, newName }),
    });
    videoMetaCache.delete(item.path);
    await refreshCurrent();
    state.selectedPaths.clear();
    state.selectedPaths.add(res.item.path);
    renderItems();
    renderInspector();
    showToast(`Renamed to "${res.item.name}"`);
  } catch (err) {
    showToast(err.message);
  }
}

async function promptDeleteSelected() {
  const paths = Array.from(state.selectedPaths);
  if (!paths.length) return;
  const label = paths.length === 1 ? `"${paths[0].split('/').pop()}"` : `${paths.length} items`;

  const ok = await openFluentDialog({
    title: `Delete ${label}?`,
    desc: 'The selected file(s) or folder(s) will be moved to the Recycle Bin. You can restore them from there at any time.',
    showInput: false,
    confirmLabel: 'Move to Recycle Bin',
    danger: true,
  });
  if (!ok) return;

  try {
    await apiJson('/api/delete', {
      method: 'POST',
      body: JSON.stringify({ paths }),
    });
    paths.forEach((p) => videoMetaCache.delete(p));
    state.selectedPaths.clear();
    showToast(`Moved ${label} to the Recycle Bin`);
    await refreshCurrent();
  } catch (err) {
    showToast(err.message);
  }
}

function copyOrCutSelected(isCut) {
  const paths = Array.from(state.selectedPaths);
  if (!paths.length) return;
  state.clipboard = { paths, cut: isCut };
  renderItems();
  renderToolbarAndStatus();
  showToast(`${isCut ? 'Cut' : 'Copied'} ${paths.length} item${paths.length === 1 ? '' : 's'}`);
}

async function pasteClipboard() {
  if (!state.clipboard.paths.length || state.mode !== 'folder') return;
  try {
    const isCopy = !state.clipboard.cut;
    await apiJson('/api/move', {
      method: 'POST',
      body: JSON.stringify({
        paths: state.clipboard.paths,
        destinationDir: state.currentPath,
        copy: isCopy,
      }),
    });
    const count = state.clipboard.paths.length;
    if (state.clipboard.cut) {
      state.clipboard = { paths: [], cut: false };
    }
    showToast(`Pasted ${count} item${count === 1 ? '' : 's'}`);
    await refreshCurrent();
  } catch (err) {
    showToast(err.message);
  }
}

function downloadSelected() {
  const files = state.items.filter((i) => state.selectedPaths.has(i.path) && !i.isDirectory);
  files.forEach((file, i) => {
    setTimeout(() => {
      const a = document.createElement('a');
      a.href = downloadUrl(file.url);
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }, i * 180);
  });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

async function copySelectedStreamUrl() {
  const item = state.items.find((i) => state.selectedPaths.has(i.path) && !i.isDirectory);
  if (!item) return;
  await copyText(`${window.location.origin}${item.url}`);
  showToast('Direct stream URL copied');
}

// Right-Click Context Menu
const ctxMenu = document.getElementById('contextMenu');

function hideContextMenu() {
  ctxMenu.classList.add('hidden');
}

function openContextMenu(x, y, targetItem = null, sortedList = []) {
  ctxMenu.innerHTML = '';
  const addItem = (label, shortcut, fn, danger = false) => {
    const btn = document.createElement('button');
    btn.className = 'ctx-item' + (danger ? ' danger' : '');
    btn.innerHTML = `<span>${escapeHtml(label)}</span>${shortcut ? `<span class="ctx-shortcut">${escapeHtml(shortcut)}</span>` : ''}`;
    btn.addEventListener('click', () => {
      hideContextMenu();
      fn();
    });
    ctxMenu.appendChild(btn);
  };
  const addSep = () => {
    const s = document.createElement('div');
    s.className = 'ctx-sep';
    ctxMenu.appendChild(s);
  };

  if (targetItem) {
    addItem(
      targetItem.isDirectory ? 'Open folder' : targetItem.category === 'video' || targetItem.category === 'audio' ? 'Play media' : 'Open preview',
      'Enter',
      () => openItem(targetItem, sortedList)
    );
    if (!targetItem.isDirectory) {
      addItem('Open raw stream in new tab', '', () => window.open(authUrl(targetItem.url), '_blank', 'noopener'));
      addItem('Copy direct stream URL', '', copySelectedStreamUrl);
      addItem('Download', '', downloadSelected);
      if (targetItem.category === 'video' || targetItem.category === 'audio' || targetItem.ext === '.json') {
        addSep();
        addItem('Run Herk Skill on file…', '', () => {
          const suggested =
            targetItem.ext === '.json'
              ? 'find-mistakes'
              : targetItem.category === 'audio'
              ? 'music-grid'
              : 'cut-silences';
          openSkillRunnerModal(suggested, targetItem);
        });
      }
    }
    addSep();
    addItem('Cut', 'Ctrl+X', () => copyOrCutSelected(true));
    addItem('Copy', 'Ctrl+C', () => copyOrCutSelected(false));
    if (state.selectedPaths.size === 1) {
      addItem('Rename', 'F2', promptRenameSelected);
    }
    addSep();
    addItem('Delete', 'Del', promptDeleteSelected, true);
  } else {
    addItem('Upload files…', '', () => document.getElementById('hiddenFileInput').click());
    addItem('Upload folder…', '', () => document.getElementById('hiddenFolderInput').click());
    addItem('New folder', 'Ctrl+Shift+N', promptNewFolder);
    if (state.clipboard.paths.length > 0 && state.mode === 'folder') {
      addSep();
      addItem(`Paste (${state.clipboard.paths.length})`, 'Ctrl+V', pasteClipboard);
    }
    addSep();
    addItem(state.viewMode === 'grid' ? 'Switch to Details view' : 'Switch to Grid view', '', () => {
      setViewMode(state.viewMode === 'grid' ? 'details' : 'grid');
    });
    addItem('Refresh', 'F5', refreshCurrent);
  }

  ctxMenu.classList.remove('hidden');
  const rect = ctxMenu.getBoundingClientRect();
  const posX = Math.min(x, window.innerWidth - rect.width - 8);
  const posY = Math.min(y, window.innerHeight - rect.height - 8);
  ctxMenu.style.left = `${Math.max(8, posX)}px`;
  ctxMenu.style.top = `${Math.max(8, posY)}px`;
}

// View Mode Helper
function setViewMode(mode) {
  state.viewMode = mode;
  localStorage.setItem('explorer_view', mode);
  renderItems();
  scheduleSavePreferences();
}

// Event Listeners Wiring
document.getElementById('btnSidebarToggle').addEventListener('click', () => {
  if (layout.drawerMode) {
    layout.leftDrawerOpen = !layout.leftDrawerOpen;
    layout.rightDrawerOpen = false;
  } else {
    layout.sidebarCollapsed = !layout.sidebarCollapsed;
  }
  applyLayoutState();
});

// Narrow-screen drawer controls: close buttons, backdrop, and breakpoint changes
function closeDrawers() {
  if (!layout.leftDrawerOpen && !layout.rightDrawerOpen) return;
  layout.leftDrawerOpen = false;
  layout.rightDrawerOpen = false;
  applyLayoutState();
}

document.getElementById('btnCloseSidebar').addEventListener('click', () => {
  layout.leftDrawerOpen = false;
  applyLayoutState();
});
document.getElementById('btnCloseInspector').addEventListener('click', () => {
  layout.rightDrawerOpen = false;
  applyLayoutState();
});
document.getElementById('drawerScrim').addEventListener('click', closeDrawers);

function handleDrawerBreakpointChange(e) {
  const next = e.matches;
  if (next === layout.drawerMode) return;
  layout.drawerMode = next;
  layout.leftDrawerOpen = false;
  layout.rightDrawerOpen = false;
  applyLayoutState();
  renderInspector();
}
if (typeof DRAWER_MQ.addEventListener === 'function') {
  DRAWER_MQ.addEventListener('change', handleDrawerBreakpointChange);
} else if (typeof DRAWER_MQ.addListener === 'function') {
  DRAWER_MQ.addListener(handleDrawerBreakpointChange);
}

document.getElementById('btnBack').addEventListener('click', async () => {
  if (state.historyIndex <= 0) return;
  state.historyIndex -= 1;
  const entry = state.history[state.historyIndex];
  if (entry.mode === 'skills') await navigateSkills(false);
  else if (entry.mode === 'cards') await navigateCards(false);
  else if (entry.mode === 'category') await navigateCategory(entry.category, false);
  else await navigateFolder(entry.path, false);
});

document.getElementById('btnForward').addEventListener('click', async () => {
  if (state.historyIndex >= state.history.length - 1) return;
  state.historyIndex += 1;
  const entry = state.history[state.historyIndex];
  if (entry.mode === 'skills') await navigateSkills(false);
  else if (entry.mode === 'cards') await navigateCards(false);
  else if (entry.mode === 'category') await navigateCategory(entry.category, false);
  else await navigateFolder(entry.path, false);
});

document.getElementById('btnUp').addEventListener('click', () => {
  if (state.parentPath !== null) navigateFolder(state.parentPath);
});

document.getElementById('btnRefresh').addEventListener('click', refreshCurrent);

// Address Bar Click-to-Type Path
const breadcrumbBox = document.getElementById('breadcrumbBox');
const pathInput = document.getElementById('pathInput');
const breadcrumbList = document.getElementById('breadcrumbList');

breadcrumbBox.addEventListener('click', () => {
  breadcrumbList.classList.add('hidden');
  pathInput.classList.remove('hidden');
  pathInput.value = state.currentPath;
  pathInput.focus();
  pathInput.select();
});

pathInput.addEventListener('blur', () => {
  pathInput.classList.add('hidden');
  breadcrumbList.classList.remove('hidden');
});

pathInput.addEventListener('keydown', async (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const target = pathInput.value.trim().replace(/^\/+/, '');
    pathInput.blur();
    try {
      await navigateFolder(target);
    } catch (err) {
      showToast(err.message);
    }
  } else if (e.key === 'Escape') {
    pathInput.blur();
  }
});

// Search Input
let searchTimer = null;
document.getElementById('searchInput').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => runSearch(e.target.value), 180);
});

document.getElementById('btnClearSearch').addEventListener('click', () => {
  document.getElementById('searchInput').value = '';
  runSearch('');
});

document.getElementById('btnExitFilter').addEventListener('click', () => {
  navigateFolder(state.currentPath);
});

// Theme Toggle
document.getElementById('btnTheme').addEventListener('click', () => {
  state.theme = state.theme === 'light' ? 'dark' : 'light';
  localStorage.setItem('explorer_theme', state.theme);
  applyTheme();
  scheduleSavePreferences();
});

// Command Bar Buttons
document.getElementById('btnUploadFiles').addEventListener('click', () => {
  document.getElementById('hiddenFileInput').click();
});
document.getElementById('btnEmptyUpload').addEventListener('click', () => {
  document.getElementById('hiddenFileInput').click();
});
document.getElementById('btnUploadFolder').addEventListener('click', () => {
  document.getElementById('hiddenFolderInput').click();
});
document.getElementById('btnNewFolder').addEventListener('click', promptNewFolder);
document.getElementById('btnEmptyNewFolder').addEventListener('click', promptNewFolder);
document.getElementById('btnCut').addEventListener('click', () => copyOrCutSelected(true));
document.getElementById('btnCopy').addEventListener('click', () => copyOrCutSelected(false));
document.getElementById('btnPaste').addEventListener('click', pasteClipboard);
document.getElementById('btnRename').addEventListener('click', promptRenameSelected);
document.getElementById('btnShareLink').addEventListener('click', copySelectedStreamUrl);
document.getElementById('btnDownload').addEventListener('click', downloadSelected);
document.getElementById('btnDelete').addEventListener('click', promptDeleteSelected);

document.getElementById('hiddenFileInput').addEventListener('change', (e) => {
  const files = Array.from(e.target.files || []).map((f) => ({ file: f, relativeName: f.name }));
  uploadEntries(files);
  e.target.value = '';
});

document.getElementById('hiddenFolderInput').addEventListener('change', (e) => {
  const files = Array.from(e.target.files || []).map((f) => ({
    file: f,
    relativeName: f.webkitRelativePath || f.name,
  }));
  uploadEntries(files);
  e.target.value = '';
});

document.getElementById('btnCloseUploadDrawer').addEventListener('click', () => {
  // Remove finished rows; unfinished uploads keep running (or stay resumable)
  for (const t of [...uploadTasks]) {
    if (t.state === 'done' || t.state === 'cancelled') {
      t.row.remove();
      uploadTasks.splice(uploadTasks.indexOf(t), 1);
    }
  }
  const unfinished = uploadTasks.length;
  if (!unfinished) document.getElementById('uploadDrawer').classList.add('hidden');
  else showToast(`${unfinished} unfinished upload${unfinished === 1 ? '' : 's'} kept — pause or cancel them individually`);
  updateUploadHeader();
});

// Sort & View Controls
document.getElementById('sortField').addEventListener('change', (e) => {
  state.sortField = e.target.value;
  localStorage.setItem('explorer_sort_field', state.sortField);
  renderItems();
  scheduleSavePreferences();
});

document.getElementById('btnSortDir').addEventListener('click', () => {
  state.sortAsc = !state.sortAsc;
  localStorage.setItem('explorer_sort_asc', String(state.sortAsc));
  renderItems();
  scheduleSavePreferences();
});

document.querySelectorAll('.details-header .sortable').forEach((col) => {
  col.addEventListener('click', () => {
    const field = col.dataset.col;
    if (state.sortField === field) state.sortAsc = !state.sortAsc;
    else {
      state.sortField = field;
      state.sortAsc = true;
    }
    localStorage.setItem('explorer_sort_field', state.sortField);
    localStorage.setItem('explorer_sort_asc', String(state.sortAsc));
    renderItems();
    scheduleSavePreferences();
  });
});

document.getElementById('selectAllCheckbox').addEventListener('change', (e) => {
  if (e.target.checked) {
    state.items.forEach((i) => state.selectedPaths.add(i.path));
  } else {
    state.selectedPaths.clear();
  }
  renderItems();
  renderToolbarAndStatus();
  renderInspector();
});

document.getElementById('btnViewGrid').addEventListener('click', () => setViewMode('grid'));
document.getElementById('btnViewDetails').addEventListener('click', () => setViewMode('details'));
document.getElementById('statusGridBtn').addEventListener('click', () => setViewMode('grid'));
document.getElementById('statusDetailsBtn').addEventListener('click', () => setViewMode('details'));

document.getElementById('btnToggleInspector').addEventListener('click', () => {
  if (layout.drawerMode) {
    layout.rightDrawerOpen = !layout.rightDrawerOpen;
    layout.leftDrawerOpen = false;
  } else {
    state.inspectorOpen = !state.inspectorOpen;
    localStorage.setItem('explorer_inspector', String(state.inspectorOpen));
    scheduleSavePreferences();
  }
  applyLayoutState();
  renderInspector();
});

// Sidebar Quick Access & Herk Edit Kit Buttons
document.querySelectorAll('.sidebar .nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    closeLeftDrawerOnNavigate();
    if (btn.dataset.nav === 'folder') {
      navigateFolder(btn.dataset.path || '');
    } else if (btn.dataset.nav === 'category') {
      navigateCategory(btn.dataset.category);
    } else if (btn.dataset.nav === 'skills') {
      navigateSkills(true);
    } else if (btn.dataset.nav === 'cards') {
      navigateCards(true);
    }
  });
  if (btn.dataset.nav === 'folder') {
    attachFolderDropTarget(btn, btn.dataset.path || '');
  }
});

// Herk Edit Kit Interactive Skill Runner Modal
let lastRunnerOutputFolder = null;

function openSkillRunnerModal(defaultAction = 'cut-silences', targetItem = null) {
  const backdrop = document.getElementById('skillRunnerBackdrop');
  const selectEl = document.getElementById('runnerActionSelect');
  const outWrap = document.getElementById('runnerOutputWrap');
  outWrap.classList.add('hidden');
  lastRunnerOutputFolder = null;

  // Auto-pick selected file in Explorer if targetItem wasn't explicitly passed
  if (!targetItem && state.selectedPaths.size === 1) {
    const selRel = Array.from(state.selectedPaths)[0];
    targetItem = state.items.find((i) => i.path === selRel) || null;
  }

  selectEl.value = defaultAction;
  renderRunnerFields(defaultAction, targetItem);
  backdrop.classList.remove('hidden');

  selectEl.onchange = () => renderRunnerFields(selectEl.value, targetItem);
}

function renderRunnerFields(action, targetItem) {
  const container = document.getElementById('runnerDynamicFields');
  const selVideo = targetItem?.category === 'video' ? targetItem.path : '';
  const selAudio = (targetItem?.category === 'audio' || targetItem?.category === 'video') ? targetItem.path : '';
  const selJson = targetItem?.ext === '.json' ? targetItem.path : '';

  if (action === 'cut-silences') {
    container.innerHTML = `
      <div>
        <label class="runner-label">Video File in Vault (optional — renders cut MP4 if set)</label>
        <input type="text" class="dialog-input" id="rfVideoPath" value="${escapeHtml(selVideo || 'Herk Edit Kit/Sample Fixtures/source.mp4')}" />
      </div>
      <div>
        <label class="runner-label">Transcript JSON (leave blank to auto-detect speech via FFmpeg)</label>
        <input type="text" class="dialog-input" id="rfTranscriptPath" value="${escapeHtml(selJson || (selVideo ? '' : 'Herk Edit Kit/Sample Fixtures/source.json'))}" placeholder="Auto-detect via local FFmpeg silencedetect" />
      </div>
      <div class="runner-row-2">
        <div>
          <label class="runner-label">Silence Gap Threshold (s)</label>
          <input type="number" step="0.05" class="dialog-input" id="rfGap" value="0.55" />
        </div>
        <div>
          <label class="runner-label">Breath Padding Head / Tail (s)</label>
          <input type="text" class="dialog-input" id="rfPads" value="0.22 / 0.34" readonly />
        </div>
      </div>
    `;
  } else if (action === 'find-mistakes') {
    container.innerHTML = `
      <div>
        <label class="runner-label">Word-Level Transcript JSON in Vault</label>
        <input type="text" class="dialog-input" id="rfTranscriptPath" value="${escapeHtml(selJson || 'Herk Edit Kit/Sample Fixtures/source.json')}" />
      </div>
      <div class="runner-hint">Scans mechanically for stutters, repeated starts, and false-start retakes, outputting a review proposal before cutting.</div>
    `;
  } else if (action === 'apply-mistakes') {
    container.innerHTML = `
      <div>
        <label class="runner-label">Transcript JSON in Vault</label>
        <input type="text" class="dialog-input" id="rfTranscriptPath" value="Herk Edit Kit/Sample Fixtures/source.json" />
      </div>
      <div>
        <label class="runner-label">Approved Cuts JSON in Vault</label>
        <input type="text" class="dialog-input" id="rfCutsPath" value="${escapeHtml(selJson || 'Herk Edit Kit/Sample Fixtures/approved-cuts.json')}" />
      </div>
      <div>
        <label class="runner-label">Source Video MP4 in Vault (optional — renders .mistakes-cut.mp4)</label>
        <input type="text" class="dialog-input" id="rfVideoPath" value="${escapeHtml(selVideo || 'Herk Edit Kit/Sample Fixtures/source.mp4')}" />
      </div>
    `;
  } else if (action === 'analyze-reference') {
    container.innerHTML = `
      <div>
        <label class="runner-label">Reference Video MP4 in Vault</label>
        <input type="text" class="dialog-input" id="rfVideoPath" value="${escapeHtml(selVideo || 'Herk Edit Kit/Showcase Reels/youtube-showreel.mp4')}" />
      </div>
      <div class="runner-row-2">
        <div>
          <label class="runner-label">Sample FPS</label>
          <input type="number" class="dialog-input" id="rfFps" value="4" min="1" max="12" />
        </div>
        <div>
          <label class="runner-label">Reference BPM</label>
          <input type="number" class="dialog-input" id="rfBpm" value="129" />
        </div>
      </div>
      <div class="runner-hint">Extracts 4×4 PNG contact sheets, scene cuts, per-frame luminance, and audio onset beats.</div>
    `;
  } else if (action === 'music-grid') {
    container.innerHTML = `
      <div>
        <label class="runner-label">Audio or Video File in Vault</label>
        <input type="text" class="dialog-input" id="rfAudioPath" value="${escapeHtml(selAudio || 'Audio Tracks/Warm-Intro-Chord.wav')}" />
      </div>
      <div>
        <label class="runner-label">Expected BPM Hint</label>
        <input type="number" class="dialog-input" id="rfBpm" value="128" />
      </div>
    `;
  } else if (action === 'beatgrid') {
    container.innerHTML = `
      <div class="runner-row-2">
        <div>
          <label class="runner-label">BPM</label>
          <input type="number" class="dialog-input" id="rfBpm" value="129" />
        </div>
        <div>
          <label class="runner-label">Duration (seconds)</label>
          <input type="number" class="dialog-input" id="rfLength" value="15" />
        </div>
      </div>
      <div>
        <label class="runner-label">Chapters Spec (Label:beats)</label>
        <input type="text" class="dialog-input" id="rfChapters" value="01 Hook:4, 02 Reveal:8, 03 System:4, 04 Proof:4, Flurry:4, 06 CTA:rest" />
      </div>
    `;
  } else if (action === 'extract-audio-data') {
    container.innerHTML = `
      <div>
        <label class="runner-label">Audio or Video File in Vault</label>
        <input type="text" class="dialog-input" id="rfMediaPath" value="${escapeHtml(selAudio || 'Audio Tracks/Warm-Intro-Chord.wav')}" />
      </div>
      <div class="runner-row-2">
        <div>
          <label class="runner-label">Composition FPS</label>
          <input type="number" class="dialog-input" id="rfFps" value="30" />
        </div>
        <div>
          <label class="runner-label">FFT Frequency Bands</label>
          <input type="number" class="dialog-input" id="rfBands" value="16" />
        </div>
      </div>
    `;
  } else if (action === 'new-video') {
    container.innerHTML = `
      <div>
        <label class="runner-label">New Project Slug (created inside Vault/Video Projects/)</label>
        <input type="text" class="dialog-input" id="rfSlug" value="my-ai-reel" />
      </div>
    `;
  } else {
    container.innerHTML = `
      <div class="runner-hint">Runs the full 11-test Herk Edit Kit verification suite, checks FFmpeg/FFprobe availability, and verifies Claude/Codex skills parity.</div>
    `;
  }
}

document.getElementById('btnOpenSkillRunner').addEventListener('click', () => {
  openSkillRunnerModal('cut-silences');
});
document.getElementById('btnCloseSkillRunner').addEventListener('click', () => {
  document.getElementById('skillRunnerBackdrop').classList.add('hidden');
});
document.getElementById('btnCancelSkillRunner').addEventListener('click', () => {
  document.getElementById('skillRunnerBackdrop').classList.add('hidden');
});
document.getElementById('btnOpenRunnerOutputFolder').addEventListener('click', async () => {
  if (!lastRunnerOutputFolder) return;
  document.getElementById('skillRunnerBackdrop').classList.add('hidden');
  await navigateFolder(lastRunnerOutputFolder, true);
});

document.getElementById('btnExecSkillRunner').addEventListener('click', async () => {
  const btn = document.getElementById('btnExecSkillRunner');
  const action = document.getElementById('runnerActionSelect').value;
  const outWrap = document.getElementById('runnerOutputWrap');
  const statusEl = document.getElementById('runnerStatusLabel');
  const consoleEl = document.getElementById('runnerConsole');
  const openBtn = document.getElementById('btnOpenRunnerOutputFolder');

  const payload = { action };
  const val = (id) => document.getElementById(id)?.value?.trim() || '';
  if (action === 'cut-silences') {
    payload.videoPath = val('rfVideoPath');
    payload.transcriptPath = val('rfTranscriptPath');
    payload.gap = Number(val('rfGap') || 0.55);
  } else if (action === 'find-mistakes') {
    payload.transcriptPath = val('rfTranscriptPath');
  } else if (action === 'apply-mistakes') {
    payload.transcriptPath = val('rfTranscriptPath');
    payload.cutsPath = val('rfCutsPath');
    payload.videoPath = val('rfVideoPath');
  } else if (action === 'analyze-reference') {
    payload.videoPath = val('rfVideoPath');
    payload.fps = Number(val('rfFps') || 4);
    payload.bpm = Number(val('rfBpm') || 129);
  } else if (action === 'music-grid') {
    payload.audioPath = val('rfAudioPath');
    payload.bpm = Number(val('rfBpm') || 128);
  } else if (action === 'beatgrid') {
    payload.bpm = Number(val('rfBpm') || 129);
    payload.length = Number(val('rfLength') || 15);
    payload.chapters = val('rfChapters');
  } else if (action === 'extract-audio-data') {
    payload.mediaPath = val('rfMediaPath');
    payload.fps = Number(val('rfFps') || 30);
    payload.bands = Number(val('rfBands') || 16);
  } else if (action === 'new-video') {
    payload.slug = val('rfSlug');
  }

  btn.disabled = true;
  btn.textContent = 'Running…';
  outWrap.classList.remove('hidden');
  openBtn.classList.add('hidden');
  statusEl.textContent = `Executing ${action}…`;
  consoleEl.textContent = 'Starting skill process…';

  try {
    const res = await apiJson('/api/skills/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    statusEl.textContent = res.ok
      ? `Completed (${res.createdFiles?.length || 0} output file${res.createdFiles?.length === 1 ? '' : 's'})`
      : 'Finished with warnings';
    consoleEl.textContent = res.log || '(No console output)';
    if (res.outputFolder) {
      lastRunnerOutputFolder = res.outputFolder;
      openBtn.classList.remove('hidden');
    }
    await Promise.all([loadTree(), loadStats()]);
    if (state.mode === 'folder') {
      await navigateFolder(state.currentPath, false);
    }
  } catch (err) {
    statusEl.textContent = 'Execution failed';
    consoleEl.textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Run Skill';
  }
});

// Canvas Blank Area Click & Right-Click
const fileCanvas = document.getElementById('fileCanvas');
fileCanvas.addEventListener('click', (e) => {
  if (e.target === fileCanvas || e.target.id === 'itemsContainer' || e.target.id === 'emptyState') {
    if (state.selectedPaths.size > 0) {
      state.selectedPaths.clear();
      renderItems();
      renderToolbarAndStatus();
      renderInspector();
    }
  }
});

fileCanvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  openContextMenu(e.clientX, e.clientY, null);
});

window.addEventListener('click', hideContextMenu);
window.addEventListener('blur', hideContextMenu);

// Global OS File Drag-and-Drop Overlay
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  dragDepth += 1;
  const folderName = state.mode === 'folder' && state.currentPath
    ? state.currentPath.split('/').pop()
    : 'Vault';
  document.getElementById('dropTargetTitle').textContent = `Drop to upload into "${folderName}"`;
  document.getElementById('dropOverlay').classList.remove('hidden');
});

window.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types?.includes('Files')) {
    e.preventDefault();
  }
});

window.addEventListener('dragleave', (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    document.getElementById('dropOverlay').classList.add('hidden');
  }
});

window.addEventListener('drop', async (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
  dragDepth = 0;
  document.getElementById('dropOverlay').classList.add('hidden');
  const entries = await extractDroppedFiles(e.dataTransfer);
  uploadEntries(entries);
});

// Keyboard Shortcuts (Windows Explorer Style)
window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

  // Lightbox navigation
  if (state.lightboxIndex !== -1) {
    if (e.key === 'Escape') closeLightbox();
    else if (e.key === 'ArrowLeft') document.getElementById('btnLightboxPrev').click();
    else if (e.key === 'ArrowRight') document.getElementById('btnLightboxNext').click();
    return;
  }

  if (inInput) return;

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    document.getElementById('searchInput').focus();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    state.items.forEach((i) => state.selectedPaths.add(i.path));
    renderItems();
    renderToolbarAndStatus();
    renderInspector();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    promptNewFolder();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
    e.preventDefault();
    copyOrCutSelected(false);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x') {
    e.preventDefault();
    copyOrCutSelected(true);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
    e.preventDefault();
    pasteClipboard();
    return;
  }
  if (e.key === 'F2') {
    e.preventDefault();
    promptRenameSelected();
    return;
  }
  if (e.key === 'Delete') {
    e.preventDefault();
    promptDeleteSelected();
    return;
  }
  if (e.key === 'Enter' && state.selectedPaths.size === 1) {
    const rel = Array.from(state.selectedPaths)[0];
    const item = state.items.find((i) => i.path === rel);
    if (item) openItem(item, getSortedItems());
    return;
  }
  if (e.altKey && e.key === 'ArrowUp') {
    e.preventDefault();
    document.getElementById('btnUp').click();
    return;
  }
  if (e.altKey && e.key === 'ArrowLeft') {
    e.preventDefault();
    document.getElementById('btnBack').click();
    return;
  }
  if (e.altKey && e.key === 'ArrowRight') {
    e.preventDefault();
    document.getElementById('btnForward').click();
    return;
  }
  if (e.key === 'Escape') {
    if (accountMenu.isOpen()) {
      accountMenu.close();
      return;
    }
    if (cmdMenu.isOpen()) {
      cmdMenu.close();
      return;
    }
    if (layout.drawerMode && (layout.leftDrawerOpen || layout.rightDrawerOpen)) {
      closeDrawers();
      return;
    }
    state.selectedPaths.clear();
    renderItems();
    renderToolbarAndStatus();
    renderInspector();
  }
});

// ============================================================
// Command Bar Overflow Menu — keeps every action reachable at narrow widths
// ============================================================
let cmdLayoutRaf = 0;
function scheduleCmdLayout() {
  if (cmdLayoutRaf) return;
  cmdLayoutRaf = requestAnimationFrame(() => {
    cmdLayoutRaf = 0;
    layoutCommandBar();
  });
}

const cmdMenu = (() => {
  const bar = document.getElementById('commandBar');
  const left = document.getElementById('cmdLeft');
  const right = document.getElementById('cmdRight');
  const wrap = document.getElementById('cmdOverflow');
  const moreBtn = document.getElementById('btnCmdMore');
  const menu = document.getElementById('cmdOverflowMenu');
  const actionsBox = document.getElementById('cmdOverflowActions');
  const viewBox = document.getElementById('cmdOverflowView');
  const leftDivider = document.getElementById('cmdLeftDivider');
  const rightDivider = document.getElementById('cmdRightDivider');
  const sortWrap = document.getElementById('sortControlWrap');
  const viewWrap = document.getElementById('viewSegmentedWrap');
  const toggleBtn = document.getElementById('btnToggleInspector');

  // Snapshot the original toolbar order so items can be restored after a resize
  const leftItems = Array.from(left.children);
  const rightItems = Array.from(right.children);

  // Least-used actions move into the overflow menu first
  const moveOrder = [
    viewWrap,
    sortWrap,
    toggleBtn,
    document.getElementById('btnShareLink'),
    document.getElementById('btnUploadFolder'),
    document.getElementById('btnDownload'),
    document.getElementById('btnRename'),
    document.getElementById('btnPaste'),
    document.getElementById('btnCopy'),
    document.getElementById('btnCut'),
    document.getElementById('btnDelete'),
    document.getElementById('btnNewFolder'),
    document.getElementById('btnOpenSkillRunner'),
    document.getElementById('btnUploadFiles'),
  ].filter(Boolean);

  // Surface each button's keyboard shortcut (from its tooltip) inside the menu
  [...leftItems, ...rightItems].forEach((el) => {
    if (!el.classList?.contains('cmd-btn')) return;
    const match = (el.getAttribute('title') || '').match(/\(([^()]+)\)\s*$/);
    if (!match || el.querySelector('.cmd-menu-hint')) return;
    const hint = document.createElement('span');
    hint.className = 'cmd-menu-hint';
    hint.textContent = match[1];
    el.appendChild(hint);
  });

  let isOpen = false;

  function open() {
    if (isOpen) return;
    accountMenu.close();
    isOpen = true;
    menu.classList.remove('hidden');
    moreBtn.setAttribute('aria-expanded', 'true');
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    menu.classList.add('hidden');
    moreBtn.setAttribute('aria-expanded', 'false');
  }

  moreBtn.addEventListener('click', () => (isOpen ? close() : open()));

  // Close after an action is chosen; interacting with the sort select keeps it open
  menu.addEventListener('click', (e) => {
    if (e.target.closest('.cmd-btn, .seg-btn')) close();
  });

  document.addEventListener('click', (e) => {
    if (isOpen && !e.target.closest('#cmdOverflow')) close();
  });

  function fits() {
    return bar.scrollWidth <= bar.clientWidth + 1;
  }

  function refreshDividers() {
    const rightHasControls = right.contains(sortWrap) || right.contains(viewWrap);
    const rightHasToggle = right.contains(toggleBtn);
    rightDivider.classList.toggle('cmd-divider-hidden', !(rightHasControls && rightHasToggle));

    let hasAfter = false;
    for (let el = leftDivider.nextElementSibling; el; el = el.nextElementSibling) {
      if (!el.classList.contains('cmd-divider-hidden')) { hasAfter = true; break; }
    }
    leftDivider.classList.toggle('cmd-divider-hidden', !hasAfter);
  }

  function restore() {
    leftItems.forEach((el) => left.appendChild(el));
    rightItems.forEach((el) => right.appendChild(el));
    leftDivider.classList.remove('cmd-divider-hidden');
    rightDivider.classList.remove('cmd-divider-hidden');
  }

  function layoutBar() {
    close();

    // 1. Reset: every control back in its toolbar slot
    wrap.classList.add('hidden');
    restore();

    // 2. Everything fits — no menu needed
    if (fits()) {
      refreshDividers();
      return;
    }

    // 3. Not enough room: reveal the More button and move controls out one by one
    wrap.classList.remove('hidden');
    for (const el of moveOrder) {
      if (fits()) break;
      // While sidebars act as drawers the Preview button stays pinned in the bar
      if (el === toggleBtn && layout.drawerMode) continue;
      (el === viewWrap || el === sortWrap || el === toggleBtn ? viewBox : actionsBox).appendChild(el);
    }

    // 4. Keep the toolbar's natural order inside the menu (Upload first … Delete last)
    leftItems.forEach((el) => { if (el.parentElement === actionsBox) actionsBox.appendChild(el); });
    rightItems.forEach((el) => { if (el.parentElement === viewBox) viewBox.appendChild(el); });
    refreshDividers();
  }

  return { layoutBar, close, isOpen: () => isOpen, bar };
})();

function layoutCommandBar() {
  cmdMenu.layoutBar();
}

window.addEventListener('resize', scheduleCmdLayout);
if (window.ResizeObserver) {
  new ResizeObserver(scheduleCmdLayout).observe(cmdMenu.bar);
}
if (document.fonts?.ready) document.fonts.ready.then(scheduleCmdLayout).catch(() => {});
window.addEventListener('load', scheduleCmdLayout);

// Boot Application
(async function init() {
  restoreInterruptedUploads();
  applyTheme();
  applyLayoutState();
  // Verify the signed-in account and load cloud preferences before loading the vault
  if (!(await initAuth())) return; // redirected to /login.html
  try {
    await Promise.all([navigateFolder('', false), loadTree(), loadStats()]);
  } catch (err) {
    showToast(`Failed to connect: ${err.message}`);
  }
})();


// Shared with backup.js (Backup & Restore to the user's computer)
Object.assign(window, { uploadEntries, formatBytes, escapeHtml, showToast, refreshCurrent, handleSessionExpired, authUrl, downloadUrl });
