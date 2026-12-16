import { NextResponse } from 'next/server';
import { execSync, spawn, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import versionData from '@/version.json';
import {
  getAppRoot,
  getUpdateStatus,
  setUpdateStatus,
  resetUpdateStatus,
  writeForceUpdateMarker,
  clearForceUpdateMarker,
} from '@/lib/updateStatus';

export const dynamic = 'force-dynamic';

function getLocalCommit() {
  const appRoot = getAppRoot();

  // 1. Try git CLI in the real app root (not .next/standalone)
  try {
    return execSync('git rev-parse --short HEAD', { cwd: appRoot, timeout: 3000 })
      .toString()
      .trim();
  } catch (err) {}

  // 2. Try data/version.json in the real app root
  try {
    const dataVersionPath = path.join(appRoot, 'data', 'version.json');
    if (fs.existsSync(dataVersionPath)) {
      const parsed = JSON.parse(fs.readFileSync(dataVersionPath, 'utf8'));
      if (parsed?.commit) return parsed.commit;
    }
  } catch (e) {}

  // 3. Try bundled version.json
  if (versionData?.commit && versionData.commit !== 'unknown') {
    return versionData.commit;
  }

  // 4. Try reading .git/HEAD from appRoot
  try {
    const gitDir = path.join(appRoot, '.git');
    const gitHeadPath = path.join(gitDir, 'HEAD');
    if (fs.existsSync(gitHeadPath)) {
      const head = fs.readFileSync(gitHeadPath, 'utf8').trim();
      if (head.startsWith('ref: ')) {
        const refPath = path.join(gitDir, head.slice(5));
        if (fs.existsSync(refPath)) {
          return fs.readFileSync(refPath, 'utf8').trim().slice(0, 7);
        }
      }
      return head.slice(0, 7);
    }
  } catch (e) {}

  return 'unknown';
}

function tryStartSystemdUpdater() {
  const unitPaths = [
    '/etc/systemd/system/eventopia-dashboard-updater.service',
    '/usr/lib/systemd/system/eventopia-dashboard-updater.service',
    '/lib/systemd/system/eventopia-dashboard-updater.service',
  ];
  if (!unitPaths.some((p) => fs.existsSync(p))) {
    return { ok: false, error: 'Systemd updater unit not installed' };
  }

  const systemctlBins = ['/usr/bin/systemctl', '/bin/systemctl', 'systemctl'];
  const systemctl = systemctlBins.find((b) => b === 'systemctl' || fs.existsSync(b)) || 'systemctl';

  try {
    const res = spawnSync(
      'sudo',
      ['-n', systemctl, 'start', '--no-block', 'eventopia-dashboard-updater.service'],
      { encoding: 'utf8', timeout: 5000 }
    );
    if (res.status === 0 && !res.error) {
      return { ok: true };
    }
    const errText = (res.stderr || res.stdout || res.error?.message || `Exit code ${res.status}`).trim();
    return { ok: false, error: errText };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function spawnDetachedSudo(args) {
  return new Promise((resolve) => {
    let settled = false;
    let stderrBuf = '';

    const child = spawn('sudo', args, {
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    child.stderr?.on('data', (d) => {
      stderrBuf += d.toString();
    });
    child.stdout?.on('data', (d) => {
      console.log('[updater]', d.toString().trim());
    });

    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, error: err.message });
      } else {
        setUpdateStatus({
          status: 'error',
          stage: 'failed',
          message: `Kunde inte starta uppdatering: ${err.message}`,
          progress: 0,
          error: err.message,
        });
      }
    });

    child.on('exit', (code, signal) => {
      const errOut = stderrBuf.trim();
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        if (code === 0) {
          resolve({ ok: true });
        } else {
          resolve({
            ok: false,
            error: errOut || (signal ? `Avbröts av signal ${signal}` : `Exit code ${code}`),
          });
        }
        return;
      }

      // If process exited with error later, only record error if update.sh didn't
      // already report a terminal state or enter restarting (where systemd may SIGTERM it).
      if (code !== 0 && code !== null) {
        const latest = getUpdateStatus();
        if (latest.status !== 'error' && latest.status !== 'success' && latest.stage !== 'restarting') {
          setUpdateStatus({
            status: 'error',
            stage: 'failed',
            message: `Uppdateringsskriptet avbröts (kod ${code}): ${errOut || 'Se systemloggarna på enheten.'}`,
            progress: 0,
            error: errOut || `Exit code ${code}`,
          });
        }
      }
    });

    // If still running after 500ms, sudo accepted the command and the script is executing
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.unref();
        resolve({ ok: true });
      }
    }, 500);
  });
}

export async function GET() {
  const currentCommit = getLocalCommit();
  let latestCommit = null;
  let hasUpdate = false;
  let commitMessage = '';
  const isDocker = fs.existsSync('/.dockerenv');

  try {
    const res = await fetch('https://api.github.com/repos/SnapplezOsev/EventopiaDashboard/commits/main', {
      headers: {
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'EventopiaDashboard-Kiosk',
      },
      next: { revalidate: 0 },
    });

    if (res.ok) {
      const data = await res.json();
      latestCommit = data.sha?.slice(0, 7) || null;
      commitMessage = data.commit?.message?.split('\n')[0] || '';
      if (latestCommit && currentCommit !== 'unknown') {
        hasUpdate = currentCommit !== latestCommit;
      }
    }
  } catch (err) {
    console.warn('Could not check GitHub for updates:', err.message);
  }

  const updateStatus = getUpdateStatus(currentCommit);

  return NextResponse.json({
    currentCommit,
    latestCommit: latestCommit || currentCommit,
    commitMessage,
    hasUpdate,
    isDocker,
    updateStatus,
    checkedAt: new Date().toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' }),
  });
}

export async function POST() {
  try {
    const isLinux = process.platform === 'linux';
    const isDocker = fs.existsSync('/.dockerenv');

    if (isDocker) {
      return NextResponse.json({
        success: false,
        isDocker: true,
        message: 'Dashboarden körs i en lokal Docker-container. Automatisk systemd-uppdatering stöds i kiosk-miljön på NUC:en. För att bygga och starta om med senaste koden lokalt, kör "docker compose up -d --build" i terminalen.',
      }, { status: 400 });
    }

    if (!isLinux) {
      return NextResponse.json({
        success: false,
        message: 'Lokal miljö (Windows/macOS): Automatisk uppdatering stöds endast på Linux (NUC).',
      }, { status: 400 });
    }

    const appRoot = getAppRoot();
    const candidates = [
      path.join(appRoot, 'deploy', 'update.sh'),
      '/opt/eventopia-dashboard/deploy/update.sh',
    ];
    const script = candidates.find((p) => fs.existsSync(p));

    if (!script) {
      return NextResponse.json({
        success: false,
        error: 'Kunde inte hitta deploy/update.sh på enheten.',
      }, { status: 404 });
    }

    // Prevent concurrent updates from clobbering .next during a build
    const existingStatus = getUpdateStatus();
    if (existingStatus.status === 'running') {
      return NextResponse.json({
        success: true,
        alreadyRunning: true,
        message: existingStatus.message || 'En uppdatering pågår redan.',
      });
    }

    // Write force marker and initial status into <appRoot>/data/ so update.sh sees them
    writeForceUpdateMarker();
    setUpdateStatus({
      status: 'running',
      stage: 'starting',
      message: 'Startar uppdateringsskript...',
      progress: 5,
      startedAt: Date.now(),
      error: null,
    });

    // 1. Prefer triggering the dedicated systemd updater unit so update.sh runs in its own
    //    cgroup as root and survives `systemctl restart eventopia-dashboard`.
    const systemdResult = tryStartSystemdUpdater();
    if (systemdResult.ok) {
      return NextResponse.json({
        success: true,
        method: 'systemd',
        message: 'Uppdatering påbörjad.',
      });
    }

    // 2. Fallback: execute update.sh directly via non-interactive sudo
    const directResult = await spawnDetachedSudo(['-n', script, '--force']);
    if (directResult.ok) {
      return NextResponse.json({
        success: true,
        method: 'sudo-direct',
        message: 'Uppdatering påbörjad.',
      });
    }

    // 3. Fallback: execute via bash in case executable bit was stripped
    const bashBin = fs.existsSync('/usr/bin/bash') ? '/usr/bin/bash' : '/bin/bash';
    const bashResult = await spawnDetachedSudo(['-n', bashBin, script, '--force']);
    if (bashResult.ok) {
      return NextResponse.json({
        success: true,
        method: 'sudo-bash',
        message: 'Uppdatering påbörjad.',
      });
    }

    // All methods failed — clean up and report exact reason to the UI
    clearForceUpdateMarker();
    const rawErr = directResult.error || bashResult.error || systemdResult.error || 'Okänt fel';
    const friendlyMessage = `Kunde inte starta uppdateringsskriptet (${rawErr}). Kontrollera sudo-behörighet genom att köra: sudo bash ${path.join(appRoot, 'deploy', 'configure.sh')} via SSH.`;

    setUpdateStatus({
      status: 'error',
      stage: 'failed',
      message: friendlyMessage,
      progress: 0,
      error: rawErr,
    });

    return NextResponse.json({
      success: false,
      error: friendlyMessage,
      message: friendlyMessage,
    }, { status: 500 });
  } catch (err) {
    console.error('Trigger update error:', err);
    clearForceUpdateMarker();
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function DELETE() {
  clearForceUpdateMarker();
  resetUpdateStatus();
  return NextResponse.json({ success: true });
}
