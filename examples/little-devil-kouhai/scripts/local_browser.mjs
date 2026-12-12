import { existsSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

export function browserPath(explicit = process.env.CHROMIUM_PATH || process.env.CHROME_PATH) {
  const options = explicit ? [explicit] : [
    chromium.executablePath(),
    ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
      .filter(Boolean).flatMap(dir => [
        path.join(dir, 'Google/Chrome/Application/chrome.exe'),
        path.join(dir, 'Microsoft/Edge/Application/msedge.exe'),
      ]),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ];
  const selected = options.find(existsSync);
  if (!selected) throw new Error('Set CHROMIUM_PATH to an installed Chrome or Chromium executable.');
  return selected;
}
