import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';

function getWindowsBrowserCandidates(): string[] {
  const programFiles = process.env['PROGRAMFILES'] || 'C:\\Program Files';
  const programFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
  const localAppData = process.env['LOCALAPPDATA'] || '';

  const candidates = [
    path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    localAppData ? path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    localAppData ? path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : '',
    path.join(programFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    localAppData
      ? path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')
      : '',
    path.join(programFiles, 'Chromium', 'Application', 'chrome.exe'),
  ].filter(Boolean);

  // Registry fallback on Windows
  for (const exeName of ['chrome.exe', 'msedge.exe']) {
    for (const hive of ['HKLM', 'HKCU']) {
      try {
        const regOut = execSync(
          `reg query "${hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}" /ve`,
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 1500 }
        );
        const match = regOut.match(/REG_SZ\s+(.+\.exe)/i);
        if (match && match[1]) {
          candidates.push(match[1].trim().replace(/^"|"$/g, ''));
        }
      } catch {
        // Ignore missing registry keys
      }
    }
  }

  return candidates;
}

function getMacBrowserCandidates(): string[] {
  const home = process.env['HOME'] || '';
  const appNames = [
    'Google Chrome.app/Contents/MacOS/Google Chrome',
    'Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    'Brave Browser.app/Contents/MacOS/Brave Browser',
    'Chromium.app/Contents/MacOS/Chromium',
  ];
  const candidates: string[] = [];
  for (const app of appNames) {
    candidates.push(path.join('/Applications', app));
    if (home) {
      candidates.push(path.join(home, 'Applications', app));
    }
  }
  return candidates;
}

function getLinuxBrowserCandidates(): string[] {
  const bins = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/microsoft-edge',
    '/usr/bin/microsoft-edge-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/usr/bin/brave-browser',
  ];
  for (const cmd of ['google-chrome', 'microsoft-edge', 'chromium', 'chromium-browser']) {
    try {
      const found = execSync(`which ${cmd}`, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 1000,
      }).trim();
      if (found) bins.push(found);
    } catch {
      // Ignore
    }
  }
  return bins;
}

export function findBrowserExecutable(configuredPath?: string): string {
  if (configuredPath && configuredPath.trim()) {
    const custom = configuredPath.trim().replace(/^"|"$/g, '');
    if (fs.existsSync(custom)) {
      return custom;
    }
    throw new Error(
      `Browser executable not found at configured path (jupyter-pdf.executablePath): "${custom}"`
    );
  }

  let candidates: string[] = [];
  if (process.platform === 'win32') {
    candidates = getWindowsBrowserCandidates();
  } else if (process.platform === 'darwin') {
    candidates = getMacBrowserCandidates();
  } else {
    candidates = getLinuxBrowserCandidates();
  }

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    'Could not find a local Google Chrome, Microsoft Edge, Brave, or Chromium installation. Please install Chrome/Edge or set "jupyter-pdf.executablePath" in VS Code Settings.'
  );
}
