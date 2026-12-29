// Applies every SQL file in ./migrations (in name order) to a Supabase project
// through the Management API, so no database password is needed.
//
// Usage:
//   SUPABASE_ACCESS_TOKEN=... node supabase/apply-migrations.mjs <project-ref> [--dry-run]
//
// The access token is a personal secret: keep it in the environment, never in this repo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const ref = args[0] || process.env.SUPABASE_PROJECT_REF;
const token = process.env.SUPABASE_ACCESS_TOKEN;
const dryRun = process.argv.includes('--dry-run');

if (!ref || (!token && !dryRun)) {
  console.error('Usage: SUPABASE_ACCESS_TOKEN=<token> node supabase/apply-migrations.mjs <project-ref> [--dry-run]');
  process.exitCode = 1;
} else {
  const dir = path.join(here, 'migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  if (!files.length) console.log('No migration files found in supabase/migrations.');

  for (const file of files) {
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    if (dryRun) {
      console.log(`[dry-run] ${file} (${sql.length} bytes)`);
      continue;
    }
    const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: sql }),
    });
    const text = await res.text();
    if (!res.ok) {
      console.error(`✗ ${file}: HTTP ${res.status}\n${text.slice(0, 1500).replaceAll(token, '[redacted]')}`);
      process.exitCode = 1;
      break;
    }
    console.log(`✓ ${file}`);
  }
}
