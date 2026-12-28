import fs from 'fs';
import path from 'path';

const CMS_KV_KEY = 'yafc:cms';
const LOCAL_DATA_DIR = path.join(process.cwd(), '.data');
const LOCAL_CMS_FILE = path.join(LOCAL_DATA_DIR, 'cms.json');
const REPO_CMS_FILE = path.join(process.cwd(), 'data', 'cms.json');
const PUBLIC_CMS_FILE = path.join(process.cwd(), 'public', 'data', 'cms.json');

export function isVercelKVConfigured(): boolean {
  return Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
}

function readJsonFile(filePath: string): Record<string, any> | null {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch (err) {
    console.warn(`Could not read JSON file ${filePath}:`, err);
  }
  return null;
}

/**
 * Automatically computes Young Apostles' record (played, diff, points)
 * from completed fixtures and keeps standings and leagueTable in sync.
 */
export function autoSyncYoungApostlesStandings(cms: Record<string, any>): void {
  if (!Array.isArray(cms.fixtures)) return;

  const yaMatches = cms.fixtures.filter(
    (f: any) =>
      Boolean(f && f.score && typeof f.score === 'string') &&
      ((f.home && f.home.toLowerCase().includes('young apostles')) ||
        (f.away && f.away.toLowerCase().includes('young apostles')))
  );

  if (!yaMatches.length) return;

  let played = 0;
  let wins = 0;
  let draws = 0;
  let goalsFor = 0;
  let goalsAgainst = 0;

  for (const m of yaMatches) {
    const isHome = m.home && m.home.toLowerCase().includes('young apostles');
    const parts = m.score.split('-').map((s: string) => parseInt(s.trim(), 10));
    if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      played += 1;
      const yGoals = isHome ? parts[0] : parts[1];
      const oppGoals = isHome ? parts[1] : parts[0];
      goalsFor += yGoals;
      goalsAgainst += oppGoals;
      if (yGoals > oppGoals) wins += 1;
      else if (yGoals === oppGoals) draws += 1;
    }
  }

  const diff = goalsFor - goalsAgainst;
  const points = wins * 3 + draws;
  const diffStr = diff > 0 ? `+${diff}` : String(diff);

  cms.standings = {
    rank: cms.standings?.rank || '17',
    played: String(played),
    diff: diffStr,
    points: String(points),
  };

  if (Array.isArray(cms.leagueTable)) {
    const yaRow = cms.leagueTable.find(
      (t: any) => t.isClub || (t.name && t.name.toLowerCase().includes('young apostles'))
    );
    if (yaRow) {
      yaRow.played = played;
      yaRow.diff = diffStr;
      yaRow.points = points;
    }
  }
}

/**
 * Load authoritative CMS data with priority:
 *   1. Vercel KV (if configured)
 *   2. Writable local override (.data/cms.json)
 *   3. Bundled repo data (data/cms.json)
 */
export async function getCmsData(): Promise<Record<string, any>> {
  const repoCms = readJsonFile(REPO_CMS_FILE) || {};

  if (isVercelKVConfigured()) {
    try {
      const { kv } = await import('@vercel/kv');
      const kvCms = await kv.get<Record<string, any>>(CMS_KV_KEY);
      if (kvCms && typeof kvCms === 'object') {
        return { ...repoCms, ...kvCms };
      }
    } catch (err) {
      console.warn('Vercel KV getCmsData failed, falling back to file:', err);
    }
  }

  const localCms = readJsonFile(LOCAL_CMS_FILE);
  if (localCms && typeof localCms === 'object') {
    const repoTime = repoCms.lastUpdated ? new Date(repoCms.lastUpdated).getTime() : 0;
    const localTime = localCms.lastUpdated ? new Date(localCms.lastUpdated).getTime() : 0;
    if (localTime >= repoTime) {
      return { ...repoCms, ...localCms };
    }
  }

  return repoCms;
}

export interface SaveCmsResult {
  cms: Record<string, any>;
  storage: string[];
}

/**
 * Save CMS data directly without requiring any GitHub token.
 * Persists to Vercel KV (when configured) and/or writable local JSON files.
 */
export async function saveCmsData(
  partialPayload: Record<string, any>
): Promise<SaveCmsResult> {
  const existing = await getCmsData();
  const merged: Record<string, any> = { ...existing, ...partialPayload };

  if (Array.isArray(merged.fixtures)) {
    autoSyncYoungApostlesStandings(merged);
  }

  merged.lastUpdated = new Date().toISOString();
  const serialized = JSON.stringify(merged, null, 2);
  const storage: string[] = [];

  if (isVercelKVConfigured()) {
    try {
      const { kv } = await import('@vercel/kv');
      await kv.set(CMS_KV_KEY, merged);
      storage.push('vercel-kv');
    } catch (err) {
      console.warn('Vercel KV saveCmsData failed:', err);
    }
  }

  // Writable local override (.data/cms.json)
  try {
    fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
    fs.writeFileSync(LOCAL_CMS_FILE, serialized, 'utf-8');
    storage.push('local-kv');
  } catch {
    // Expected on read-only serverless filesystems
  }

  // Repo/public JSON copies for local dev & self-hosted environments
  try {
    if (fs.existsSync(path.dirname(REPO_CMS_FILE))) {
      fs.writeFileSync(REPO_CMS_FILE, serialized, 'utf-8');
      storage.push('data/cms.json');
    }
    if (fs.existsSync(path.dirname(PUBLIC_CMS_FILE))) {
      fs.writeFileSync(PUBLIC_CMS_FILE, serialized, 'utf-8');
      storage.push('public/data/cms.json');
    }
  } catch {
    // Expected on read-only serverless filesystems
  }

  return { cms: merged, storage };
}
