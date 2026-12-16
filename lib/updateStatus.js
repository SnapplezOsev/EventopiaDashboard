import fs from 'fs';
import path from 'path';

const SERVER_STARTED_AT = Date.now();

/**
 * Resolve the real application root directory.
 * When running Next.js standalone directly via `node .next/standalone/server.js`,
 * Next.js calls `process.chdir(__dirname)`, making `process.cwd()` point to
 * `<appRoot>/.next/standalone` instead of `<appRoot>`.
 */
export function getAppRoot() {
  const cwd = process.cwd();
  const standaloneSuffix = path.join('.next', 'standalone');
  if (cwd.endsWith(standaloneSuffix)) {
    const candidate = path.resolve(cwd, '..', '..');
    if (
      fs.existsSync(path.join(candidate, 'deploy')) ||
      fs.existsSync(path.join(candidate, 'package.json'))
    ) {
      return candidate;
    }
  }
  return cwd;
}

export function getDataDir() {
  return path.join(getAppRoot(), 'data');
}

export function getStatusFilePath() {
  return path.join(getDataDir(), 'update-status.json');
}

export function getForceMarkerPath() {
  return path.join(getDataDir(), '.force-update');
}

export function writeForceUpdateMarker() {
  try {
    const dataDir = getDataDir();
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    fs.writeFileSync(getForceMarkerPath(), String(Date.now()), 'utf8');
  } catch (err) {
    console.warn('Could not write .force-update marker:', err.message);
  }
}

export function clearForceUpdateMarker() {
  try {
    const markerPath = getForceMarkerPath();
    if (fs.existsSync(markerPath)) {
      fs.unlinkSync(markerPath);
    }
  } catch (err) {
    console.warn('Could not remove .force-update marker:', err.message);
  }
}

function readRawUpdateStatus() {
  const statusFile = getStatusFilePath();
  try {
    if (fs.existsSync(statusFile)) {
      const content = fs.readFileSync(statusFile, 'utf8');
      return JSON.parse(content);
    }
  } catch (err) {
    console.warn('Could not read update-status.json:', err.message);
  }
  return null;
}

export function getUpdateStatus(currentCommit = null) {
  const data = readRawUpdateStatus();
  if (data) {
    // Timeout and post-restart recovery guards if status is 'running'
    if (data.status === 'running') {
      const timeRef = data.updatedAt || data.startedAt || 0;
      const elapsed = Date.now() - timeRef;

      // If the server already restarted after entering 'restarting', recover gracefully
      // (covers fallback execution where update.sh ran in the same cgroup and was killed on restart)
      if (data.stage === 'restarting' && timeRef > 0 && SERVER_STARTED_AT > timeRef + 1000) {
        const versionLabel = currentCommit && currentCommit !== 'unknown'
          ? currentCommit
          : (data.targetCommit || '');
        return setUpdateStatus({
          status: 'success',
          stage: 'complete',
          message: versionLabel
            ? `Uppdatering klar! Kör nu version ${versionLabel}`
            : 'Uppdatering klar!',
          progress: 100,
          error: null,
        });
      }

      // If stuck on 'starting' for more than 30 seconds, the script likely failed to launch
      if (data.stage === 'starting' && elapsed > 30 * 1000) {
        return {
          status: 'error',
          stage: 'failed',
          message: 'Uppdateringsskriptet svarade inte inom 30 sekunder (saknas sudo-rättigheter för användaren eventopia? Kör: sudo bash deploy/configure.sh via SSH).',
          error: 'Uppdateringsskriptet svarade inte i tid.',
          progress: 0,
          updatedAt: Date.now()
        };
      }

      if (elapsed > 10 * 60 * 1000) {
        return {
          status: 'error',
          stage: 'timeout',
          message: 'Uppdateringen tog för lång tid (över 10 minuter) och avbröts.',
          error: 'Timeout efter 10 minuter.',
          progress: 0,
          updatedAt: Date.now()
        };
      }
    }
    return data;
  }

  return {
    status: 'idle',
    stage: 'none',
    message: '',
    progress: 0,
    updatedAt: 0
  };
}

export function setUpdateStatus(statusObj) {
  try {
    const statusFile = getStatusFilePath();
    const dir = path.dirname(statusFile);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const current = readRawUpdateStatus() || {
      status: 'idle',
      stage: 'none',
      message: '',
      progress: 0,
      updatedAt: 0
    };
    const payload = {
      ...current,
      ...statusObj,
      updatedAt: Date.now()
    };
    fs.writeFileSync(statusFile, JSON.stringify(payload, null, 2), 'utf8');
    return payload;
  } catch (err) {
    console.warn('Could not write update-status.json:', err.message);
    return statusObj;
  }
}

export function resetUpdateStatus() {
  return setUpdateStatus({
    status: 'idle',
    stage: 'none',
    message: '',
    progress: 0,
    error: null
  });
}
