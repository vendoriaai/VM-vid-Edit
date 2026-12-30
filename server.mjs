import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ============================================================================
// SEALED AUTHENTICATION CORE
// Login, sign-up, the request auth gate, the embedded login page and the
// Supabase connection are hardcoded in auth-core.mjs. Before this server loads
// that module (or does anything else), it verifies the file's SHA-256 against
// the seal below. If the file is missing or has been modified the server
// refuses to start — it never falls back to running without authentication.
// ============================================================================
const AUTH_CORE_FILE = path.join(__dirname, 'auth-core.mjs');
const AUTH_CORE_SHA256 = '880aa1279e7b606f996b3d5b6652df590e7cc9409cd95ec7a4a5984e84e2570c';
const authCoreBytes = await fsp.readFile(AUTH_CORE_FILE).catch(() => null);
if (!authCoreBytes) {
  console.error('\n[FATAL] auth-core.mjs is missing. Login, sign-up and the Supabase connection are required');
  console.error('        to run Media Vid, so the server will not start without it.\n');
  process.exit(1);
}
// Hash with normalized line endings so the seal is identical on Windows and Linux checkouts.
const authCoreDigest = crypto.createHash('sha256')
  .update(authCoreBytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
  .digest('hex');
if (authCoreDigest !== AUTH_CORE_SHA256) {
  console.error('\n[FATAL] auth-core.mjs has been modified. Login, sign-up, the auth gate and the Supabase');
  console.error('        connection are sealed and cannot be changed. Restore the original auth-core.mjs');
  console.error('        file to start Media Vid.\n');
  process.exit(1);
}
const authCore = await import('./auth-core.mjs');
const logActivity = authCore.logActivity;

// The Supabase connection is hardcoded in auth-core.mjs; environment overrides are ignored and removed.
if (process.env.SUPABASE_URL || process.env.SUPABASE_PUBLISHABLE_KEY) {
  console.warn('[auth] Ignoring SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY environment variables - the Supabase connection is hardcoded in auth-core.mjs.');
}
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_PUBLISHABLE_KEY;

const args = process.argv.slice(2);
function getArg(flag, fallback) {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1]) return args[idx + 1];
  return fallback;
}

const PORT = Number(process.env.PORT || getArg('--port', '3000'));
const HOST = process.env.HOST || '0.0.0.0';
const STORAGE_ROOT = path.resolve(
  process.env.STORAGE_DIR || getArg('--dir', path.join(__dirname, 'storage'))
);
const PUBLIC_ROOT = path.join(__dirname, 'public');
const HERK_ROOT = path.join(__dirname, 'herk-edit-kit');
const SKILLS_ROOT = path.join(__dirname, '.claude', 'skills');
const STYLE_LIB_ROOT = path.join(HERK_ROOT, 'style-library');

await fsp.mkdir(STORAGE_ROOT, { recursive: true });

const MIME_TYPES = {
  // Video
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.ogv': 'video/ogg',
  '.ts': 'video/mp2t',
  // Audio
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.opus': 'audio/opus',
  '.weba': 'audio/webm',
  // Images
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  // Documents & Text
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.py': 'text/plain; charset=utf-8',
  '.sh': 'text/plain; charset=utf-8',
  '.bat': 'text/plain; charset=utf-8',
  // Archives
  '.zip': 'application/zip',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
  '.7z': 'application/x-7z-compressed',
  '.rar': 'application/vnd.rar',
};

const VIDEO_EXTS = new Set(['.mp4', '.m4v', '.webm', '.mkv', '.mov', '.avi', '.ogv']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.oga', '.m4a', '.aac', '.flac', '.opus', '.weba']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.avif']);
const TEXT_EXTS = new Set([
  '.txt', '.md', '.srt', '.vtt', '.json', '.csv', '.xml', '.yml', '.yaml',
  '.log', '.html', '.css', '.js', '.mjs', '.ts', '.tsx', '.jsx', '.py', '.sh', '.bat', '.ini', '.toml'
]);
const DOC_EXTS = new Set(['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', ...TEXT_EXTS]);
const ARCHIVE_EXTS = new Set(['.zip', '.tar', '.gz', '.7z', '.rar']);

// Metadata classification for the 15 Herk Edit Kit skills
const SKILL_META = {
  'edit-video': {
    group: 'Core Editing Pipeline',
    badge: 'Orchestrator',
    order: 1,
    runnableTool: null,
  },
  'cut-silences': {
    group: 'Core Editing Pipeline',
    badge: 'Agent 1 · CLI',
    order: 2,
    runnableTool: 'cut-silences',
  },
  'cut-mistakes': {
    group: 'Core Editing Pipeline',
    badge: 'Agent 2 · Review Gate',
    order: 3,
    runnableTool: 'find-mistakes',
  },
  'short-form-edit': {
    group: 'Short-Form & Showreels',
    badge: 'Reels / Shorts',
    order: 4,
    runnableTool: null,
  },
  'motion-showreel': {
    group: 'Short-Form & Showreels',
    badge: 'Beat-Grid · 7 Scripts',
    order: 5,
    runnableTool: 'analyze-reference',
  },
  'short-form-video': {
    group: 'Short-Form & Showreels',
    badge: 'Legacy Scaffold',
    order: 6,
    runnableTool: null,
  },
  'video-storytelling': {
    group: 'Storytelling & Style Library',
    badge: 'Persistent World',
    order: 7,
    runnableTool: null,
  },
  'hyperframes-video-beats': {
    group: 'Storytelling & Style Library',
    badge: 'Agent 3 · Overlays',
    order: 8,
    runnableTool: null,
  },
  'style-library': {
    group: 'Storytelling & Style Library',
    badge: '406 Motion Cards',
    order: 9,
    runnableTool: 'browse-cards',
  },
  'make-a-video': {
    group: 'Guided Creation Wizards',
    badge: '8-Gate Wizard',
    order: 10,
    runnableTool: 'new-video',
  },
  'website-to-hyperframes': {
    group: 'Guided Creation Wizards',
    badge: '7-Step URL Promo',
    order: 11,
    runnableTool: null,
  },
  'hyperframes': {
    group: 'HyperFrames & GSAP Engine',
    badge: 'Core HTML Spec',
    order: 12,
    runnableTool: null,
  },
  'hyperframes-cli': {
    group: 'HyperFrames & GSAP Engine',
    badge: 'CLI Reference',
    order: 13,
    runnableTool: null,
  },
  'hyperframes-registry': {
    group: 'HyperFrames & GSAP Engine',
    badge: 'Blocks & Components',
    order: 14,
    runnableTool: null,
  },
  'gsap': {
    group: 'HyperFrames & GSAP Engine',
    badge: 'Timeline + Audio FFT',
    order: 15,
    runnableTool: 'extract-audio-data',
  },
};

function getCategory(ext, isDirectory) {
  if (isDirectory) return 'folder';
  const e = ext.toLowerCase();
  if (VIDEO_EXTS.has(e)) return 'video';
  if (AUDIO_EXTS.has(e)) return 'audio';
  if (IMAGE_EXTS.has(e)) return 'image';
  if (ARCHIVE_EXTS.has(e)) return 'archive';
  if (DOC_EXTS.has(e)) return 'document';
  return 'other';
}

function getTypeLabel(ext, isDirectory) {
  if (isDirectory) return 'File folder';
  if (!ext) return 'File';
  const e = ext.slice(1).toUpperCase();
  const cat = getCategory(ext, false);
  if (cat === 'video') return `${e} Video`;
  if (cat === 'audio') return `${e} Audio`;
  if (cat === 'image') return `${e} Image`;
  if (ext.toLowerCase() === '.srt' || ext.toLowerCase() === '.vtt') return `${e} Subtitles`;
  if (ext.toLowerCase() === '.md') return 'Markdown Document';
  if (ext.toLowerCase() === '.pdf') return 'PDF Document';
  if (cat === 'archive') return `${e} Archive`;
  return `${e} File`;
}

function toPosixRel(absPath) {
  const rel = path.relative(STORAGE_ROOT, absPath);
  if (!rel || rel === '.') return '';
  return rel.split(path.sep).join('/');
}

function safeResolve(relInput = '') {
  if (typeof relInput !== 'string') throw new Error('Invalid path');
  if (relInput.includes('\0')) throw new Error('Invalid path characters');
  const cleaned = relInput.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(STORAGE_ROOT, cleaned);
  if (resolved !== STORAGE_ROOT && !resolved.startsWith(STORAGE_ROOT + path.sep)) {
    const err = new Error('Access denied: outside storage directory');
    err.statusCode = 403;
    throw err;
  }
  return resolved;
}

function safeResolveUnder(baseRoot, relInput = '') {
  if (typeof relInput !== 'string' || relInput.includes('\0')) {
    throw new Error('Invalid path');
  }
  const cleaned = relInput.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(baseRoot, cleaned);
  if (resolved !== baseRoot && !resolved.startsWith(baseRoot + path.sep)) {
    const err = new Error('Forbidden path');
    err.statusCode = 403;
    throw err;
  }
  return resolved;
}

function sanitizeSegment(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    throw new Error('Invalid file or folder name');
  }
  if (/[<>:"/\\|?*\x00-\x1F]/.test(trimmed)) {
    throw new Error('Name contains unsupported characters');
  }
  return trimmed;
}

async function uniqueDestPath(dirAbs, desiredName) {
  const ext = path.extname(desiredName);
  const base = path.basename(desiredName, ext);
  let candidate = path.join(dirAbs, desiredName);
  let counter = 1;
  while (true) {
    try {
      await fsp.access(candidate);
      candidate = path.join(dirAbs, `${base} (${counter})${ext}`);
      counter += 1;
    } catch {
      return candidate;
    }
  }
}

async function buildItemInfo(absPath, direntOrStat = null) {
  const stat = direntOrStat && typeof direntOrStat.mtimeMs === 'number'
    ? direntOrStat
    : await fsp.stat(absPath);
  const isDirectory = stat.isDirectory();
  const name = path.basename(absPath);
  const ext = isDirectory ? '' : path.extname(name);
  const relPath = toPosixRel(absPath);
  const category = getCategory(ext, isDirectory);
  const mimeType = isDirectory
    ? 'inode/directory'
    : (MIME_TYPES[ext.toLowerCase()] || 'application/octet-stream');

  let itemCount = null;
  if (isDirectory) {
    try {
      const children = await fsp.readdir(absPath);
      itemCount = children.filter((c) => !isHiddenUploadEntry(c)).length;
    } catch {
      itemCount = 0;
    }
  }

  return {
    name,
    path: relPath,
    isDirectory,
    size: isDirectory ? 0 : stat.size,
    mtimeMs: stat.mtimeMs,
    ctimeMs: stat.ctimeMs,
    ext: ext.toLowerCase(),
    category,
    typeLabel: getTypeLabel(ext, isDirectory),
    mimeType,
    isTextPreviewable: !isDirectory && TEXT_EXTS.has(ext.toLowerCase()),
    itemCount,
    url: isDirectory ? null : `/files/${relPath.split('/').map(encodeURIComponent).join('/')}`,
  };
}

async function buildTree(absDir, depth = 0, maxDepth = 5) {
  if (depth > maxDepth) return [];
  let entries;
  try {
    entries = await fsp.readdir(absDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const dirs = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  const result = [];
  for (const d of dirs) {
    const childAbs = path.join(absDir, d.name);
    result.push({
      name: d.name,
      path: toPosixRel(childAbs),
      children: await buildTree(childAbs, depth + 1, maxDepth),
    });
  }
  return result;
}

async function walkFiles(absDir, collector, maxItems = 3500) {
  if (collector.length >= maxItems) return;
  let entries;
  try {
    entries = await fsp.readdir(absDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (isHiddenUploadEntry(entry.name)) continue;
    const full = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      collector.push({ absPath: full, isDirectory: true, name: entry.name });
      await walkFiles(full, collector, maxItems);
    } else if (entry.isFile()) {
      collector.push({ absPath: full, isDirectory: false, name: entry.name });
    }
    if (collector.length >= maxItems) break;
  }
}

function parseFrontmatter(md) {
  const match = md.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { name: '', description: '', body: md };
  const yaml = match[1];
  const body = match[2];
  const nameMatch = yaml.match(/^name:\s*(.+)$/m);
  let desc = '';
  const multiMatch = yaml.match(/^description:\s*\|\r?\n((?:  .+\r?\n?)+)/m);
  if (multiMatch) {
    desc = multiMatch[1].replace(/^  /gm, '').trim().replace(/\s+/g, ' ');
  } else {
    const singleMatch = yaml.match(/^description:\s*(.+)$/m);
    if (singleMatch) desc = singleMatch[1].trim().replace(/^["']|["']$/g, '');
  }
  return {
    name: nameMatch ? nameMatch[1].trim().replace(/^["']|["']$/g, '') : '',
    description: desc,
    body,
  };
}

async function listSkillFiles(skillDir, baseDir = skillDir) {
  const out = [];
  const entries = await fsp.readdir(skillDir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const full = path.join(skillDir, e.name);
    if (e.isDirectory()) {
      out.push(...(await listSkillFiles(full, baseDir)));
    } else if (e.isFile()) {
      out.push(path.relative(baseDir, full).split(path.sep).join('/'));
    }
  }
  return out.sort();
}

function runCommand(cmd, cmdArgs, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, cmdArgs, {
      cwd: options.cwd || HERK_ROOT,
      env: { ...process.env, ...(options.env || {}) },
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
    }, options.timeoutMs || 120000);

    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: 1, stdout, stderr: stderr + '\n' + err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 0, stdout, stderr });
    });
  });
}

// Local FFmpeg silence detector -> synthetic word-level transcript for raw videos without ElevenLabs API key
async function generateSpeechIslandTranscript(videoAbsPath, outJsonAbsPath) {
  const probe = await runCommand('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    videoAbsPath,
  ]);
  const totalDur = Math.max(0.5, parseFloat(probe.stdout.trim()) || 10);

  const det = await runCommand('ffmpeg', [
    '-i', videoAbsPath,
    '-af', 'silencedetect=noise=-34dB:d=0.35',
    '-f', 'null', '-',
  ]);

  const log = det.stderr + '\n' + det.stdout;
  const silences = [];
  let curStart = null;
  for (const line of log.split(/\r?\n/)) {
    const sm = line.match(/silence_start:\s*([0-9.]+)/);
    if (sm) curStart = parseFloat(sm[1]);
    const em = line.match(/silence_end:\s*([0-9.]+)/);
    if (em && curStart !== null) {
      silences.push([curStart, parseFloat(em[1])]);
      curStart = null;
    }
  }
  if (curStart !== null && curStart < totalDur) {
    silences.push([curStart, totalDur]);
  }

  // Invert silences into voiced segments
  const voiced = [];
  let cursor = 0;
  for (const [sStart, sEnd] of silences) {
    if (sStart - cursor > 0.08) {
      voiced.push([cursor, sStart]);
    }
    cursor = Math.max(cursor, sEnd);
  }
  if (totalDur - cursor > 0.08) {
    voiced.push([cursor, totalDur]);
  }
  if (voiced.length === 0) {
    voiced.push([0, totalDur]);
  }

  const words = voiced.map(([start, end], i) => ({
    text: `[phrase_${i + 1}]`,
    start: Number(start.toFixed(3)),
    end: Number(end.toFixed(3)),
    type: 'word',
  }));

  const transcript = {
    language_code: 'en',
    generator: 'local-ffmpeg-silencedetect',
    audio_duration_secs: Number(totalDur.toFixed(3)),
    text: words.map((w) => w.text).join(' '),
    words,
  };

  await fsp.writeFile(outJsonAbsPath, JSON.stringify(transcript, null, 2), 'utf8');
  return transcript;
}

function setCommonHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, X-Conflict-Mode, Authorization, X-Session-Token');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length, X-Session-Token');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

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
// Authentication (Supabase connection, sessions, auth gate and the embedded
// login page) lives in the sealed module auth-core.mjs. It is integrity-checked
// at startup before being loaded; see the auth seal block near the top.
// ============================================================

async function streamMediaOrFile(req, res, absPath, forceDownload = false) {
  let stat;
  try {
    stat = await fsp.stat(absPath);
  } catch {
    return sendJson(res, 404, { error: 'File not found' });
  }
  if (!stat.isFile()) {
    return sendJson(res, 400, { error: 'Requested path is not a file' });
  }

  const ext = path.extname(absPath).toLowerCase();
  const mimeType = MIME_TYPES[ext] || 'application/octet-stream';
  const totalSize = stat.size;
  const filename = path.basename(absPath);
  const encodedFilename = encodeURIComponent(filename);

  const headers = {
    'Content-Type': mimeType,
    'Accept-Ranges': 'bytes',
    'Last-Modified': stat.mtime.toUTCString(),
  };

  if (forceDownload) {
    headers['Content-Disposition'] = `attachment; filename="${filename.replace(/"/g, '_')}"; filename*=UTF-8''${encodedFilename}`;
  } else {
    headers['Content-Disposition'] = `inline; filename*=UTF-8''${encodedFilename}`;
  }

  const rangeHeader = req.headers.range;
  if (rangeHeader && /^bytes=/i.test(rangeHeader) && totalSize > 0) {
    const spec = rangeHeader.replace(/^bytes=/i, '').split(',')[0].trim();
    const [startStr, endStr] = spec.split('-');
    let start;
    let end;

    if (startStr === '') {
      const suffixLen = parseInt(endStr, 10);
      if (Number.isNaN(suffixLen) || suffixLen <= 0) {
        res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
        return res.end();
      }
      start = Math.max(0, totalSize - suffixLen);
      end = totalSize - 1;
    } else {
      start = parseInt(startStr, 10);
      end = endStr ? parseInt(endStr, 10) : totalSize - 1;
    }

    if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || end < start || start >= totalSize) {
      res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
      return res.end();
    }

    end = Math.min(end, totalSize - 1);
    const chunkSize = end - start + 1;
    headers['Content-Range'] = `bytes ${start}-${end}/${totalSize}`;
    headers['Content-Length'] = chunkSize;
    res.writeHead(206, headers);

    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(absPath, { start, end });
    req.on('close', () => stream.destroy());
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
    return;
  }

  headers['Content-Length'] = totalSize;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();

  const stream = fs.createReadStream(absPath);
  req.on('close', () => stream.destroy());
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}


// ---------------------------------------------------------------------------
// Resumable chunked uploads
//   POST   /api/upload/session          {dir,name,size,lastModified,conflict} -> {id,offset,size}
//   GET    /api/upload/session?id=      -> {id,offset,size} | 404
//   PUT    /api/upload/chunk?id=&offset= (raw bytes)  -> {offset} | {done,item}
//   DELETE /api/upload/session?id=      -> cancel + remove the partial data
// Partial data lives in storage/.upload-staging and is NEVER removed because a
// connection drops; the client simply asks for the offset and continues.
// ---------------------------------------------------------------------------
const UPLOAD_STAGING = path.join(STORAGE_ROOT, '.upload-staging');
const UPLOAD_MAX_CHUNK = 64 * 1024 * 1024;
const UPLOAD_STALE_MS = 30 * 24 * 3600 * 1000; // abandoned partials are kept 30 days
await fsp.mkdir(UPLOAD_STAGING, { recursive: true });

function isHiddenUploadEntry(name) {
  return name.startsWith('.uploading-') || name === '.upload-staging' || name === TRASH_DIRNAME;
}

// ---------------------------------------------------------------------------
// Recycle Bin: nothing in the vault is ever destroyed by a single click. Delete and
// overwrite MOVE the old item to storage/.trash/<id>/ ; it can be restored at any time and is
// only removed when the user explicitly empties it. Never emptied automatically.
// ---------------------------------------------------------------------------
const TRASH_DIRNAME = '.trash';
const TRASH_ROOT = path.join(STORAGE_ROOT, TRASH_DIRNAME);
await fsp.mkdir(TRASH_ROOT, { recursive: true });

async function dirSize(abs) {
  const st = await fsp.lstat(abs).catch(() => null);
  if (!st) return 0;
  if (!st.isDirectory()) return st.size;
  let total = 0;
  for (const e of await fsp.readdir(abs).catch(() => [])) total += await dirSize(path.join(abs, e));
  return total;
}

async function moveIntoPlace(src, dest) {
  try { await fsp.rename(src, dest); }
  catch (err) {
    if (err.code !== 'EXDEV') throw err;
    await fsp.cp(src, dest, { recursive: true, errorOnExist: true, force: false });
    await fsp.rm(src, { recursive: true, force: true }); // only after a complete copy exists
  }
}

async function moveToTrash(abs, reason = 'delete') {
  const st = await fsp.lstat(abs).catch(() => null);
  if (!st) return null;
  const id = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const holder = path.join(TRASH_ROOT, id);
  await fsp.mkdir(holder, { recursive: true });
  const meta = { id, originalPath: toPosixRel(abs), name: path.basename(abs), isDir: st.isDirectory(),
    size: await dirSize(abs), trashedAt: Date.now(), reason };
  await fsp.writeFile(path.join(TRASH_ROOT, `${id}.json`), JSON.stringify(meta));
  await moveIntoPlace(abs, path.join(holder, meta.name));
  return meta;
}

async function listTrash() {
  const out = [];
  for (const f of await fsp.readdir(TRASH_ROOT).catch(() => [])) {
    if (!f.endsWith('.json')) continue;
    try { out.push(JSON.parse(await fsp.readFile(path.join(TRASH_ROOT, f), 'utf8'))); } catch {}
  }
  return out.sort((a, b) => b.trashedAt - a.trashedAt);
}

async function restoreFromTrash(id) {
  if (!/^[a-z0-9]+-[a-f0-9]{6}$/.test(id)) throw new Error('Invalid trash id');
  const meta = JSON.parse(await fsp.readFile(path.join(TRASH_ROOT, `${id}.json`), 'utf8'));
  const src = path.join(TRASH_ROOT, id, meta.name);
  const destDir = safeResolve(path.posix.dirname(meta.originalPath) === '.' ? '' : path.posix.dirname(meta.originalPath));
  await fsp.mkdir(destDir, { recursive: true });
  const dest = await uniqueDestPath(destDir, meta.name);
  await moveIntoPlace(src, dest);
  await fsp.rm(path.join(TRASH_ROOT, id), { recursive: true, force: true }); // now-empty holder
  await fsp.rm(path.join(TRASH_ROOT, `${id}.json`), { force: true });
  return toPosixRel(dest);
}

async function purgeTrash(id) { // explicit user action only ("Delete forever")
  if (!/^[a-z0-9]+-[a-f0-9]{6}$/.test(id)) throw new Error('Invalid trash id');
  await fsp.rm(path.join(TRASH_ROOT, id), { recursive: true, force: true });
  await fsp.rm(path.join(TRASH_ROOT, `${id}.json`), { force: true });
}

// Folder names the cloud workspace snapshot always skips: anything inside them is lost on a reset.
const SNAPSHOT_SKIPPED_NAMES = new Set(['.arena', '.cache', '.local', '.mypy_cache', '.next', '.nox', '.npm', '.nuxt', '.output',
  '.parcel-cache', '.playwright-cli', '.pytest_cache', '.ruff_cache', '.svelte-kit', '.tox', '.turbo', '.venv', '.vite',
  '__pycache__', 'build', 'coverage', 'dist', 'node_modules', 'out', 'target']);
function assertSnapshotSafeName(name) {
  if (SNAPSHOT_SKIPPED_NAMES.has(name)) {
    const e = new Error(`"${name}" is a folder name the cloud server never saves (everything in it would be lost on a reset). Please choose another name, e.g. "${name} files".`);
    e.statusCode = 400; throw e;
  }
}

const uploadLocks = new Map();
function withUploadLock(id, fn) {
  const prev = uploadLocks.get(id) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  uploadLocks.set(id, next);
  next.finally(() => { if (uploadLocks.get(id) === next) uploadLocks.delete(id); }).catch(() => {});
  return next;
}

function uploadPaths(id) {
  if (!/^[a-f0-9]{32}$/.test(id || '')) {
    const err = new Error('Invalid upload id');
    err.statusCode = 400;
    throw err;
  }
  return {
    meta: path.join(UPLOAD_STAGING, `${id}.json`),
    part: path.join(UPLOAD_STAGING, `${id}.part`),
  };
}

function resolveUploadTarget(dirParam, rawName) {
  const segs = String(rawName || '').replace(/\\/g, '/').split('/').filter(Boolean).map(sanitizeSegment);
  if (!segs.length) {
    const err = new Error('Invalid file name');
    err.statusCode = 400;
    throw err;
  }
  const baseDirAbs = safeResolve(dirParam || '');
  const targetDirAbs = safeResolve(path.posix.join(toPosixRel(baseDirAbs), ...segs.slice(0, -1)));
  return { targetDirAbs, leafName: segs[segs.length - 1] };
}

async function readUploadSession(id) {
  const p = uploadPaths(id);
  let meta;
  try { meta = JSON.parse(await fsp.readFile(p.meta, 'utf8')); } catch { return null; }
  let offset = 0;
  try { offset = (await fsp.stat(p.part)).size; } catch { await fsp.writeFile(p.part, ''); }
  return { meta, offset, paths: p };
}

async function handleUploadSessionCreate(req, res) {
  const body = await readJsonBody(req);
  const size = Number(body.size);
  if (!Number.isFinite(size) || size < 0) return sendJson(res, 400, { error: 'Invalid size' });
  const dir = String(body.dir || '');
  const name = String(body.name || '');
  resolveUploadTarget(dir, name); // validates path + name up front
  const lastModified = Number(body.lastModified) || 0;
  const conflict = body.conflict === 'overwrite' ? 'overwrite' : 'rename';
  // Deterministic id: the same file into the same folder always resumes the same session
  let id = crypto.createHash('sha256').update(JSON.stringify([dir, name, size, lastModified])).digest('hex').slice(0, 32);
  // Explicit resume of a known session (e.g. file re-selected after a reload)
  if (typeof body.resumeId === 'string' && /^[a-f0-9]{32}$/.test(body.resumeId) && body.resumeId !== id) {
    const prev = await readUploadSession(body.resumeId);
    if (prev && prev.meta.size === size && prev.meta.dir === dir && prev.meta.name === name) id = body.resumeId;
  }

  return withUploadLock(id, async () => {
    const existing = await readUploadSession(id);
    if (existing) {
      existing.meta.updatedAt = Date.now();
      await fsp.writeFile(existing.paths.meta, JSON.stringify(existing.meta));
      return sendJson(res, 200, { id, offset: existing.offset, size, resumed: existing.offset > 0 });
    }
    const p = uploadPaths(id);
    const meta = { id, dir, name, size, lastModified, conflict, createdAt: Date.now(), updatedAt: Date.now() };
    await fsp.writeFile(p.part, '');
    await fsp.writeFile(p.meta, JSON.stringify(meta));
    return sendJson(res, 201, { id, offset: 0, size, resumed: false });
  });
}

async function handleUploadSessionList(res) {
  const sessions = [];
  for (const f of await fsp.readdir(UPLOAD_STAGING).catch(() => [])) {
    if (!f.endsWith('.json')) continue;
    const s = await readUploadSession(f.slice(0, -5)).catch(() => null);
    if (s) sessions.push({ id: s.meta.id, dir: s.meta.dir, name: s.meta.name, size: s.meta.size, offset: s.offset, updatedAt: s.meta.updatedAt });
  }
  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  return sendJson(res, 200, { sessions });
}

async function handleUploadSessionStatus(res, id) {
  const s = await readUploadSession(id);
  if (!s) return sendJson(res, 404, { error: 'Upload session not found' });
  return sendJson(res, 200, { id, offset: s.offset, size: s.meta.size, name: s.meta.name, dir: s.meta.dir });
}

async function handleUploadSessionDelete(res, id) {
  const p = uploadPaths(id);
  await withUploadLock(id, async () => {
    await fsp.rm(p.part, { force: true });
    await fsp.rm(p.meta, { force: true });
  });
  return sendJson(res, 200, { ok: true });
}

async function finalizeUpload(s) {
  const { targetDirAbs, leafName } = resolveUploadTarget(s.meta.dir, s.meta.name);
  await fsp.mkdir(targetDirAbs, { recursive: true });
  const finalPath = s.meta.conflict === 'overwrite'
    ? path.join(targetDirAbs, leafName)
    : await uniqueDestPath(targetDirAbs, leafName);
  if (s.meta.conflict === 'overwrite') await moveToTrash(finalPath, 'overwritten');
  try {
    await fsp.rename(s.paths.part, finalPath);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    await fsp.copyFile(s.paths.part, finalPath);
    await fsp.rm(s.paths.part, { force: true });
  }
  await fsp.rm(s.paths.meta, { force: true });
  return buildItemInfo(finalPath);
}

async function handleUploadChunk(req, res, urlObj) {
  const id = urlObj.searchParams.get('id') || '';
  const offset = Number(urlObj.searchParams.get('offset'));
  uploadPaths(id);
  if (!Number.isInteger(offset) || offset < 0) return sendJson(res, 400, { error: 'Invalid offset' });

  // Receive the whole chunk first. If the connection drops mid-chunk nothing is
  // written, so the file on disk always ends on a clean chunk boundary.
  const parts = [];
  let total = 0;
  let tooBig = false;
  const received = await new Promise((resolve) => {
    req.on('data', (c) => {
      total += c.length;
      if (total > UPLOAD_MAX_CHUNK) { tooBig = true; req.destroy(); return resolve(false); }
      parts.push(c);
    });
    req.on('end', () => resolve(true));
    req.on('aborted', () => resolve(false));
    req.on('error', () => resolve(false));
    req.on('close', () => resolve(req.complete));
  });
  if (tooBig) return sendJson(res, 413, { error: 'Chunk too large' });
  if (!received) return; // client went away; partial chunk discarded, earlier chunks kept
  const buf = Buffer.concat(parts, total);
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared !== buf.length) {
    return sendJson(res, 400, { error: 'Incomplete chunk', expected: declared, got: buf.length });
  }

  return withUploadLock(id, async () => {
    const s = await readUploadSession(id);
    if (!s) return sendJson(res, 404, { error: 'Upload session not found' });
    if (offset !== s.offset) {
      // Client and server disagree (e.g. a chunk was stored but its reply was lost) -> tell client where to continue
      return sendJson(res, 409, { error: 'Offset mismatch', offset: s.offset, size: s.meta.size });
    }
    if (offset + buf.length > s.meta.size) return sendJson(res, 400, { error: 'Chunk exceeds declared file size' });

    const fh = await fsp.open(s.paths.part, 'r+');
    try {
      await fh.write(buf, 0, buf.length, offset);
      await fh.datasync().catch(() => {});
    } finally {
      await fh.close();
    }
    const newOffset = offset + buf.length;
    s.meta.updatedAt = Date.now();

    if (newOffset >= s.meta.size) {
      const item = await finalizeUpload(s);
      return sendJson(res, 201, { done: true, offset: newOffset, size: s.meta.size, item });
    }
    await fsp.writeFile(s.paths.meta, JSON.stringify(s.meta));
    return sendJson(res, 200, { offset: newOffset, size: s.meta.size });
  });
}

// Partial uploads are NEVER deleted automatically (user rule: "don't delete my files, even partial
// uploads"). They stay in .upload-staging until the upload finishes or the user presses Cancel.
// (The old 30-day sweeper that silently removed abandoned partials has been removed.)


// ---------------------------------------------------------------------------
// Vault manifest: a tiny JSON record of EVERY file ever stored in the vault.
// It lives outside storage/ (media-explorer/.vault/manifest.json) and is small enough
// to survive a cloud-sandbox reset, so after a reset we know exactly which files went
// missing and the browser can restore them from the user's local backup.
//
// WHY FILES DISAPPEAR: this server runs in a cloud sandbox. When the sandbox is recycled it is
// rebuilt from a workspace snapshot that only keeps ~128 MB, so large files are dropped. Nothing
// in this code base deletes vault files except an explicit, confirmed Delete in the UI.
//
// Classification (so real losses are never buried under noise):
//   lost    - absent at the first scan after a NEW machine boot (= sandbox reset). Shown to the
//             user, restorable from the local backup. Never auto-removed.
//   deleted - disappeared while the server was running on the same boot (removed on purpose by a
//             script / tool / shell). Not a loss. Kept as history for 14 days, then pruned.
// Every event is appended to .vault/events.jsonl for diagnosis.
// ---------------------------------------------------------------------------
const VAULT_DIR = path.join(__dirname, '.vault');
const VAULT_MANIFEST = path.join(VAULT_DIR, 'manifest.json');
const VAULT_EVENTS = path.join(VAULT_DIR, 'events.jsonl');
const DELETED_KEEP_MS = 14 * 24 * 3600 * 1000;
const SNAPSHOT_SURVIVE_BYTES = 128 * 1024 * 1024; // what the cloud workspace keeps through a reset (approx.)
let vaultManifest = { version: 2, files: {}, updatedMs: 0, bootId: null, resets: [], tombstones: {}, createdMs: Date.now() };
const TOMBSTONE_MAX = 20000;
// Tombstones remember paths that were removed ON PURPOSE (user delete, rename/move away, forget,
// tool deletions) so an automatic restore from the user's backup never resurrects them.
function vaultTombstone(rel, why) {
  vaultManifest.tombstones ||= {};
  vaultManifest.tombstones[rel] = { ms: Date.now(), why };
  const keys = Object.keys(vaultManifest.tombstones);
  if (keys.length > TOMBSTONE_MAX) {
    keys.sort((a, b) => vaultManifest.tombstones[a].ms - vaultManifest.tombstones[b].ms);
    for (const k of keys.slice(0, keys.length - TOMBSTONE_MAX)) delete vaultManifest.tombstones[k];
  }
}
async function vaultUntombstone(relPrefix) {
  let changed = false;
  for (const k of Object.keys(vaultManifest.tombstones || {})) {
    if (k === relPrefix || k.startsWith(relPrefix + '/')) { delete vaultManifest.tombstones[k]; changed = true; }
  }
  if (changed) await saveVaultManifest();
}
let vaultScanRunning = null;
let vaultFirstScanThisBoot = true;
let vaultNewBoot = false;
const BOOT_ID = (() => { try { return fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); } catch { return `start-${Date.now()}`; } })();

async function vaultEvent(ev) {
  try {
    await fsp.mkdir(VAULT_DIR, { recursive: true });
    await fsp.appendFile(VAULT_EVENTS, JSON.stringify({ t: new Date().toISOString(), ...ev }) + '\n');
  } catch {}
}

async function loadVaultManifest() {
  try {
    const m = JSON.parse(await fsp.readFile(VAULT_MANIFEST, 'utf8'));
    if (m && m.files) vaultManifest = { resets: [], tombstones: {}, createdMs: m.updatedMs || Date.now(), ...m, version: 2 };
  } catch {}
  // v1 manifests stored only `missing`; those entries were losses we could not classify -> treat as lost.
  for (const info of Object.values(vaultManifest.files)) {
    if (info.missing && !info.state) info.state = 'lost';
  }
  vaultNewBoot = vaultManifest.bootId !== BOOT_ID;
  await vaultEvent({ ev: 'server-start', bootId: BOOT_ID, previousBootId: vaultManifest.bootId || null, newBoot: vaultNewBoot });
}

async function saveVaultManifest() {
  vaultManifest.updatedMs = Date.now();
  await fsp.mkdir(VAULT_DIR, { recursive: true });
  const tmp = VAULT_MANIFEST + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(vaultManifest));
  await fsp.rename(tmp, VAULT_MANIFEST);
}

// Returns false if any directory could not be read (then nothing is marked missing - a read error
// must never look like a lost file).
async function walkAllFiles(absDir, out) {
  let entries;
  try { entries = await fsp.readdir(absDir, { withFileTypes: true }); }
  catch (e) { return e.code === 'ENOENT' && absDir !== STORAGE_ROOT; }
  let ok = true;
  for (const e of entries) {
    if (isHiddenUploadEntry(e.name)) continue;
    const full = path.join(absDir, e.name);
    if (e.isDirectory()) ok = (await walkAllFiles(full, out)) && ok;
    else if (e.isFile()) out.push(full);
  }
  return ok;
}

async function scanVault() {
  if (vaultScanRunning) return vaultScanRunning;
  vaultScanRunning = (async () => {
    const files = [];
    const complete = await walkAllFiles(STORAGE_ROOT, files);
    const present = new Set();
    let changed = false;
    const now = Date.now();
    for (const abs of files) {
      const rel = toPosixRel(abs);
      const st = await fsp.stat(abs).catch(() => null);
      if (!st) continue;
      present.add(rel);
      if (vaultManifest.tombstones?.[rel]) { delete vaultManifest.tombstones[rel]; changed = true; }
      const prev = vaultManifest.files[rel];
      if (!prev || prev.size !== st.size || Math.round(prev.mtimeMs) !== Math.round(st.mtimeMs) || prev.missing) {
        const sameContent = prev && prev.size === st.size;
        vaultManifest.files[rel] = {
          size: st.size, mtimeMs: Math.round(st.mtimeMs), addedMs: prev?.addedMs || now,
          ...(sameContent && prev.backedUpSize === st.size ? { backedUpSize: prev.backedUpSize, backedUpMs: prev.backedUpMs } : {}),
        };
        if (prev?.missing) await vaultEvent({ ev: 'reappeared', path: rel, size: st.size });
        changed = true;
      }
    }
    const known = Object.keys(vaultManifest.files).length;
    const looksUnmounted = present.size === 0 && known > 5;
    if (!complete || looksUnmounted) {
      if (looksUnmounted || !complete) await vaultEvent({ ev: 'scan-skipped', reason: looksUnmounted ? 'storage empty/unmounted' : 'unreadable directory', present: present.size, known });
    } else {
      const lostNow = [], deletedNow = [];
      for (const [rel, info] of Object.entries(vaultManifest.files)) {
        if (present.has(rel) || info.missing) continue;
        info.missing = true; info.missingSinceMs = now;
        // First scan after a new boot = the sandbox was rebuilt from a snapshot -> genuine loss.
        info.state = (vaultFirstScanThisBoot && vaultNewBoot) ? 'lost' : 'deleted';
        (info.state === 'lost' ? lostNow : deletedNow).push({ path: rel, size: info.size, backedUp: info.backedUpSize === info.size });
        changed = true;
      }
      if (lostNow.length) {
        const bytes = lostNow.reduce((a, f) => a + f.size, 0);
        vaultManifest.resets = [...(vaultManifest.resets || []), { atMs: now, bootId: BOOT_ID, lostCount: lostNow.length, lostBytes: bytes, inBackup: lostNow.filter((f) => f.backedUp).length }].slice(-20);
        await vaultEvent({ ev: 'reset-detected', bootId: BOOT_ID, lostCount: lostNow.length, lostBytes: bytes, files: lostNow });
        console.log(`  ⚠ Cloud sandbox reset detected: ${lostNow.length} file(s), ${(bytes / 1048576).toFixed(0)} MB were not kept by the workspace snapshot.`);
      }
      if (deletedNow.length) await vaultEvent({ ev: 'deleted-while-running', count: deletedNow.length, files: deletedNow.map((f) => f.path) });
      // prune old "deleted" history (never prune "lost")
      for (const [rel, info] of Object.entries(vaultManifest.files)) {
        if (info.state === 'deleted' && now - (info.missingSinceMs || now) > DELETED_KEEP_MS) { delete vaultManifest.files[rel]; vaultTombstone(rel, 'tool-delete'); changed = true; }
      }
      if (vaultFirstScanThisBoot) {
        vaultFirstScanThisBoot = false;
        if (vaultManifest.bootId !== BOOT_ID) { vaultManifest.bootId = BOOT_ID; changed = true; }
      }
    }
    if (changed) await saveVaultManifest();
    return present;
  })().finally(() => { vaultScanRunning = null; });
  return vaultScanRunning;
}

// Called when the USER deletes / renames / moves something, so those are not reported as "missing".
async function vaultForget(relPrefixes, why = 'user-delete') {
  let changed = false;
  for (const raw of relPrefixes) {
    const pre = String(raw || '').replace(/^\/+|\/+$/g, '');
    for (const rel of Object.keys(vaultManifest.files)) {
      if (rel === pre || rel.startsWith(pre + '/')) { delete vaultManifest.files[rel]; vaultTombstone(rel, why); changed = true; }
    }
  }
  if (changed) { await saveVaultManifest(); await vaultEvent({ ev: why, paths: relPrefixes }); }
}

async function vaultRename(fromRel, toRel) {
  const a = fromRel.replace(/^\/+|\/+$/g, ''); const b = toRel.replace(/^\/+|\/+$/g, '');
  let changed = false;
  for (const rel of Object.keys(vaultManifest.files)) {
    if (rel === a || rel.startsWith(a + '/')) {
      vaultManifest.files[b + rel.slice(a.length)] = vaultManifest.files[rel];
      delete vaultManifest.files[rel]; vaultTombstone(rel, 'renamed'); changed = true;
    }
  }
  if (changed) await saveVaultManifest();
}

// The browser backup reports which files it has safely copied to the user's computer.
async function vaultMarkBackedUp(items) {
  let changed = false; const now = Date.now();
  for (const it of items) {
    const info = vaultManifest.files[it?.path];
    if (info && !info.missing && Number(it.size) === info.size && info.backedUpSize !== info.size) {
      info.backedUpSize = info.size; info.backedUpMs = now; changed = true;
    }
  }
  if (changed) await saveVaultManifest();
  return changed;
}

async function handleVaultStatus(res) {
  await scanVault();
  const all = Object.entries(vaultManifest.files)
    .map(([p, i]) => ({
      path: p, size: i.size, mtimeMs: i.mtimeMs,
      state: i.missing ? (i.state || 'lost') : 'present',
      missing: !!i.missing && (i.state || 'lost') === 'lost', // `missing` = lost in a reset (what the UI shows)
      missingSinceMs: i.missingSinceMs || null,
      backedUp: !i.missing && i.backedUpSize === i.size,
    }))
    .sort((x, y) => x.path.localeCompare(y.path));
  const list = all.filter((f) => f.state !== 'deleted');
  const presentList = list.filter((f) => f.state === 'present');
  const missing = list.filter((f) => f.missing);
  const atRisk = presentList.filter((f) => !f.backedUp);
  const presentBytes = presentList.reduce((a, f) => a + f.size, 0);
  return sendJson(res, 200, {
    files: list,
    presentCount: presentList.length,
    presentBytes,
    missingCount: missing.length,
    missingBytes: missing.reduce((a, f) => a + f.size, 0),
    deletedRecently: all.filter((f) => f.state === 'deleted').length,
    deletedPaths: all.filter((f) => f.state === 'deleted').map((f) => f.path),
    notBackedUpCount: atRisk.length,
    notBackedUpBytes: atRisk.reduce((a, f) => a + f.size, 0),
    snapshotSurviveBytes: SNAPSHOT_SURVIVE_BYTES,
    exceedsSnapshot: presentBytes > SNAPSHOT_SURVIVE_BYTES,
    resets: vaultManifest.resets || [],
    tombstones: vaultManifest.tombstones || {},
    manifestCreatedMs: vaultManifest.createdMs || null,
    bootId: BOOT_ID,
    manifestUpdatedMs: vaultManifest.updatedMs,
  });
}

async function handleStreamingPutUpload(req, res, urlObj) {
  const dirParam = urlObj.searchParams.get('dir') || '';
  const rawName = urlObj.searchParams.get('name') || '';
  const conflictMode = urlObj.searchParams.get('conflict') || 'rename';

  if (!rawName) return sendJson(res, 400, { error: 'Missing file name parameter' });

  const normalizedSegments = rawName
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .map(sanitizeSegment);

  if (normalizedSegments.length === 0) return sendJson(res, 400, { error: 'Invalid file name' });

  const baseDirAbs = safeResolve(dirParam);
  const subFolders = normalizedSegments.slice(0, -1);
  const leafName = normalizedSegments[normalizedSegments.length - 1];
  const targetDirAbs = safeResolve(path.posix.join(toPosixRel(baseDirAbs), ...subFolders));

  await fsp.mkdir(targetDirAbs, { recursive: true });

  const finalPath = conflictMode === 'overwrite'
    ? path.join(targetDirAbs, leafName)
    : await uniqueDestPath(targetDirAbs, leafName);

  const tempPath = path.join(targetDirAbs, `.uploading-${crypto.randomUUID()}-${leafName}`);
  let completed = false;
  const writeStream = fs.createWriteStream(tempPath);

  const cleanupTemp = async () => {
    if (!completed) {
      try { await fsp.unlink(tempPath); } catch {}
    }
  };

  req.on('aborted', () => {
    writeStream.destroy();
    cleanupTemp();
  });

  try {
    await new Promise((resolve, reject) => {
      req.on('error', reject);
      writeStream.on('error', reject);
      writeStream.on('finish', resolve);
      req.pipe(writeStream);
    });

    if (req.aborted || !req.complete) {
      await cleanupTemp();
      return;
    }

    if (conflictMode === 'overwrite') await moveToTrash(finalPath, 'overwritten');
    await fsp.rename(tempPath, finalPath);
    completed = true;
    const item = await buildItemInfo(finalPath);
    return sendJson(res, 201, { ok: true, item });
  } catch (err) {
    await cleanupTemp();
    if (!res.headersSent) {
      return sendJson(res, 500, { error: err.message || 'Upload failed' });
    }
  }
}

// Serve Style Library HTML cards with local GSAP + auto-scaling interactive preview harness
async function serveStyleLibraryPreview(req, res, pathname) {
  const rel = pathname
    .slice('/herk-style-lib/'.length)
    .split('/')
    .filter(Boolean)
    .map((s) => decodeURIComponent(s))
    .join('/');
  const abs = safeResolveUnder(STYLE_LIB_ROOT, rel);
  const stat = await fsp.stat(abs).catch(() => null);
  if (!stat || !stat.isFile()) {
    return sendJson(res, 404, { error: 'Card asset not found' });
  }

  const ext = path.extname(abs).toLowerCase();
  if (ext === '.html') {
    let html = await fsp.readFile(abs, 'utf8');
    // Localize GSAP so preview works offline and inside sandboxed previews
    html = html.replace(
      /https:\/\/cdn\.jsdelivr\.net\/npm\/gsap@[^"']+\/gsap\.min\.js/g,
      '/vendor/gsap.min.js'
    );
    // When cookies are unavailable (embedded preview), carry the session token
    // from the iframe URL onto the card's local sub-resources (tokens.css etc.).
    let previewToken = '';
    try {
      previewToken = new URL(req.url || '/', 'http://localhost').searchParams.get('_st') || '';
    } catch {}
    if (previewToken) {
      const addToken = (rawUrl) => {
        if (!rawUrl || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(rawUrl)) return rawUrl;
        const hashIdx = rawUrl.indexOf('#');
        const hash = hashIdx >= 0 ? rawUrl.slice(hashIdx) : '';
        const base = hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
        if (/[?&]_st=/.test(base)) return rawUrl;
        return `${base}${base.includes('?') ? '&' : '?'}_st=${encodeURIComponent(previewToken)}${hash}`;
      };
      html = html.replace(/\b(href|src)(\s*=\s*["'])([^"']+)(["'])/gi, (m, attr, eq, url, quote) => `${attr}${eq}${addToken(url)}${quote}`);
    }

    const previewHarness = `
<style>
  html, body {
    width: 100%; height: 100%; margin: 0; overflow: hidden;
    background-color: #11141a;
    background-image:
      linear-gradient(45deg, #181c24 25%, transparent 25%),
      linear-gradient(-45deg, #181c24 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #181c24 75%),
      linear-gradient(-45deg, transparent 75%, #181c24 75%);
    background-size: 24px 24px;
    background-position: 0 0, 0 12px, 12px -12px, -12px 0;
  }
  #__hf_stage_wrap {
    position: absolute; top: 50%; left: 50%;
    width: 1920px; height: 1080px;
    transform-origin: center center;
    box-shadow: 0 12px 40px rgba(0,0,0,0.45);
  }
  #__hf_hud {
    position: fixed; bottom: 8px; right: 10px; z-index: 99999;
    display: flex; gap: 6px; align-items: center;
    background: rgba(15, 23, 42, 0.82); color: #f8fafc;
    padding: 4px 10px; border-radius: 6px; font: 500 11px/1 system-ui, sans-serif;
    border: 1px solid rgba(255,255,255,0.14);
  }
  #__hf_hud button {
    background: #2563eb; color: #fff; border: none; border-radius: 4px;
    padding: 3px 8px; font: inherit; cursor: pointer;
  }
</style>
<script>
  window.addEventListener('DOMContentLoaded', () => {
    const comp = document.querySelector('[data-composition-id]');
    if (comp && comp.parentElement === document.body) {
      const wrap = document.createElement('div');
      wrap.id = '__hf_stage_wrap';
      document.body.insertBefore(wrap, comp);
      wrap.appendChild(comp);
      const fit = () => {
        const s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
        wrap.style.transform = 'translate(-50%, -50%) scale(' + s + ')';
      };
      window.addEventListener('resize', fit);
      fit();
    }
    const tls = Object.values(window.__timelines || {});
    const tl = tls[0];
    if (tl) {
      tl.repeat(-1).repeatDelay(0.6).play(0);
      const hud = document.createElement('div');
      hud.id = '__hf_hud';
      hud.innerHTML = '<span>1920×1080 Live GSAP</span><button type="button">Replay</button>';
      hud.querySelector('button').onclick = () => tl.play(0);
      document.body.appendChild(hud);
    }
  });
</script>`;

    html = html.includes('</body>')
      ? html.replace('</body>', `${previewHarness}\n</body>`)
      : html + previewHarness;

    const buf = Buffer.from(html, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': buf.length,
      'Cache-Control': 'no-cache',
    });
    return res.end(buf);
  }

  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(abs).pipe(res);
}

// Execute Herk Edit Kit skills & scripts directly against Vault files
async function handleRunHerkSkill(req, res) {
  const body = await readJsonBody(req);
  const action = body.action || '';
  const timestampSlug = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

  if (action === 'kit-doctor') {
    const [testRes, syncRes, ffRes] = await Promise.all([
      runCommand('node', ['--test', ...fs.readdirSync(path.join(HERK_ROOT, 'tests')).filter(f => f.endsWith('.mjs')).map(f => path.join(HERK_ROOT, 'tests', f))], { cwd: HERK_ROOT }),
      runCommand('node', ['scripts/sync-codex-skills.mjs', '--check'], { cwd: HERK_ROOT }),
      runCommand('ffmpeg', ['-version']),
    ]);
    const ffLine = (ffRes.stdout || '').split('\n')[0] || 'ffmpeg ok';
    const combinedLog = [
      `Node Runtime : ${process.version}`,
      `FFmpeg       : ${ffLine}`,
      `Skills Sync  : ${syncRes.code === 0 ? 'OK (.claude/skills == .agents/skills)' : syncRes.stderr}`,
      '',
      '--- Herk Edit Kit Test Suite ---',
      testRes.stdout.trim(),
    ].join('\n');

    return sendJson(res, 200, {
      ok: testRes.code === 0 && syncRes.code === 0,
      action,
      log: combinedLog,
      outputFolder: null,
      createdFiles: [],
    });
  }

  if (action === 'cut-silences') {
    const videoRel = (body.videoPath || '').trim();
    let transcriptRel = (body.transcriptPath || '').trim();
    const gap = Number(body.gap || 0.55);
    const headPad = Number(body.headPad || 0.22);
    const tailPad = Number(body.tailPad || 0.34);
    const applyRender = body.apply !== false;

    const outRelDir = body.outDir
      ? body.outDir.trim()
      : `Herk Outputs/cut-silences-${timestampSlug}`;
    const outAbsDir = safeResolve(outRelDir);
    await fsp.mkdir(outAbsDir, { recursive: true });

    let transcriptAbs;
    let autoNote = '';

    if (transcriptRel) {
      transcriptAbs = safeResolve(transcriptRel);
    } else if (videoRel) {
      const videoAbs = safeResolve(videoRel);
      const stem = path.basename(videoAbs, path.extname(videoAbs));
      transcriptAbs = path.join(outAbsDir, `${stem}.auto-transcript.json`);
      const generated = await generateSpeechIslandTranscript(videoAbs, transcriptAbs);
      autoNote = `[Local FFmpeg SilenceDetect] Generated ${generated.words.length} speech phrases (${generated.audio_duration_secs}s) -> ${path.basename(transcriptAbs)}\n\n`;
    } else {
      // Fallback to built-in sample fixture
      transcriptAbs = safeResolve('Herk Edit Kit/Sample Fixtures/source.json');
    }

    const scriptPath = path.join(SKILLS_ROOT, 'cut-silences', 'scripts', 'cut-silences.mjs');
    const cliArgs = [
      scriptPath,
      transcriptAbs,
      '--out-dir', outAbsDir,
      '--gap', String(gap),
      '--head-pad', String(headPad),
      '--tail-pad', String(tailPad),
    ];

    if (videoRel) {
      cliArgs.push('--video', safeResolve(videoRel));
      if (applyRender) cliArgs.push('--apply');
    }

    const runRes = await runCommand('node', cliArgs, { cwd: HERK_ROOT });
    const filesNow = await fsp.readdir(outAbsDir);
    const created = [];
    for (const f of filesNow) {
      created.push(await buildItemInfo(path.join(outAbsDir, f)));
    }

    return sendJson(res, 200, {
      ok: runRes.code === 0,
      action,
      log: autoNote + (runRes.stdout + '\n' + runRes.stderr).trim(),
      outputFolder: toPosixRel(outAbsDir),
      createdFiles: created,
    });
  }

  if (action === 'find-mistakes') {
    const transcriptRel = (body.transcriptPath || 'Herk Edit Kit/Sample Fixtures/source.json').trim();
    const transcriptAbs = safeResolve(transcriptRel);
    const outRelDir = body.outDir
      ? body.outDir.trim()
      : `Herk Outputs/cut-mistakes-${timestampSlug}`;
    const outAbsDir = safeResolve(outRelDir);
    await fsp.mkdir(outAbsDir, { recursive: true });

    const scriptPath = path.join(SKILLS_ROOT, 'cut-mistakes', 'scripts', 'find-cut-candidates.mjs');
    const runRes = await runCommand('node', [scriptPath, transcriptAbs, '--out-dir', outAbsDir], { cwd: HERK_ROOT });

    const filesNow = await fsp.readdir(outAbsDir);
    const created = [];
    let markdownReport = '';
    for (const f of filesNow) {
      const full = path.join(outAbsDir, f);
      created.push(await buildItemInfo(full));
      if (f.endsWith('.md')) {
        markdownReport = await fsp.readFile(full, 'utf8').catch(() => '');
      }
    }

    return sendJson(res, 200, {
      ok: runRes.code === 0,
      action,
      log: ((runRes.stdout + '\n' + runRes.stderr).trim() + (markdownReport ? `\n\n--- Candidate Review Proposal ---\n${markdownReport}` : '')).trim(),
      outputFolder: toPosixRel(outAbsDir),
      createdFiles: created,
    });
  }

  if (action === 'apply-mistakes') {
    const transcriptRel = (body.transcriptPath || 'Herk Edit Kit/Sample Fixtures/source.json').trim();
    const cutsRel = (body.cutsPath || 'Herk Edit Kit/Sample Fixtures/approved-cuts.json').trim();
    const videoRel = (body.videoPath || '').trim();
    const outRelDir = body.outDir
      ? body.outDir.trim()
      : `Herk Outputs/mistakes-applied-${timestampSlug}`;
    const outAbsDir = safeResolve(outRelDir);
    await fsp.mkdir(outAbsDir, { recursive: true });

    const scriptPath = path.join(SKILLS_ROOT, 'cut-mistakes', 'scripts', 'apply-cuts.mjs');
    const cliArgs = [
      scriptPath,
      safeResolve(transcriptRel),
      '--cuts', safeResolve(cutsRel),
      '--out-dir', outAbsDir,
    ];
    if (videoRel) {
      cliArgs.push('--video', safeResolve(videoRel), '--apply');
    }

    const runRes = await runCommand('node', cliArgs, { cwd: HERK_ROOT });
    const filesNow = await fsp.readdir(outAbsDir);
    const created = [];
    for (const f of filesNow) {
      created.push(await buildItemInfo(path.join(outAbsDir, f)));
    }

    return sendJson(res, 200, {
      ok: runRes.code === 0,
      action,
      log: (runRes.stdout + '\n' + runRes.stderr).trim(),
      outputFolder: toPosixRel(outAbsDir),
      createdFiles: created,
    });
  }

  if (action === 'analyze-reference') {
    const videoRel = (body.videoPath || 'Herk Edit Kit/Showcase Reels/youtube-showreel.mp4').trim();
    const fps = Number(body.fps || 4);
    const bpm = Number(body.bpm || 129);
    const outRelDir = `Herk Outputs/reference-analysis-${timestampSlug}`;
    const outAbsDir = safeResolve(outRelDir);
    await fsp.mkdir(outAbsDir, { recursive: true });

    const scriptPath = path.join(SKILLS_ROOT, 'motion-showreel', 'scripts', 'analyze-reference.mjs');
    const cliArgs = [scriptPath, safeResolve(videoRel), outAbsDir, '--fps', String(fps)];
    if (bpm > 0) cliArgs.push('--bpm', String(bpm));

    const runRes = await runCommand('node', cliArgs, { cwd: HERK_ROOT });
    const filesNow = await fsp.readdir(outAbsDir);
    const created = [];
    let reportTxt = '';
    for (const f of filesNow) {
      const full = path.join(outAbsDir, f);
      created.push(await buildItemInfo(full));
      if (f === 'report.txt') {
        reportTxt = await fsp.readFile(full, 'utf8').catch(() => '');
      }
    }

    return sendJson(res, 200, {
      ok: runRes.code === 0,
      action,
      log: ((runRes.stdout + '\n' + runRes.stderr).trim() + (reportTxt ? `\n\n--- Measured Report ---\n${reportTxt.slice(0, 4000)}` : '')).trim(),
      outputFolder: toPosixRel(outAbsDir),
      createdFiles: created,
    });
  }

  if (action === 'music-grid') {
    const audioRel = (body.audioPath || 'Audio Tracks/Warm-Intro-Chord.wav').trim();
    const bpm = Number(body.bpm || 128);
    const outRelDir = `Herk Outputs/music-grid-${timestampSlug}`;
    const outAbsDir = safeResolve(outRelDir);
    await fsp.mkdir(outAbsDir, { recursive: true });
    const jsonOut = path.join(outAbsDir, 'music-grid.json');

    const scriptPath = path.join(SKILLS_ROOT, 'motion-showreel', 'scripts', 'music-grid.mjs');
    const runRes = await runCommand(
      'node',
      [scriptPath, safeResolve(audioRel), '--bpm', String(bpm), '--json', jsonOut],
      { cwd: HERK_ROOT }
    );

    const filesNow = await fsp.readdir(outAbsDir);
    const created = [];
    for (const f of filesNow) {
      created.push(await buildItemInfo(path.join(outAbsDir, f)));
    }

    return sendJson(res, 200, {
      ok: runRes.code === 0,
      action,
      log: (runRes.stdout + '\n' + runRes.stderr).trim(),
      outputFolder: toPosixRel(outAbsDir),
      createdFiles: created,
    });
  }

  if (action === 'beatgrid') {
    const bpm = Number(body.bpm || 129);
    const fps = Number(body.fps || 60);
    const length = Number(body.length || 15);
    const chapters = (
      body.chapters ||
      '01 Physics:4, 02 Kinetic Type:8, 03 Grid:4, 04 Drop:4, 05 Lookdev:4, Flurry:4, 07 Fin:rest'
    ).trim();

    const scriptPath = path.join(SKILLS_ROOT, 'motion-showreel', 'scripts', 'beatgrid.mjs');
    const runRes = await runCommand(
      'node',
      [scriptPath, '--bpm', String(bpm), '--fps', String(fps), '--length', String(length), '--chapters', chapters],
      { cwd: HERK_ROOT }
    );

    const outRelDir = `Herk Outputs/beatgrid-${timestampSlug}`;
    const outAbsDir = safeResolve(outRelDir);
    await fsp.mkdir(outAbsDir, { recursive: true });
    const mdPath = path.join(outAbsDir, 'beat-sheet.txt');
    await fsp.writeFile(mdPath, runRes.stdout || '', 'utf8');

    return sendJson(res, 200, {
      ok: runRes.code === 0,
      action,
      log: (runRes.stdout + '\n' + runRes.stderr).trim(),
      outputFolder: toPosixRel(outAbsDir),
      createdFiles: [await buildItemInfo(mdPath)],
    });
  }

  if (action === 'extract-audio-data') {
    const mediaRel = (body.mediaPath || 'Audio Tracks/Warm-Intro-Chord.wav').trim();
    const fps = Number(body.fps || 30);
    const bands = Number(body.bands || 16);
    const outRelDir = `Herk Outputs/audio-reactive-${timestampSlug}`;
    const outAbsDir = safeResolve(outRelDir);
    await fsp.mkdir(outAbsDir, { recursive: true });
    const outJson = path.join(outAbsDir, 'audio-data.json');

    const scriptPath = path.join(SKILLS_ROOT, 'gsap', 'scripts', 'extract-audio-data.py');
    const runRes = await runCommand(
      'python3',
      [scriptPath, safeResolve(mediaRel), '--fps', String(fps), '--bands', String(bands), '-o', outJson],
      { cwd: HERK_ROOT }
    );

    const created = [];
    if (await fsp.stat(outJson).catch(() => null)) {
      created.push(await buildItemInfo(outJson));
    }

    return sendJson(res, 200, {
      ok: runRes.code === 0,
      action,
      log: (runRes.stdout + '\n' + runRes.stderr).trim() || `Extracted ${fps}fps, ${bands}-band FFT JSON -> ${toPosixRel(outJson)}`,
      outputFolder: toPosixRel(outAbsDir),
      createdFiles: created,
    });
  }

  if (action === 'new-video') {
    const baseSlug = sanitizeSegment(body.slug || `project-${timestampSlug}`)
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/^\d+-/, '') || `project-${timestampSlug}`;
    const parentAbs = safeResolve('Video Projects');
    await fsp.mkdir(parentAbs, { recursive: true });
    // Numbered project folders: 1-<slug>, 2-<slug>, ... — next free number, never overwrite
    const existingProjects = await fsp.readdir(parentAbs, { withFileTypes: true }).catch(() => []);
    let nextProjectNumber = 1;
    for (const entry of existingProjects) {
      const match = /^(\d+)-/.exec(entry.name);
      if (match) nextProjectNumber = Math.max(nextProjectNumber, Number(match[1]) + 1);
    }
    const projectsAbs = await uniqueDestPath(parentAbs, `${nextProjectNumber}-${baseSlug}`);
    const starterAbs = path.join(HERK_ROOT, 'examples', 'starter');
    await fsp.mkdir(projectsAbs, { recursive: true });
    await fsp.cp(starterAbs, projectsAbs, { recursive: true, force: false, errorOnExist: false });
    await fsp.mkdir(path.join(projectsAbs, 'assets'), { recursive: true });
    await fsp.mkdir(path.join(projectsAbs, 'compositions'), { recursive: true });
    await fsp.mkdir(path.join(projectsAbs, 'renders'), { recursive: true });

    const filesNow = await fsp.readdir(projectsAbs);
    const created = [];
    for (const f of filesNow) {
      created.push(await buildItemInfo(path.join(projectsAbs, f)));
    }

    return sendJson(res, 200, {
      ok: true,
      action,
      log: `Scaffolded numbered HyperFrames project at Vault/${toPosixRel(projectsAbs)} with DESIGN.md, hyperframes.json, index.html, assets/, compositions/, and renders/. Save the verified final video to Vault/<N>-<slug>/final.mp4 (next free number at the vault root).`,
      outputFolder: toPosixRel(projectsAbs),
      createdFiles: created,
    });
  }

  return sendJson(res, 400, { error: `Unknown skill action: ${action}` });
}

function getNetworkUrls(port) {
  const urls = [`http://localhost:${port}`];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const iface of list || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        urls.push(`http://${iface.address}:${port}`);
      }
    }
  }
  return urls;
}

async function getUiBuild() {
  let latest = 0;
  for (const f of ['index.html', 'app.js', 'styles.css', 'backup.js']) {
    try { latest = Math.max(latest, (await fsp.stat(path.join(PUBLIC_ROOT, f))).mtimeMs); } catch {}
  }
  return Math.floor(latest).toString(36);
}

// ============================================================================
// Chat Memory (project JSON file <-> Supabase public.chat_memory)
// ----------------------------------------------------------------------------
// The AI saves every session's chat history in the vault file
//   storage/Chat Memory/chat-history.json
// (the "project" copy, readable by the AI and visible in the Explorer).
// The webapp's "Sync Memory" button uploads that JSON into the signed-in user's
// row of public.chat_memory (RLS own-row); "Download Memory" pulls it back and
// rewrites the same JSON file so the AI can load it as memory in a new session.
// ============================================================================
const CHAT_MEMORY_DIRNAME = 'Chat Memory';
const CHAT_MEMORY_FILENAME = 'chat-history.json';
const CHAT_MEMORY_REL = `${CHAT_MEMORY_DIRNAME}/${CHAT_MEMORY_FILENAME}`;
const CHAT_MEMORY_MAX_SESSIONS = 500;
const CHAT_MEMORY_MAX_MESSAGES_PER_SESSION = 2000;
const CHAT_MEMORY_MAX_CONTENT = 200000;
const CHAT_MEMORY_MIGRATION_HINT =
  'The chat_memory table is not set up in Supabase yet. Apply supabase/migrations/20261230000001_chat_memory.sql (for example: SUPABASE_ACCESS_TOKEN=... node supabase/apply-migrations.mjs jbfykzhlhvcmtwijpgbz), then try again.';

function memoryAbsPath() {
  return safeResolve(CHAT_MEMORY_REL);
}

function clampText(value, max) {
  const s = typeof value === 'string' ? value : (value == null ? '' : String(value));
  return s.length > max ? s.slice(0, max) : s;
}

function normalizeIsoTime(value, fallback = '') {
  if (!value) return fallback;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
}

// Validates and cleans chat-history.json into the canonical schema stored in Supabase.
function normalizeChatMemory(raw, { now = new Date().toISOString() } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    const e = new Error('Chat memory must be a JSON object with a "sessions" array');
    e.statusCode = 400;
    throw e;
  }
  if (!Array.isArray(raw.sessions)) {
    const e = new Error('Chat memory JSON must contain a "sessions" array');
    e.statusCode = 400;
    throw e;
  }
  if (raw.sessions.length > CHAT_MEMORY_MAX_SESSIONS) {
    const e = new Error(`Chat memory has too many sessions (max ${CHAT_MEMORY_MAX_SESSIONS})`);
    e.statusCode = 400;
    throw e;
  }

  const sessions = [];
  for (const item of raw.sessions) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const startedAt = normalizeIsoTime(item.startedAt, now);
    const updatedAt = normalizeIsoTime(item.updatedAt, startedAt);
    const messages = [];
    for (const m of Array.isArray(item.messages) ? item.messages : []) {
      if (!m || typeof m !== 'object' || Array.isArray(m)) continue;
      const content = clampText(m.content, CHAT_MEMORY_MAX_CONTENT);
      if (!content.trim()) continue;
      const role = m.role === 'assistant' || m.role === 'system' ? m.role : 'user';
      messages.push({ role, content, at: normalizeIsoTime(m.at, startedAt) });
    }
    sessions.push({
      id: clampText(item.id || `session-${sessions.length + 1}`, 120),
      title: clampText(item.title || 'Untitled session', 200),
      project: clampText(item.project || '', 300),
      startedAt,
      updatedAt,
      usePreviousMemory: item.usePreviousMemory !== false,
      summary: clampText(item.summary || '', 20000),
      messages: messages.slice(-CHAT_MEMORY_MAX_MESSAGES_PER_SESSION),
    });
  }

  let updatedAt = normalizeIsoTime(raw.updatedAt, '');
  for (const s of sessions) if (!updatedAt || s.updatedAt > updatedAt) updatedAt = s.updatedAt;
  if (!updatedAt) updatedAt = now;
  return { version: 1, updatedAt, sessions };
}

function summarizeChatMemory(doc) {
  return {
    sessionCount: doc.sessions.length,
    messageCount: doc.sessions.reduce((a, s) => a + s.messages.length, 0),
    updatedAt: doc.updatedAt,
    sessions: doc.sessions.map((s) => ({
      id: s.id,
      title: s.title,
      project: s.project,
      startedAt: s.startedAt,
      updatedAt: s.updatedAt,
      usePreviousMemory: s.usePreviousMemory,
      messageCount: s.messages.length,
    })),
  };
}

async function readChatMemoryFile() {
  const abs = memoryAbsPath();
  const st = await fsp.stat(abs).catch(() => null);
  if (!st || !st.isFile()) return null;
  return { abs, size: st.size, mtimeMs: st.mtimeMs, raw: await fsp.readFile(abs, 'utf8') };
}

async function readChatMemorySummary() {
  const file = await readChatMemoryFile();
  if (!file) return { exists: false, path: CHAT_MEMORY_REL };
  try {
    const doc = normalizeChatMemory(JSON.parse(file.raw));
    return { exists: true, path: CHAT_MEMORY_REL, size: file.size, mtimeMs: file.mtimeMs, ...summarizeChatMemory(doc) };
  } catch (err) {
    return { exists: true, path: CHAT_MEMORY_REL, size: file.size, mtimeMs: file.mtimeMs, error: err.message || 'Invalid JSON' };
  }
}

// Writes the JSON file; an older copy is moved to the Recycle Bin, never overwritten in place.
async function writeChatMemoryFile(doc) {
  const abs = memoryAbsPath();
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  const body = JSON.stringify(doc, null, 2) + '\n';
  const tmp = `${abs}.tmp-${crypto.randomBytes(4).toString('hex')}`;
  await fsp.writeFile(tmp, body, 'utf8');
  let trashed = null;
  if (await fsp.stat(abs).catch(() => null)) trashed = await moveToTrash(abs, 'overwritten');
  await fsp.rename(tmp, abs);
  await scanVault().catch(() => {});
  return { abs, bytes: Buffer.byteLength(body), trashed: trashed ? trashed.id : null };
}

async function chatMemorySupabase(req, pathname, { method = 'GET', body, headers = {} } = {}) {
  const backend = authCore.AUTH_BACKEND;
  const finalHeaders = {
    apikey: backend.publishableKey,
    Authorization: `Bearer ${req.auth.session.accessToken}`,
    ...headers,
  };
  if (body !== undefined) finalHeaders['Content-Type'] = 'application/json';
  const res = await fetch(`${backend.supabaseUrl.replace(/\/+$/, '')}${pathname}`, {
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

function chatMemorySupabaseError(r) {
  const d = r && r.data && typeof r.data === 'object' ? r.data : {};
  const code = String(d.code || '');
  const msg = String(d.message || d.error || '');
  if (
    r && (r.status === 404 || r.status === 406) ||
    code === 'PGRST205' || code === '42P01' ||
    (/chat_memory/i.test(msg) && /does not exist|schema cache|could not find/i.test(msg))
  ) {
    return { statusCode: 503, error: CHAT_MEMORY_MIGRATION_HINT, code: 'MEMORY_TABLE_MISSING' };
  }
  if (r && (r.status === 401 || r.status === 403)) {
    return { statusCode: 502, error: 'Supabase rejected the memory request. Sign in again and retry.', code: 'MEMORY_UNAUTHORIZED' };
  }
  return {
    statusCode: 502,
    error: `Could not reach Supabase memory storage${msg ? `: ${msg}` : '.'}`,
    code: 'MEMORY_BACKEND_ERROR',
  };
}

async function handleChatMemoryStatus(req, res) {
  const local = await readChatMemorySummary();
  let remote = null;
  let remoteError = null;
  try {
    const r = await chatMemorySupabase(
      req,
      `/rest/v1/chat_memory?user_id=eq.${encodeURIComponent(req.auth.user.id)}&select=session_count,message_count,source_path,created_at,updated_at`
    );
    if (r.ok) {
      const row = Array.isArray(r.data) ? r.data[0] : null;
      remote = row
        ? {
            exists: true,
            sessionCount: row.session_count,
            messageCount: row.message_count,
            sourcePath: row.source_path,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          }
        : { exists: false };
    } else {
      remoteError = chatMemorySupabaseError(r);
    }
  } catch (err) {
    remoteError = { statusCode: 502, error: `Could not reach Supabase: ${err.message}`, code: 'MEMORY_BACKEND_ERROR' };
  }
  return sendJson(res, 200, {
    path: CHAT_MEMORY_REL,
    local,
    remote,
    remoteError: remoteError ? remoteError.error : null,
  });
}

async function handleChatMemorySync(req, res) {
  const body = await readJsonBody(req);
  let doc;
  if (body && body.document !== undefined) {
    doc = normalizeChatMemory(body.document);
  } else {
    const file = await readChatMemoryFile();
    if (!file) {
      return sendJson(res, 404, {
        error: `No chat history file found at ${CHAT_MEMORY_REL}. Ask the AI to save the session there first, then press Sync Memory again.`,
        code: 'MEMORY_FILE_MISSING',
      });
    }
    let parsed;
    try {
      parsed = JSON.parse(file.raw);
    } catch (err) {
      return sendJson(res, 400, { error: `${CHAT_MEMORY_REL} is not valid JSON: ${err.message}`, code: 'MEMORY_FILE_INVALID' });
    }
    doc = normalizeChatMemory(parsed);
  }

  const summary = summarizeChatMemory(doc);
  let r;
  try {
    r = await chatMemorySupabase(req, '/rest/v1/chat_memory?on_conflict=user_id', {
      method: 'POST',
      body: {
        user_id: req.auth.user.id,
        memory: doc,
        session_count: summary.sessionCount,
        message_count: summary.messageCount,
        source_path: CHAT_MEMORY_REL,
      },
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    });
  } catch (err) {
    return sendJson(res, 502, { error: `Could not reach Supabase: ${err.message}`, code: 'MEMORY_BACKEND_ERROR' });
  }
  if (!r.ok) {
    const e = chatMemorySupabaseError(r);
    return sendJson(res, e.statusCode, { error: e.error, code: e.code });
  }
  const row = Array.isArray(r.data) ? r.data[0] : r.data;
  logActivity(req.auth, 'memory.sync', { sessions: summary.sessionCount, messages: summary.messageCount });
  return sendJson(res, 200, {
    ok: true,
    path: CHAT_MEMORY_REL,
    sessionCount: summary.sessionCount,
    messageCount: summary.messageCount,
    updatedAt: summary.updatedAt,
    syncedAt: (row && row.updated_at) || new Date().toISOString(),
  });
}

async function handleChatMemoryDownload(req, res) {
  let r;
  try {
    r = await chatMemorySupabase(
      req,
      `/rest/v1/chat_memory?user_id=eq.${encodeURIComponent(req.auth.user.id)}&select=memory,session_count,message_count,source_path,updated_at`
    );
  } catch (err) {
    return sendJson(res, 502, { error: `Could not reach Supabase: ${err.message}`, code: 'MEMORY_BACKEND_ERROR' });
  }
  if (!r.ok) {
    const e = chatMemorySupabaseError(r);
    return sendJson(res, e.statusCode, { error: e.error, code: e.code });
  }
  const row = Array.isArray(r.data) ? r.data[0] : null;
  if (!row) {
    return sendJson(res, 404, {
      error: 'No chat memory has been synced to Supabase for this account yet. Press Sync Memory first.',
      code: 'MEMORY_NOT_SYNCED',
    });
  }
  let doc;
  try {
    doc = normalizeChatMemory(row.memory);
  } catch (err) {
    return sendJson(res, 502, { error: `Memory stored in Supabase is invalid: ${err.message}` });
  }
  const written = await writeChatMemoryFile(doc);
  const summary = summarizeChatMemory(doc);
  logActivity(req.auth, 'memory.download', { sessions: summary.sessionCount, messages: summary.messageCount });
  return sendJson(res, 200, {
    ok: true,
    path: CHAT_MEMORY_REL,
    sessionCount: summary.sessionCount,
    messageCount: summary.messageCount,
    updatedAt: summary.updatedAt,
    syncedAt: row.updated_at || null,
    previousVersionTrashed: Boolean(written.trashed),
  });
}

async function serveStaticAsset(req, res, pathname) {
  const cleanPath = pathname === '/' ? '/index.html' : pathname;
  const resolved = path.resolve(PUBLIC_ROOT, '.' + cleanPath);
  if (!resolved.startsWith(PUBLIC_ROOT + path.sep) && resolved !== PUBLIC_ROOT) {
    return sendJson(res, 403, { error: 'Forbidden' });
  }
  try {
    const stat = await fsp.stat(resolved);
    if (!stat.isFile()) throw new Error('Not a file');
    const ext = path.extname(resolved).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    if (ext === '.html') {
      // Stamp asset URLs with the current build so browsers can never run stale UI code
      const build = await getUiBuild();
      const html = (await fsp.readFile(resolved, 'utf8'))
        .replace(/(src|href)="\/(app\.js|styles\.css|backup\.js)"/g, `$1="/$2?v=${build}"`)
        .replace('</head>', `<meta name="ui-build" content="${build}" />\n</head>`);
      const buf = Buffer.from(html);
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': buf.length,
        'Cache-Control': 'no-store, max-age=0',
      });
      return res.end(req.method === 'HEAD' ? undefined : buf);
    }
    const noStore = ext === '.js' || ext === '.css';
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': stat.size,
      'Cache-Control': noStore ? 'no-store, max-age=0' : 'no-cache',
      'Last-Modified': stat.mtime.toUTCString(),
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(resolved).pipe(res);
  } catch {
    sendJson(res, 404, { error: 'Not found' });
  }
}

const server = http.createServer(async (req, res) => {
  setCommonHeaders(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  try {
    // ---- Public auth routes (sign-in / sign-up API + embedded login page) ----
    // These routes, the auth gate below and the login page itself are sealed in
    // auth-core.mjs and cannot be disabled through settings or the environment.
    if (await authCore.handlePublicAuthRoutes(req, res, urlObj)) return;

    // ---- Public app-shell assets (static UI code/fonts; never vault data) ----
    // These must load even when an embedded preview proxy strips cookies.
    if ((req.method === 'GET' || req.method === 'HEAD') && authCore.isPublicShellAsset(pathname)) {
      return await serveStaticAsset(req, res, pathname);
    }

    // ---- Auth gate: every route below requires a signed-in Supabase user ----
    const auth = await authCore.authorizeRequest(req, res, urlObj);
    if (!auth) return;
    req.auth = auth;

    // Signed-in account routes (Media Vid preferences sync)
    if (await authCore.handleAuthenticatedAuthRoutes(req, res, urlObj, auth)) return;

    // Chat Memory: project JSON file (storage/Chat Memory/chat-history.json) <-> Supabase chat_memory
    if (req.method === 'GET' && pathname === '/api/memory/status') {
      return await handleChatMemoryStatus(req, res);
    }
    if (req.method === 'POST' && pathname === '/api/memory/sync') {
      return await handleChatMemorySync(req, res);
    }
    if (req.method === 'POST' && pathname === '/api/memory/download') {
      return await handleChatMemoryDownload(req, res);
    }

    // Live Style Library card & tokens preview
    if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/herk-style-lib/')) {
      return await serveStyleLibraryPreview(req, res, pathname);
    }

    // Direct clean URL media/file streaming: /files/<encoded-path>
    if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/files/')) {
      const relDecoded = pathname
        .slice('/files/'.length)
        .split('/')
        .filter(Boolean)
        .map((seg) => decodeURIComponent(seg))
        .join('/');
      const abs = safeResolve(relDecoded);
      const forceDownload = urlObj.searchParams.get('download') === '1';
      return await streamMediaOrFile(req, res, abs, forceDownload);
    }

    // API: List all 15 installed Herk Edit Kit skills
    if (req.method === 'GET' && pathname === '/api/skills') {
      const entries = await fsp.readdir(SKILLS_ROOT, { withFileTypes: true }).catch(() => []);
      const skills = [];

      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const skillDir = path.join(SKILLS_ROOT, entry.name);
        const skillMdPath = path.join(skillDir, 'SKILL.md');
        const rawMd = await fsp.readFile(skillMdPath, 'utf8').catch(() => '');
        const parsed = parseFrontmatter(rawMd);
        const allFiles = await listSkillFiles(skillDir);
        const scripts = allFiles.filter((f) => f.startsWith('scripts/'));
        const references = allFiles.filter((f) => f !== 'SKILL.md' && !f.startsWith('scripts/'));
        const meta = SKILL_META[entry.name] || {
          group: 'Additional Skills',
          badge: 'Skill',
          order: 99,
          runnableTool: null,
        };

        skills.push({
          id: entry.name,
          name: parsed.name || entry.name,
          description: parsed.description,
          group: meta.group,
          badge: meta.badge,
          order: meta.order,
          runnableTool: meta.runnableTool,
          scriptCount: scripts.length,
          referenceCount: references.length,
          scripts,
          references,
          claudeCmd: `/${entry.name}`,
          codexCmd: `$${entry.name}`,
        });
      }

      skills.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

      let cardCount = 0;
      try {
        const reg = JSON.parse(await fsp.readFile(path.join(STYLE_LIB_ROOT, 'registry.json'), 'utf8'));
        cardCount = reg.cardCount || 0;
      } catch {}

      return sendJson(res, 200, {
        kitName: 'Herk Edit Kit',
        kitVersion: '2.0.0',
        repoUrl: 'https://github.com/nateherkai/herk-edit-kit',
        installedPaths: {
          claudeSkills: path.join(__dirname, '.claude', 'skills'),
          codexSkills: path.join(__dirname, '.agents', 'skills'),
          homeClaudeSkills: '/home/user/.claude/skills',
          homeCodexSkills: '/home/user/.agents/skills',
        },
        skillsCount: skills.length,
        styleCardsCount: cardCount,
        skills,
      });
    }

    // API: Read full SKILL.md or reference file inside a skill
    if (req.method === 'GET' && pathname === '/api/skills/detail') {
      const id = sanitizeSegment(urlObj.searchParams.get('id') || '');
      const relFile = urlObj.searchParams.get('file') || 'SKILL.md';
      const skillDir = safeResolveUnder(SKILLS_ROOT, id);
      const targetFile = safeResolveUnder(skillDir, relFile);
      const content = await fsp.readFile(targetFile, 'utf8');
      const allFiles = await listSkillFiles(skillDir);
      const parsed = relFile === 'SKILL.md' ? parseFrontmatter(content) : { body: content };

      return sendJson(res, 200, {
        id,
        file: relFile,
        raw: content,
        body: parsed.body || content,
        description: parsed.description || '',
        files: allFiles,
        meta: SKILL_META[id] || {},
      });
    }

    // API: Browse the 406 Style Library motion-graphics cards
    if (req.method === 'GET' && pathname === '/api/style-cards') {
      const regRaw = await fsp.readFile(path.join(STYLE_LIB_ROOT, 'registry.json'), 'utf8');
      const reg = JSON.parse(regRaw);
      const cards = [];

      for (const style of reg.styles || []) {
        const folder = style.folder || (style.id === 'vox-explainer' ? '01-vox-explainer' : '02-kallaway');
        for (const card of style.cards || []) {
          const cardFile = card.file || '';
          const previewUrl = `/herk-style-lib/${encodeURIComponent(folder)}/${cardFile.split('/').map(encodeURIComponent).join('/')}`;
          cards.push({
            id: card.id,
            name: card.name || card.id,
            styleId: style.id,
            styleName: style.name,
            styleFolder: folder,
            tier: card.tier,
            purpose: card.purpose || '',
            description: card.description || '',
            file: cardFile,
            slots: card.slots || [],
            previewUrl,
          });
        }
      }

      return sendJson(res, 200, {
        styleCount: reg.styleCount,
        cardCount: cards.length,
        styles: (reg.styles || []).map((s) => ({
          id: s.id,
          name: s.name,
          folder: s.folder,
          count: (s.cards || []).length,
        })),
        cards,
      });
    }

    // API: Copy a Style Library card (+ tokens.css) into the user's Vault
    if (req.method === 'POST' && pathname === '/api/skills/copy-card') {
      const body = await readJsonBody(req);
      const styleFolder = sanitizeSegment(body.styleFolder || '');
      const cardRel = body.file || '';
      const destRelDir = (body.destDir || 'Custom Cards').trim();

      const styleAbs = safeResolveUnder(STYLE_LIB_ROOT, styleFolder);
      const cardAbs = safeResolveUnder(styleAbs, cardRel);
      const tokensAbs = path.join(styleAbs, 'tokens.css');

      const destDirAbs = safeResolve(path.posix.join(destRelDir, styleFolder));
      const destCardsSub = path.join(destDirAbs, path.dirname(cardRel));
      await fsp.mkdir(destCardsSub, { recursive: true });

      const destTokens = path.join(destDirAbs, 'tokens.css');
      if (!(await fsp.stat(destTokens).catch(() => null))) await fsp.copyFile(tokensAbs, destTokens);

      const destCard = await uniqueDestPath(destCardsSub, path.basename(cardAbs)); // keeps an edited copy safe
      await fsp.copyFile(cardAbs, destCard, fs.constants.COPYFILE_EXCL);

      const item = await buildItemInfo(destCard);
      logActivity(req.auth, 'card.copy', { card: cardRel, styleFolder, folder: toPosixRel(destCardsSub) });
      return sendJson(res, 201, {
        ok: true,
        item,
        folder: toPosixRel(destCardsSub),
      });
    }

    // API: Run an installed Herk Edit Kit skill/script
    if (req.method === 'POST' && pathname === '/api/skills/run') {
      return await handleRunHerkSkill(req, res);
    }

    // API: Stream or download file
    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/api/file') {
      const relPath = urlObj.searchParams.get('path') || '';
      const forceDownload = urlObj.searchParams.get('download') === '1';
      const abs = safeResolve(relPath);
      return await streamMediaOrFile(req, res, abs, forceDownload);
    }

    // API: Read text preview
    if (req.method === 'GET' && pathname === '/api/text') {
      const relPath = urlObj.searchParams.get('path') || '';
      const abs = safeResolve(relPath);
      const stat = await fsp.stat(abs);
      if (!stat.isFile()) return sendJson(res, 400, { error: 'Not a file' });
      const maxRead = 128 * 1024;
      const fh = await fsp.open(abs, 'r');
      try {
        const buf = Buffer.alloc(Math.min(stat.size, maxRead));
        const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
        const content = buf.subarray(0, bytesRead).toString('utf8');
        return sendJson(res, 200, {
          content,
          truncated: stat.size > maxRead,
          totalSize: stat.size,
        });
      } finally {
        await fh.close();
      }
    }

    // API: List directory
    if (req.method === 'GET' && pathname === '/api/list') {
      const relPath = urlObj.searchParams.get('path') || '';
      const absDir = safeResolve(relPath);
      const stat = await fsp.stat(absDir).catch(() => null);
      if (!stat || !stat.isDirectory()) {
        return sendJson(res, 404, { error: 'Folder not found' });
      }

      const entries = await fsp.readdir(absDir, { withFileTypes: true });
      const items = [];
      let totalBytes = 0;

      for (const entry of entries) {
        if (isHiddenUploadEntry(entry.name)) continue;
        const entryAbs = path.join(absDir, entry.name);
        try {
          const info = await buildItemInfo(entryAbs);
          totalBytes += info.size;
          items.push(info);
        } catch {}
      }

      const cleanRel = toPosixRel(absDir);
      const segments = cleanRel ? cleanRel.split('/') : [];
      const breadcrumbs = [{ name: 'Vault', path: '' }];
      let acc = '';
      for (const seg of segments) {
        acc = acc ? `${acc}/${seg}` : seg;
        breadcrumbs.push({ name: seg, path: acc });
      }

      const parentPath = segments.length > 0 ? segments.slice(0, -1).join('/') : null;

      return sendJson(res, 200, {
        path: cleanRel,
        parentPath,
        breadcrumbs,
        items,
        folderStats: { count: items.length, totalBytes },
      });
    }

    // API: Folder tree for left Explorer pane
    if (req.method === 'GET' && pathname === '/api/tree') {
      const tree = await buildTree(STORAGE_ROOT);
      return sendJson(res, 200, { tree });
    }

    // API: Search & Smart Category Views
    if (req.method === 'GET' && pathname === '/api/search') {
      const query = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
      const category = (urlObj.searchParams.get('category') || 'all').toLowerCase();
      const scopePath = urlObj.searchParams.get('path') || '';
      const scopeAbs = safeResolve(scopePath);

      const rawEntries = [];
      await walkFiles(scopeAbs, rawEntries, 3500);

      const matched = [];
      for (const entry of rawEntries) {
        if (category !== 'all' && entry.isDirectory) continue;
        if (query && !entry.name.toLowerCase().includes(query)) continue;
        try {
          const info = await buildItemInfo(entry.absPath);
          if (category !== 'all' && info.category !== category) continue;
          matched.push(info);
        } catch {}
      }

      return sendJson(res, 200, {
        query,
        category,
        scopePath: toPosixRel(scopeAbs),
        items: matched,
      });
    }

    // API: Vault storage stats & LAN info
    if (req.method === 'GET' && pathname === '/api/stats') {
      const rawEntries = [];
      await walkFiles(STORAGE_ROOT, rawEntries, 5000);
      const summary = {
        totalFiles: 0,
        totalFolders: 0,
        totalBytes: 0,
        byCategory: {
          video: { count: 0, bytes: 0 },
          audio: { count: 0, bytes: 0 },
          image: { count: 0, bytes: 0 },
          document: { count: 0, bytes: 0 },
          archive: { count: 0, bytes: 0 },
          other: { count: 0, bytes: 0 },
        },
        storageDir: STORAGE_ROOT,
        networkUrls: getNetworkUrls(PORT),
      };

      for (const entry of rawEntries) {
        if (entry.isDirectory) {
          summary.totalFolders += 1;
          continue;
        }
        try {
          const st = await fsp.stat(entry.absPath);
          const cat = getCategory(path.extname(entry.name), false);
          summary.totalFiles += 1;
          summary.totalBytes += st.size;
          if (summary.byCategory[cat]) {
            summary.byCategory[cat].count += 1;
            summary.byCategory[cat].bytes += st.size;
          }
        } catch {}
      }

      return sendJson(res, 200, summary);
    }

    // API: Resumable chunked upload
    if (pathname === '/api/upload/session') {
      if (req.method === 'POST') return await handleUploadSessionCreate(req, res);
      if (req.method === 'GET') return await handleUploadSessionStatus(res, urlObj.searchParams.get('id') || '');
      if (req.method === 'DELETE') return await handleUploadSessionDelete(res, urlObj.searchParams.get('id') || '');
    }
    if (req.method === 'GET' && pathname === '/api/ui-build') {
      return sendJson(res, 200, { build: await getUiBuild() });
    }
    if (req.method === 'GET' && pathname === '/api/upload/sessions') {
      return await handleUploadSessionList(res);
    }
    if (req.method === 'PUT' && pathname === '/api/upload/chunk') {
      return await handleUploadChunk(req, res, urlObj);
    }

    // API: Streaming upload
    if (req.method === 'PUT' && pathname === '/api/upload') {
      return await handleStreamingPutUpload(req, res, urlObj);
    }

    // API: Create folder
    if (req.method === 'POST' && pathname === '/api/mkdir') {
      const body = await readJsonBody(req);
      const parentAbs = safeResolve(body.dir || '');
      const cleanName = sanitizeSegment(body.name || 'New folder');
      assertSnapshotSafeName(cleanName);
      const finalDir = await uniqueDestPath(parentAbs, cleanName);
      await fsp.mkdir(finalDir, { recursive: true });
      const item = await buildItemInfo(finalDir);
      logActivity(req.auth, 'folder.create', { path: toPosixRel(finalDir) });
      return sendJson(res, 201, { ok: true, item });
    }

    // API: Rename file or folder
    if (req.method === 'POST' && pathname === '/api/rename') {
      const body = await readJsonBody(req);
      const targetAbs = safeResolve(body.path || '');
      if (targetAbs === STORAGE_ROOT) {
        return sendJson(res, 400, { error: 'Cannot rename root storage directory' });
      }
      const cleanNewName = sanitizeSegment(body.newName);
      if ((await fsp.stat(targetAbs).catch(() => null))?.isDirectory()) assertSnapshotSafeName(cleanNewName);
      const parentDir = path.dirname(targetAbs);
      const destAbs = path.join(parentDir, cleanNewName);

      if (destAbs !== targetAbs) {
        const exists = await fsp.stat(destAbs).catch(() => null);
        if (exists && destAbs.toLowerCase() !== targetAbs.toLowerCase()) {
          return sendJson(res, 409, { error: 'An item with that name already exists' });
        }
        await fsp.rename(targetAbs, destAbs);
        await vaultRename(toPosixRel(targetAbs), toPosixRel(destAbs));
        logActivity(req.auth, 'file.rename', { from: toPosixRel(targetAbs), to: toPosixRel(destAbs) });
      }

      const item = await buildItemInfo(destAbs);
      return sendJson(res, 200, { ok: true, item });
    }

    // API: Move or Copy items
    if (req.method === 'POST' && pathname === '/api/move') {
      const body = await readJsonBody(req);
      const sourcePaths = Array.isArray(body.paths) ? body.paths : [];
      const destDirAbs = safeResolve(body.destinationDir || '');
      const isCopy = Boolean(body.copy);

      const destStat = await fsp.stat(destDirAbs).catch(() => null);
      if (!destStat || !destStat.isDirectory()) {
        return sendJson(res, 400, { error: 'Destination is not a valid folder' });
      }

      const results = [];
      for (const rel of sourcePaths) {
        const srcAbs = safeResolve(rel);
        if (srcAbs === STORAGE_ROOT) continue;
        if (!isCopy && path.dirname(srcAbs) === destDirAbs) continue;
        if (destDirAbs === srcAbs || destDirAbs.startsWith(srcAbs + path.sep)) {
          return sendJson(res, 400, { error: 'Cannot move or copy a folder into itself' });
        }

        const finalDest = await uniqueDestPath(destDirAbs, path.basename(srcAbs));
        if (isCopy) await fsp.cp(srcAbs, finalDest, { recursive: true });
        else { await fsp.rename(srcAbs, finalDest); await vaultRename(toPosixRel(srcAbs), toPosixRel(finalDest)); }
        results.push(await buildItemInfo(finalDest));
      }

      if (results.length) {
        logActivity(req.auth, isCopy ? 'file.copy' : 'file.move', {
          paths: sourcePaths.slice(0, 50),
          destination: toPosixRel(destDirAbs),
        });
      }
      return sendJson(res, 200, { ok: true, items: results });
    }

    // API: Vault manifest / backup status (which files exist, which went missing after a reset)
    if (req.method === 'GET' && pathname === '/api/vault/status') {
      return await handleVaultStatus(res);
    }
    if (req.method === 'POST' && pathname === '/api/vault/forget') {
      // Only the user (from the Missing-files dialog) should call this. It removes the record of a
      // lost file, i.e. gives up on restoring it. It is logged so it can always be traced.
      const body = await readJsonBody(req);
      const paths = (Array.isArray(body.paths) ? body.paths : []).filter((p) => vaultManifest.files[p]?.missing);
      for (const p of paths) { delete vaultManifest.files[p]; vaultTombstone(p, 'forget'); }
      await saveVaultManifest();
      if (paths.length) await vaultEvent({ ev: 'forget', paths, by: String(body.by || 'unknown').slice(0, 40) });
      return sendJson(res, 200, { ok: true, forgotten: paths.length });
    }
    if (req.method === 'POST' && pathname === '/api/vault/backed-up') {
      const body = await readJsonBody(req);
      const items = Array.isArray(body.items) ? body.items.slice(0, 100000) : [];
      await vaultMarkBackedUp(items);
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'GET' && pathname === '/api/vault/events') {
      const txt = await fsp.readFile(VAULT_EVENTS, 'utf8').catch(() => '');
      const events = txt.trim().split('\n').filter(Boolean).slice(-200).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      return sendJson(res, 200, { events });
    }

    // API: Delete items
    if (req.method === 'POST' && pathname === '/api/delete') {
      const body = await readJsonBody(req);
      const pathsToDelete = Array.isArray(body.paths) ? body.paths : [];
      let deletedCount = 0;

      const trashed = [];
      for (const rel of pathsToDelete) {
        const abs = safeResolve(rel);
        if (abs === STORAGE_ROOT || abs === TRASH_ROOT || abs === UPLOAD_STAGING) continue;
        const meta = await moveToTrash(abs, 'delete'); // recoverable from the Recycle Bin
        if (!meta) continue;
        trashed.push(meta);
        await vaultForget([toPosixRel(abs)], 'user-delete');
        deletedCount += 1;
      }

      if (deletedCount > 0) logActivity(req.auth, 'file.delete', { paths: pathsToDelete.slice(0, 50), deletedCount });
      return sendJson(res, 200, { ok: true, deletedCount, trashed: trashed.map((t) => t.id) });
    }

    // API: Recycle Bin
    if (req.method === 'GET' && pathname === '/api/trash') {
      const items = await listTrash();
      return sendJson(res, 200, { items, totalBytes: items.reduce((a, t) => a + (t.size || 0), 0) });
    }
    if (req.method === 'POST' && pathname === '/api/trash/restore') {
      const body = await readJsonBody(req);
      const restored = [];
      for (const id of Array.isArray(body.ids) ? body.ids : []) {
        const rel = await restoreFromTrash(String(id));
        await vaultUntombstone(rel);
        restored.push(rel);
      }
      await vaultEvent({ ev: 'trash-restore', paths: restored });
      if (restored.length) logActivity(req.auth, 'trash.restore', { paths: restored });
      return sendJson(res, 200, { ok: true, restored });
    }
    if (req.method === 'POST' && pathname === '/api/trash/purge') {
      const body = await readJsonBody(req);
      if (body.confirm !== 'DELETE FOREVER') return sendJson(res, 400, { error: 'Explicit confirmation required' });
      const ids = (Array.isArray(body.ids) ? body.ids : []).map(String);
      const items = await listTrash();
      const gone = items.filter((t) => ids.includes(t.id));
      for (const t of gone) await purgeTrash(t.id);
      await vaultEvent({ ev: 'trash-purge', paths: gone.map((t) => t.originalPath) });
      if (gone.length) logActivity(req.auth, 'trash.purge', { paths: gone.map((t) => t.originalPath) });
      return sendJson(res, 200, { ok: true, purged: gone.length });
    }

    // Static UI assets
    if (req.method === 'GET' || req.method === 'HEAD') {
      return await serveStaticAsset(req, res, pathname);
    }

    return sendJson(res, 404, { error: 'Endpoint not found' });
  } catch (err) {
    const code = err.statusCode || (err instanceof SyntaxError ? 400 : 500);
    return sendJson(res, code, { error: err instanceof SyntaxError ? 'Invalid JSON body' : (err.message || 'Internal server error') });
  }
});

server.requestTimeout = 0;
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

await loadVaultManifest();
scanVault().then((present) => {
  const lost = Object.values(vaultManifest.files).filter((f) => f.missing && f.state === 'lost');
  const bytes = [...present].reduce((a, rel) => a + (vaultManifest.files[rel]?.size || 0), 0);
  console.log(`  Vault manifest: ${present.size} files present (${(bytes / 1048576).toFixed(0)} MB), ${lost.length} lost in a reset (restore them from your local backup)`);
  if (bytes > SNAPSHOT_SURVIVE_BYTES) console.log(`  Note: only ~${SNAPSHOT_SURVIVE_BYTES / 1048576} MB survive a cloud reset. Keep the "Backup to my computer" folder connected.`);
}).catch(() => {});
setInterval(() => { scanVault().catch(() => {}); }, 60 * 1000).unref();

// ---------------------------------------------------------------------------
// Startup auth self-test: proves the sealed gate is actually wired up and
// blocking signed-out requests before the server is announced as ready.
// If any probe fails the server exits instead of running unprotected.
// ---------------------------------------------------------------------------
function loopbackOrigin() {
  const addr = server.address();
  const port = addr && typeof addr === 'object' ? addr.port : PORT;
  let host = addr && typeof addr === 'object' ? addr.address : '127.0.0.1';
  if (host === '0.0.0.0') host = '127.0.0.1';
  else if (host === '::') host = '::1';
  if (host.includes(':') && !host.startsWith('[')) host = `[${host}]`;
  return `http://${host}:${port}`;
}

async function verifyAuthGateLive() {
  const origin = loopbackOrigin();
  const failures = [];
  const expect = (ok, label) => { if (!ok) failures.push(label); };
  const htmlOpts = { redirect: 'manual', headers: { Accept: 'text/html' } };
  const plainOpts = { redirect: 'manual' };

  const home = await fetch(`${origin}/`, htmlOpts);
  expect(home.status === 302 && String(home.headers.get('location') || '').startsWith('/login.html'), 'signed-out page navigation is not redirected to /login.html');

  const deepLink = await fetch(`${origin}/some/page?x=1`, htmlOpts);
  expect(deepLink.status === 302 && String(deepLink.headers.get('location') || '').startsWith('/login.html?next='), 'signed-out deep link is not redirected to /login.html');

  const api = await fetch(`${origin}/api/list`, plainOpts);
  const apiBody = await api.json().catch(() => null);
  expect(api.status === 401 && apiBody && apiBody.code === 'UNAUTHENTICATED', 'signed-out API request is not rejected with 401 UNAUTHENTICATED');

  const media = await fetch(`${origin}/files/__auth_probe__`, plainOpts);
  expect(media.status === 401, 'signed-out media request is not rejected with 401');

  const me = await fetch(`${origin}/api/auth/me`, plainOpts);
  expect(me.status === 401, 'signed-out /api/auth/me is not rejected with 401');

  const forged = await fetch(`${origin}/api/list`, { ...plainOpts, headers: { Cookie: 'me_session=forged-cookie-value' } });
  expect(forged.status === 401, 'forged session cookie is not rejected with 401');

  const forgedQuery = await fetch(`${origin}/api/list?_st=forged-cookie-value`, plainOpts);
  expect(forgedQuery.status === 401, 'forged query session token is not rejected with 401');

  const forgedHeader = await fetch(`${origin}/api/list`, { ...plainOpts, headers: { Authorization: 'Bearer forged-cookie-value' } });
  expect(forgedHeader.status === 401, 'forged bearer session token is not rejected with 401');

  const forgedHandoff = await fetch(`${origin}/?_h=forged-handoff-code`, htmlOpts);
  expect(forgedHandoff.status === 302 && String(forgedHandoff.headers.get('location') || '').startsWith('/login.html'), 'forged handoff code is not redirected to /login.html');

  const shellApp = await fetch(`${origin}/app.js`, plainOpts);
  expect(shellApp.status === 200, 'public app-shell script is not served without cookies');
  const shellVendor = await fetch(`${origin}/vendor/gsap.min.js`, plainOpts);
  expect(shellVendor.status === 200, 'public vendor asset is not served without cookies');

  const prefs = await fetch(`${origin}/api/preferences`, {
    ...plainOpts,
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ theme: 'dark' }),
  });
  expect(prefs.status === 401, 'signed-out preferences write is not rejected with 401');

  const loginHtmlRes = await fetch(`${origin}/login.html`, plainOpts);
  const loginHtml = await loginHtmlRes.text().catch(() => '');
  expect(
    loginHtmlRes.status === 200 && loginHtml.includes('id="authForm"') && loginHtml.includes('id="tabSignup"') && loginHtml.includes('/login.js'),
    'embedded sign-in / sign-up page is not being served'
  );

  const loginJsRes = await fetch(`${origin}/login.js`, plainOpts);
  const loginJs = await loginJsRes.text().catch(() => '');
  expect(
    loginJsRes.status === 200 && loginJs.includes('/api/auth/resend') && loginJs.includes('EMAIL_NOT_CONFIRMED'),
    'embedded sign-in / sign-up script is not being served'
  );

  const loginCssRes = await fetch(`${origin}/login.css`, plainOpts);
  const loginCss = await loginCssRes.text().catch(() => '');
  expect(loginCssRes.status === 200 && loginCss.includes('.auth-card'), 'embedded sign-in styles are not being served');

  return failures;
}

server.listen(PORT, HOST, async () => {
  let failures;
  try {
    failures = await verifyAuthGateLive();
  } catch (err) {
    failures = [`self-test could not run: ${err.message}`];
  }
  if (failures.length) {
    console.error('\n[FATAL] Auth gate self-test failed - refusing to start an unprotected server:');
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
    try { server.closeAllConnections?.(); } catch {}
    server.close(() => process.exit(1));
    setTimeout(() => process.exit(1), 1500).unref();
    return;
  }
  console.log(`\n==================================================`);
  console.log(`  Media Vid + Herk Edit Kit (15 Skills)`);
  console.log(`  Storage Root : ${STORAGE_ROOT}`);
  console.log(`  Skills Root  : ${SKILLS_ROOT}`);
  console.log(`  Listening On : http://${HOST}:${PORT}`);
  for (const url of getNetworkUrls(PORT)) {
    console.log(`  Access URL   : ${url}`);
  }
  console.log(`  Auth Backend : Supabase ${authCore.AUTH_BACKEND.projectRef} (hardcoded + sealed)`);
  console.log(`  Auth Gate    : active - login/sign-up embedded, signed-out probes blocked`);
  console.log(`==================================================\n`);
});
