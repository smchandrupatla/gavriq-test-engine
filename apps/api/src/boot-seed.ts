import { query } from './db/client.js';

/** Wait for database to be ready with retries and exponential backoff. */
export async function waitForDatabase(maxRetries = 30, baseDelayMs = 2000) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      await query(`SELECT 1`);
      console.log(`[db-ready] Database available after ${attempt} attempt(s)`);
      return true;
    } catch (err) {
      const error = err as Error;
      if (attempt === maxRetries) {
        console.error('[db-unavailable] Max retries reached, database not accessible:', error.message);
        return false;
      }
      const delay = baseDelayMs * Math.pow(1.5, attempt - 1);
      console.log(`[db-retry] Attempt ${attempt}/${maxRetries} failed: ${error.message}. Retrying in ${delay}ms...`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  return false;
}

function runTsx(scriptPath: string): Promise<void> {
  return new Promise(async (resolve, reject) => {
    const { spawn } = await import('node:child_process');
    const child = spawn('npx', ['tsx', scriptPath], {
      stdio: 'inherit',
      env: process.env,
    });
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${scriptPath} exit ${code}`))
    );
  });
}

/**
 * Fingerprint of the catalogue sources (every file under apps/api/src/catalog).
 * A redeploy that changes a case definition changes this hash, so boot reseeds and
 * the running engine executes the cases in the code — not the ones seeded the first
 * time the database was empty. Safe because seeds keep fields a person edited in
 * the console (catalog/user-edits.ts).
 */
export async function catalogSourceHash(dir = 'apps/api/src/catalog'): Promise<string | null> {
  const { readdir, readFile } = await import('node:fs/promises');
  const { createHash } = await import('node:crypto');
  const { join, relative } = await import('node:path');
  const files: string[] = [];
  const walk = async (d: string) => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (/\.(ts|json|mjs|js)$/.test(e.name)) files.push(p);
    }
  };
  try { await walk(dir); } catch { return null; }
  files.sort();
  const h = createHash('sha256');
  for (const f of files) {
    h.update(relative(dir, f).replace(/\\/g, '/'));
    // Line endings differ between a Windows checkout and the image; ignore them.
    h.update((await readFile(f, 'utf8')).replace(/\r\n/g, '\n'));
  }
  return h.digest('hex');
}

async function storedCatalogHash(): Promise<string | null> {
  await query(`CREATE TABLE IF NOT EXISTS catalog_seed_state (id boolean PRIMARY KEY DEFAULT true, source_hash text, seeded_at timestamptz)`);
  const { rows } = await query(`SELECT source_hash FROM catalog_seed_state WHERE id = true`);
  return rows[0]?.source_hash ?? null;
}

async function recordCatalogHash(hash: string): Promise<void> {
  await query(
    `INSERT INTO catalog_seed_state (id, source_hash, seeded_at) VALUES (true, $1, now())
     ON CONFLICT (id) DO UPDATE SET source_hash = EXCLUDED.source_hash, seeded_at = now()`,
    [hash]
  );
}

/** Optional seed when AUTO_SEED=true (e.g. first Docker / Render boot), and again whenever the catalogue sources change. */
export async function maybeAutoSeed() {
  const auto = process.env.AUTO_SEED === 'true';
  const forceSandbench = process.env.SEED_SANDBENCH === 'true';
  const forceSit = process.env.IMPORT_SIT === 'true';
  if (!auto && !forceSandbench && !forceSit) return;

  const dbReady = await waitForDatabase();
  if (!dbReady) {
    console.warn('[auto-seed] Database not available, skipping auto-seed');
    return;
  }

  try {
    // Realistic executable catalog (Sand Bench + engine self-tests). Replaces
    // the old base smoke pack and the display-only sandbench taxonomy seeds.
    if (forceSandbench || auto) {
      const { rows } = await query(
        `SELECT count(*)::int AS c FROM test_cases WHERE created_by = 'realistic-catalog'`
      );
      const count = rows[0]?.c || 0;
      const hash = await catalogSourceHash();
      const changed = hash !== null && hash !== (await storedCatalogHash().catch(() => null));
      if (forceSandbench || count === 0 || changed) {
        console.log(
          forceSandbench
            ? '[auto-seed] SEED_SANDBENCH=true — seeding realistic catalog...'
            : count === 0
              ? '[auto-seed] no realistic-catalog cases — seeding realistic catalog...'
              : '[auto-seed] catalogue sources changed since the last seed — reseeding (console edits are kept)...'
        );
        await runTsx('apps/api/src/seed-realistic-catalog.ts');
        if (hash) await recordCatalogHash(hash);
      } else {
        console.log(`[auto-seed] realistic catalog already present (${count} cases), skipping`);
      }
    }

    // SIT file-based cases → test repository (definitions only; run via /sit/ console)
    if (forceSit || auto) {
      const { rows } = await query(
        `SELECT count(*)::int AS c FROM test_cases WHERE 'sit' = ANY(tags) OR key LIKE 'SIT-%'`
      );
      const count = rows[0]?.c || 0;
      if (forceSit || count === 0) {
        console.log(
          forceSit
            ? '[auto-seed] IMPORT_SIT=true — importing sit/cases into repository...'
            : '[auto-seed] no SIT-tagged cases — importing sit/cases...'
        );
        await runTsx('apps/api/src/import-sit-catalog.ts');
      } else {
        console.log(`[auto-seed] SIT cases already present (${count}), skipping import`);
      }
    }
  } catch (err) {
    console.warn('[auto-seed] skipped:', (err as Error).message);
  }
}
