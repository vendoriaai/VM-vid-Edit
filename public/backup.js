/* Vault Backup & Restore
 * ------------------------------------------------------------------
 * The cloud sandbox this server runs in can be reset, and large files do not survive a reset.
 * This module mirrors EVERY vault file to a folder on the user's own computer (File System
 * Access API, Chrome / Edge / Opera / Brave), automatically, while this page is open, and
 * restores missing files from that folder after a reset (re-upload via the resumable uploader).
 * Browsers without the API get a "download everything not yet saved" fallback.
 */
(() => {
  const SUPPORTED = typeof window.showDirectoryPicker === 'function';
  const DB_NAME = 'vault-backup', STORE = 'kv';
  const SYNC_EVERY_MS = 30 * 1000;
  const bk = {
    dir: null, perm: 'none', status: null, running: false, current: null, done: 0, doneBytes: 0,
    queueBytes: 0, queueCount: 0, localOk: new Set(), errors: 0, lastSyncMs: 0, abort: null, restoring: false,
    restoreQueued: new Set(), localManifest: null, trash: null,
  };
  const LOCAL_MANIFEST = '_vault-backup-manifest.json';

  // ---------------- tiny IndexedDB key/value (stores the folder handle) ----------------
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function kvGet(k) { const db = await idb(); return new Promise((res) => { const q = db.transaction(STORE).objectStore(STORE).get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); }
  async function kvSet(k, v) { const db = await idb(); return new Promise((res) => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(v, k); t.oncomplete = () => res(); t.onerror = () => res(); }); }

  const fmt = (b) => (window.formatBytes ? window.formatBytes(b) : `${(b / 1048576).toFixed(1)} MB`);
  const esc = (s) => (window.escapeHtml ? window.escapeHtml(s) : String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`));
  const toast = (m) => (window.showToast ? window.showToast(m) : console.log(m));
  const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');

  // ---------------- local folder helpers ----------------
  async function getDirFor(relPath, create) {
    const parts = relPath.split('/'); parts.pop();
    let d = bk.dir;
    for (const seg of parts) d = await d.getDirectoryHandle(seg, { create });
    return d;
  }
  async function localFile(relPath) {
    try { const d = await getDirFor(relPath, false); const h = await d.getFileHandle(relPath.split('/').pop()); return await h.getFile(); } catch { return null; }
  }

  async function checkPerm(request) {
    if (!bk.dir) { bk.perm = 'none'; return false; }
    const opts = { mode: 'readwrite' };
    let p = await bk.dir.queryPermission(opts);
    if (p !== 'granted' && request) p = await bk.dir.requestPermission(opts);
    bk.perm = p;
    return p === 'granted';
  }

  // ---------------- download one file into the backup folder (resumable) ----------------
  async function backupOne(f) {
    const name = f.path.split('/').pop();
    const d = await getDirFor(f.path, true);
    const partName = `${name}.vaultpart`;
    const part = await d.getFileHandle(partName, { create: true });
    let have = (await part.getFile()).size;
    if (have > f.size) have = 0;
    const ctrl = new AbortController(); bk.abort = ctrl;
    const headers = have > 0 ? { Range: `bytes=${have}-` } : {};
    const resp = await fetch(`/files/${encPath(f.path)}`, { headers, signal: ctrl.signal, cache: 'no-store' });
    if (resp.status === 401) { window.handleSessionExpired?.(); throw new Error('Authentication required'); }
    if (!resp.ok && resp.status !== 206) throw new Error(`HTTP ${resp.status}`);
    const w = await part.createWritable({ keepExistingData: resp.status === 206 });
    if (resp.status === 206) await w.seek(have); else { await w.truncate(0); have = 0; }
    let got = have;
    const counter = new TransformStream({
      transform(chunk, c) { got += chunk.byteLength; bk.current.got = got; c.enqueue(chunk); renderSoon(); },
    });
    try {
      await resp.body.pipeThrough(counter).pipeTo(w); // closes (commits) the writable
    } catch (e) { try { await w.close(); } catch {} throw e; }
    const fin = await part.getFile();
    if (fin.size !== f.size) throw new Error('size mismatch, will retry');
    if (typeof part.move === 'function') {
      try { await d.removeEntry(name); } catch {}
      await part.move(name);
    } else { // older browsers: copy then delete the part file
      const h = await d.getFileHandle(name, { create: true }); const w2 = await h.createWritable();
      await fin.stream().pipeTo(w2); await d.removeEntry(partName);
    }
  }

  async function fetchStatus() {
    const r = await fetch('/api/vault/status', { cache: 'no-store' });
    if (r.status === 401) { window.handleSessionExpired?.(); throw new Error('Authentication required'); }
    bk.status = await r.json();
    return bk.status;
  }

  // ---------------- the sync loop ----------------
  async function sync({ userGesture = false } = {}) {
    if (bk.running) return;
    bk.running = true;
    try {
      await fetchStatus();
      if (!SUPPORTED || !bk.dir || !(await checkPerm(userGesture))) { render(); return; }
      const present = bk.status.files.filter((f) => !f.missing);
      const todo = [];
      bk.localOk = new Set();
      for (const f of present) {
        const lf = await localFile(f.path);
        if (lf && lf.size === f.size) bk.localOk.add(f.path);
        else todo.push(f);
      }
      // missing on server but present locally -> restorable
      bk.restorable = [];
      for (const f of bk.status.files.filter((x) => x.missing)) {
        if (bk.restoreQueued.has(f.path)) continue;
        const lf = await localFile(f.path);
        if (lf && lf.size === f.size) bk.restorable.push({ f, file: lf });
      }
      // If the reset also wiped the server's own records, our local manifest still knows which files
      // should exist. Restore those unless they were removed on purpose (tombstones / tool deletions).
      bk.localManifest = await readLocalManifest();
      const known = new Set(bk.status.files.map((f) => f.path));
      const gone = removedOnPurpose();
      for (const f of Object.values(bk.localManifest?.files || {})) {
        if (known.has(f.path) || gone.has(f.path) || bk.restoreQueued.has(f.path)) continue;
        const lf = await localFile(f.path);
        if (lf && lf.size === f.size) bk.restorable.push({ f, file: lf, unknownToServer: true });
      }
      // Fully automatic: put lost files back without waiting for a click.
      if (bk.restorable.length) restoreMissing({ auto: true });
      bk.lastError = null;
      bk.queueCount = todo.length; bk.queueBytes = todo.reduce((a, f) => a + f.size, 0); bk.done = 0;
      render();
      todo.sort((a, b) => a.size - b.size); // small files first: most files safe fastest
      for (const f of todo) {
        bk.current = { path: f.path, size: f.size, got: 0 };
        render();
        try { await backupOne(f); bk.localOk.add(f.path); bk.done += 1; bk.queueBytes -= f.size; }
        catch (e) { if (e.name === 'AbortError') break; bk.errors += 1; bk.lastError = { path: f.path, msg: e.name === 'QuotaExceededError' ? 'not enough disk space in the backup folder' : (e.message || String(e)) }; console.warn('backup failed', f.path, e); }
        bk.current = null;
      }
      bk.queueCount = Math.max(0, bk.queueCount - bk.done);
      await reportBackedUp();
      await writeLocalManifest();
      bk.lastSyncMs = Date.now();
    } catch (e) {
      console.warn('vault sync', e);
    } finally {
      bk.running = false; bk.current = null; render();
    }
  }

  // Tell the server which files are safely on the user's computer, so it can show what is still at risk.
  async function reportBackedUp() {
    try {
      const sizes = new Map(bk.status.files.map((f) => [f.path, f.size]));
      const items = [...bk.localOk].map((p) => ({ path: p, size: sizes.get(p) })).filter((x) => x.size != null);
      for (let i = 0; i < items.length; i += 5000) {
        await fetch('/api/vault/backed-up', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: items.slice(i, i + 5000) }) });
      }
    } catch (e) { console.warn('report backed-up', e); }
  }

  function removedOnPurpose() {
    const out = new Set([...Object.keys(bk.status?.tombstones || {}), ...(bk.status?.deletedPaths || [])]);
    for (const p of Object.keys(bk.localManifest?.tombstones || {})) {
      // a local tombstone only counts while the server has not seen that path come back
      if (!bk.status?.files?.some((f) => f.path === p && !f.missing)) out.add(p);
    }
    return out;
  }

  async function readLocalManifest() {
    try {
      const h = await bk.dir.getFileHandle(LOCAL_MANIFEST);
      const m = JSON.parse(await (await h.getFile()).text());
      if (Array.isArray(m.files)) m.files = Object.fromEntries(m.files.filter((f) => !f.missing).map((f) => [f.path, f])); // v1 format
      return m;
    } catch { return null; }
  }

  // The local manifest is the list of files that SHOULD exist. It only shrinks for deliberate removals,
  // never because a reset made files vanish from the server.
  async function writeLocalManifest() {
    try {
      const prev = bk.localManifest || (await readLocalManifest()) || {};
      const files = { ...(prev.files || {}) };
      const gone = removedOnPurpose();
      for (const p of Object.keys(files)) if (gone.has(p)) delete files[p];
      for (const f of bk.status.files) if (!f.missing && bk.localOk.has(f.path)) files[f.path] = { path: f.path, size: f.size, mtimeMs: f.mtimeMs };
      const tombstones = { ...(prev.tombstones || {}), ...(bk.status.tombstones || {}) };
      for (const p of bk.status.deletedPaths || []) tombstones[p] ||= { ms: Date.now(), why: 'tool-delete' };
      for (const f of bk.status.files) if (!f.missing) delete tombstones[f.path];
      const out = { version: 2, savedAt: new Date().toISOString(), server: location.origin, files, tombstones };
      const h = await bk.dir.getFileHandle(LOCAL_MANIFEST, { create: true });
      const w = await h.createWritable();
      await w.write(JSON.stringify(out));
      await w.close();
      bk.localManifest = out;
    } catch (e) { console.warn('local manifest', e); }
  }

  // ---------------- restore missing files after a reset ----------------
  function restoreMissing({ auto = false } = {}) {
    const todo = (bk.restorable || []).filter((r) => !bk.restoreQueued.has(r.f.path));
    if (!todo.length) return;
    const groups = new Map();
    for (const { f, file } of todo) {
      bk.restoreQueued.add(f.path);
      const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
      if (!groups.has(dir)) groups.set(dir, []);
      groups.get(dir).push({ file, relativeName: f.path.split('/').pop() });
    }
    for (const [dir, entries] of groups) window.uploadEntries(entries, dir);
    toast(`${auto ? 'Cloud server was reset. ' : ''}Restoring ${todo.length} file(s) from your computer…`);
    bk.restorable = [];
    render();
  }

  async function chooseFolder() {
    try {
      const h = await window.showDirectoryPicker({ id: 'vault-backup', mode: 'readwrite', startIn: 'documents' });
      bk.dir = h; await kvSet('dir', h); bk.errors = 0;
      toast(`Backup folder set: ${h.name}. Copying every vault file to your computer…`);
      sync({ userGesture: true });
    } catch (e) { if (e.name !== 'AbortError') toast(`Could not use that folder: ${e.message}`); }
  }

  // ---------------- fallback: plain downloads for browsers without the API ----------------
  function fallbackDownloadAll() {
    const saved = JSON.parse(localStorage.getItem('vaultDownloaded') || '{}');
    const todo = (bk.status?.files || []).filter((f) => !f.missing && saved[f.path] !== `${f.size}:${f.mtimeMs}`);
    if (!todo.length) { toast('Everything has already been downloaded.'); return; }
    let i = 0;
    const next = () => {
      if (i >= todo.length) { localStorage.setItem('vaultDownloaded', JSON.stringify(saved)); render(); return; }
      const f = todo[i++];
      const a = document.createElement('a'); a.href = window.downloadUrl ? window.downloadUrl(`/files/${encPath(f.path)}`) : `/files/${encPath(f.path)}?download=1`; a.download = f.path.split('/').pop();
      document.body.appendChild(a); a.click(); a.remove();
      saved[f.path] = `${f.size}:${f.mtimeMs}`;
      setTimeout(next, 900);
    };
    toast(`Downloading ${todo.length} file(s)… allow multiple downloads if the browser asks.`);
    next();
  }

  // ---------------- UI ----------------
  let card, banner, missingDlg;
  function buildUi() {
    const storage = document.getElementById('storageCard');
    card = document.createElement('div');
    card.className = 'backup-card'; card.id = 'backupCard';
    storage.insertAdjacentElement('afterend', card);
    banner = document.createElement('div');
    banner.className = 'vault-banner hidden'; banner.id = 'vaultBanner';
    const canvas = document.getElementById('fileCanvas');
    canvas.insertAdjacentElement('afterbegin', banner);
    card.addEventListener('click', onClick); banner.addEventListener('click', onClick);
  }

  function onClick(e) {
    const act = e.target.closest('[data-bk]')?.dataset.bk;
    if (!act) return;
    e.preventDefault();
    if (act === 'choose') chooseFolder();
    else if (act === 'resume') sync({ userGesture: true });
    else if (act === 'restore') restoreMissing();
    else if (act === 'download-all') fallbackDownloadAll();
    else if (act === 'missing') showMissing();
    else if (act === 'sync') sync({ userGesture: true });
    else if (act === 'trash') showTrash();
  }

  async function fetchTrash() {
    try { bk.trash = await (await fetch('/api/trash', { cache: 'no-store' })).json(); } catch { bk.trash = null; }
  }

  async function showTrash() {
    await fetchTrash();
    const items = bk.trash?.items || [];
    missingDlg?.remove();
    missingDlg = document.createElement('div');
    missingDlg.className = 'vault-missing-dlg';
    missingDlg.innerHTML = `
      <div class="vault-missing-box">
        <div class="vault-missing-head"><b>Recycle Bin: ${items.length} item(s) · ${fmt(bk.trash?.totalBytes || 0)}</b><button class="icon-btn sm" data-x>✕</button></div>
        <p class="vault-missing-sub">Deleted and overwritten files are kept here until you remove them yourself. Nothing is emptied automatically.</p>
        <div class="vault-missing-list">${items.map((t) => `
          <label class="vault-missing-row"><input type="checkbox" value="${esc(t.id)}" />
            <span class="vm-path" title="${esc(t.originalPath)}">${t.isDir ? '📁 ' : ''}${esc(t.originalPath)}</span>
            <span class="vm-size">${fmt(t.size || 0)}</span>
            <span class="vm-tag">${t.reason === 'overwritten' ? 'old version' : new Date(t.trashedAt).toLocaleDateString()}</span>
          </label>`).join('') || '<p>The Recycle Bin is empty.</p>'}</div>
        <div class="vault-missing-actions">
          <button class="cmd-btn primary-solid" data-trest>Restore selected</button>
          <button class="cmd-btn danger-hover" data-tpurge>Delete selected forever</button>
        </div>
      </div>`;
    document.body.appendChild(missingDlg);
    missingDlg.addEventListener('click', async (e) => {
      if (e.target === missingDlg || e.target.closest('[data-x]')) return missingDlg.remove();
      const ids = [...missingDlg.querySelectorAll('input:checked')].map((i) => i.value);
      if (e.target.closest('[data-trest]')) {
        if (!ids.length) return toast('Tick the items to restore first.');
        const r = await (await fetch('/api/trash/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) })).json();
        toast(r.ok ? `Restored ${r.restored.length} item(s)` : (r.error || 'Restore failed'));
        missingDlg.remove(); window.refreshCurrent?.(); await fetchTrash(); render();
      }
      if (e.target.closest('[data-tpurge]')) {
        if (!ids.length) return toast('Tick the items to delete first.');
        if (!window.confirm(`Permanently delete ${ids.length} item(s)? This cannot be undone.`)) return;
        await fetch('/api/trash/purge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, confirm: 'DELETE FOREVER' }) });
        missingDlg.remove(); await fetchTrash(); render();
      }
    });
  }

  function showMissing() {
    const miss = (bk.status?.files || []).filter((f) => f.missing);
    missingDlg?.remove();
    missingDlg = document.createElement('div');
    missingDlg.className = 'vault-missing-dlg';
    const restorableSet = new Set((bk.restorable || []).map((r) => r.f.path));
    missingDlg.innerHTML = `
      <div class="vault-missing-box">
        <div class="vault-missing-head"><b>${miss.length} file(s) missing on the server</b><button class="icon-btn sm" data-x>✕</button></div>
        <p class="vault-missing-sub">These files were not kept when the cloud server was reset${lastReset()} (the cloud workspace only keeps about ${fmt(bk.status?.snapshotSurviveBytes || 134217728)} through a reset). Files marked
        <b>in backup</b> can be restored with one click; for the others, upload them again (same folder &amp; name)
        or click <b>Forget</b> if you don't need them.</p>
        <div class="vault-missing-list">${miss.map((f) => `
          <label class="vault-missing-row"><input type="checkbox" value="${esc(f.path)}" />
            <span class="vm-path" title="${esc(f.path)}">${esc(f.path)}</span>
            <span class="vm-size">${fmt(f.size)}</span>
            <span class="vm-tag ${restorableSet.has(f.path) ? 'ok' : ''}">${restorableSet.has(f.path) ? 'in backup' : 'not in backup'}</span>
          </label>`).join('') || '<p>Nothing is missing.</p>'}</div>
        <div class="vault-missing-actions">
          ${restorableSet.size ? `<button class="cmd-btn primary-solid" data-restore>Restore ${restorableSet.size} from backup</button>` : ''}
          <button class="cmd-btn danger-hover" data-forget>Forget selected</button>
        </div>
      </div>`;
    document.body.appendChild(missingDlg);
    missingDlg.addEventListener('click', async (e) => {
      if (e.target === missingDlg || e.target.closest('[data-x]')) missingDlg.remove();
      if (e.target.closest('[data-restore]')) { restoreMissing(); missingDlg.remove(); }
      if (e.target.closest('[data-forget]')) {
        const paths = [...missingDlg.querySelectorAll('input:checked')].map((i) => i.value);
        if (!paths.length) return toast('Tick the files you want to forget first.');
        await fetch('/api/vault/forget', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paths, by: 'user-dialog' }) });
        missingDlg.remove(); await fetchStatus(); render();
      }
    });
  }

  function lastReset() {
    const r = (bk.status?.resets || []).at(-1);
    return r ? ` on ${new Date(r.atMs).toLocaleString()}` : '';
  }

  let rafPending = false;
  function renderSoon() {
    if (rafPending) return; rafPending = true;
    setTimeout(() => { rafPending = false; render(); }, 250);
  }

  function render() {
    if (!card) return;
    const st = bk.status;
    const presentFiles = st ? st.files.filter((f) => !f.missing) : [];
    const total = presentFiles.length;
    const notBacked = presentFiles.filter((f) => !bk.localOk.has(f.path));
    const notBackedBytes = notBacked.reduce((a, f) => a + f.size, 0);
    const missing = st?.missingCount || 0;
    const restorable = bk.restorable?.length || 0;
    let body = '';
    let tone = 'warn';

    if (!SUPPORTED) {
      const saved = JSON.parse(localStorage.getItem('vaultDownloaded') || '{}');
      const pending = presentFiles.filter((f) => saved[f.path] !== `${f.size}:${f.mtimeMs}`);
      tone = pending.length ? 'warn' : 'ok';
      body = `<div class="bk-line">${pending.length ? `⚠ ${pending.length} file(s) (${fmt(pending.reduce((a, f) => a + f.size, 0))}) not downloaded yet` : '✓ Everything downloaded'}</div>
        <div class="bk-sub">Automatic backup needs Chrome or Edge. Here you can download new files manually.</div>
        <button class="cmd-btn primary-solid bk-btn" data-bk="download-all">Download new files</button>`;
    } else if (!bk.dir) {
      body = `<div class="bk-line">⚠ Not backed up</div>
        <div class="bk-sub">This cloud server can reset, and a reset keeps only about ${fmt(st?.snapshotSurviveBytes || 134217728)}. ${st ? `${fmt(st.notBackedUpBytes ?? notBackedBytes)} is at risk right now.` : ''} Pick a folder on your computer and every file will be copied there automatically.</div>
        <button class="cmd-btn primary-solid bk-btn" data-bk="choose">Set up backup folder</button>`;
    } else if (bk.perm !== 'granted') {
      body = `<div class="bk-line">⏸ Backup paused</div>
        <div class="bk-sub">The browser needs your OK again to write to <b>${esc(bk.dir.name)}</b>.</div>
        <button class="cmd-btn primary-solid bk-btn" data-bk="resume">Resume backup</button>`;
    } else if (bk.current) {
      const c = bk.current; const pct = c.size ? Math.min(100, (c.got / c.size) * 100) : 100;
      body = `<div class="bk-line">⬇ Backing up ${notBacked.length} file(s) · ${fmt(notBackedBytes)} left</div>
        <div class="bk-sub bk-ellipsis" title="${esc(c.path)}">${esc(c.path.split('/').pop())} — ${fmt(c.got)} / ${fmt(c.size)}</div>
        <div class="bk-bar"><span style="width:${pct.toFixed(1)}%"></span></div>`;
    } else {
      tone = notBacked.length ? 'warn' : 'ok';
      body = `<div class="bk-line">${notBacked.length ? `⚠ ${notBacked.length} file(s) not backed up yet` : `✓ All ${total} files backed up`}</div>
        <div class="bk-sub">Folder: <b>${esc(bk.dir.name)}</b> · auto-sync on${bk.lastSyncMs ? ` · checked ${new Date(bk.lastSyncMs).toLocaleTimeString()}` : ''}</div>
        ${bk.lastError ? `<div class="bk-sub bk-err" title="${esc(bk.lastError.path)}">Last error: ${esc(bk.lastError.msg)} (${esc(bk.lastError.path.split('/').pop())})</div>` : ''}
        <div class="bk-row"><button class="cmd-btn bk-btn" data-bk="sync">Sync now</button><button class="cmd-btn bk-btn" data-bk="choose">Change folder</button></div>`;
    }
    if (missing) {
      body += `<div class="bk-missing">⚠ ${missing} file(s) missing on server
        <div class="bk-row">${restorable ? `<button class="cmd-btn primary-solid bk-btn" data-bk="restore">Restore ${restorable}</button>` : ''}<button class="cmd-btn bk-btn" data-bk="missing">Details</button></div></div>`;
      tone = 'warn';
    }
    const tn = bk.trash?.items?.length || 0;
    body += `<div class="bk-sub" style="margin-top:6px"><a href="#" data-bk="trash">🗑 Recycle Bin${tn ? ` (${tn} · ${fmt(bk.trash.totalBytes)})` : ''}</a></div>`;
    card.className = `backup-card tone-${tone}`;
    card.innerHTML = `<div class="storage-header"><span class="storage-title">Backup to my computer</span></div>${body}`;

    // top banner: only for things that need attention
    let msg = '';
    if (missing && restorable) msg = `⚠ ${missing} file(s) were lost when the cloud server reset — ${restorable} can be restored from your backup. <button class="cmd-btn primary-solid" data-bk="restore">Restore now</button> <button class="cmd-btn" data-bk="missing">Details</button>`;
    else if (missing) msg = `⚠ ${missing} file(s) were lost when the cloud server reset. <button class="cmd-btn" data-bk="missing">See which</button>`;
    else if (SUPPORTED && !bk.dir && total) msg = `⚠ ${fmt(st.notBackedUpBytes ?? notBackedBytes)} of files exist only on this cloud server. A reset keeps only about ${fmt(st.snapshotSurviveBytes || 134217728)}, so the rest would be lost. <button class="cmd-btn primary-solid" data-bk="choose">Back up to my computer</button>`;
    else if (!SUPPORTED && st?.notBackedUpCount) msg = `⚠ ${st.notBackedUpCount} file(s) (${fmt(st.notBackedUpBytes)}) exist only on this cloud server, which can reset. Open this page in Chrome or Edge to back them up automatically.`;
    else if (SUPPORTED && bk.dir && bk.perm !== 'granted') msg = `⏸ Backup is paused. <button class="cmd-btn primary-solid" data-bk="resume">Resume backup</button>`;
    banner.innerHTML = msg;
    banner.classList.toggle('hidden', !msg);
  }

  async function init() {
    buildUi();
    if (SUPPORTED) {
      try { bk.dir = (await kvGet('dir')) || null; } catch {}
      if (bk.dir) await checkPerm(false);
    }
    await fetchTrash();
    await sync();
    setInterval(() => { sync(); fetchTrash(); }, SYNC_EVERY_MS);
    window.addEventListener('beforeunload', (e) => {
      if (bk.current) { e.preventDefault(); e.returnValue = 'A backup is still copying to your computer.'; }
    });
    window.vaultBackup = { sync, state: bk, showTrash };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
