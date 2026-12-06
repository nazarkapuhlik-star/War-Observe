#!/usr/bin/env node
/**
 * WAR OBSERVE — package builder.
 *
 *   node packaging/make_package.mjs [--version 1.0.0]
 *
 * Produces in release/:
 *   war-observe-<v>-web.zip          static build (open index.html via any server)
 *   war-observe-<v>-linux-x64        self-contained Linux launcher (game embedded)
 *   war-observe_<v>_amd64.deb        Debian/Ubuntu package (menu entry + icon)
 *   war-observe-<v>-setup.exe        Windows installer (extracts + serves + opens browser)
 *   checksums.txt                    SHA-256 for every artifact
 *
 * Everything is built only with tools already available offline (node + gcc + ar/tar).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');
const SINGLE = path.join(ROOT, 'dist-single');
const REL = path.join(ROOT, 'release');
const PKG = path.join(ROOT, 'packaging');
const args = process.argv.slice(2);
const VERSION = (() => {
  const i = args.indexOf('--version');
  if (i >= 0 && args[i + 1]) return args[i + 1];
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '1.0.0';
})();
const APP = 'war-observe';

const log = (...a) => console.log('•', ...a);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Minimal zip writer (store method, no deps). */
export function makeZip(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const dosTime = (12 << 11) | (0 << 5) | 0;      // 12:00:00
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;  // 2026-01-01
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = zlib.crc32 ? zlib.crc32(data) : crc32fallback(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // utf-8
    local.writeUInt16LE(0, 8); // store
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc >>> 0, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE((3 << 8) | 30, 4); // made by: Unix, spec 3.0
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(0, 10);
    c.writeUInt16LE(0, 12);
    c.writeUInt16LE(dosTime, 12);
    c.writeUInt16LE(dosDate, 14);
    c.writeUInt32LE(crc >>> 0, 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(nameBuf.length, 28);
    c.writeUInt16LE(0, 30);
    c.writeUInt16LE(0, 32);
    c.writeUInt16LE(0, 34);
    c.writeUInt16LE(0, 36);
    const mode = name.endsWith('.sh') || name.endsWith('.bat') || name.endsWith('.command') ? 0o755 : 0o644;
    c.writeUInt32LE(((mode << 16) >>> 0) | 0, 38);
    c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, centralBuf, end]);
}

function crc32fallback(buf) {
  let c, crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = (crc ^ buf[i]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function walk(dir, base = dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, base, out);
    else out.push([path.relative(base, p).split(path.sep).join('/'), p]);
  }
  return out;
}

// ---------------------------------------------------------------- build dist
function runBuild(single) {
  const env = { ...process.env };
  if (single) env.SINGLE_FILE = '1';
  log(single ? 'building single-file bundle (dist-single/)' : 'building web bundle (dist/)');
  execFileSync('npx', ['vite', 'build'], { cwd: ROOT, stdio: 'inherit', env });
}

function ensureDist() {
  const idx = path.join(DIST, 'index.html');
  if (!fs.existsSync(idx)) runBuild(false);
  const files = walk(DIST).map(([name, p]) => [name, fs.readFileSync(p)]);
  log(`dist: ${files.length} files, ${(files.reduce((s, [, d]) => s + d.length, 0) / 1024).toFixed(0)} KiB`);
  return files;
}

/** The one-file build: a single index.html that runs from file:// by double click. */
function ensureSingle() {
  const idx = path.join(SINGLE, 'index.html');
  if (!fs.existsSync(idx)) runBuild(true);
  const html = fs.readFileSync(idx);
  log(`dist-single: index.html ${(html.length / 1024).toFixed(0)} KiB (self-contained)`);
  return html;
}

// --------------------------------------------------------------------- assets
const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="12" fill="#070b10"/>
  <circle cx="32" cy="32" r="21" fill="none" stroke="#36b7ff" stroke-width="2.5"/>
  <circle cx="32" cy="32" r="9" fill="none" stroke="#36b7ff" stroke-width="2.5"/>
  <path d="M32 6v9M32 49v9M6 32h9M49 32h9" stroke="#ff5757" stroke-width="2.5"/>
  <circle cx="32" cy="32" r="2.6" fill="#ff5757"/>
  <circle cx="32" cy="32" r="27" fill="none" stroke="#36b7ff" stroke-width="1" opacity="0.35"/>
</svg>`;

/** Render the SVG icon to PNG is not possible offline; ship SVG + XPM (deb) instead. */
function makePngIcon() {
  // 64x64 RGBA icon drawn procedurally (no external deps)
  const w = 64, h = 64;
  const px = (x, y, r, g, b, a = 255) => ({ x, y, r, g, b, a });
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 4);
    row[0] = 0; // filter none
    for (let x = 0; x < w; x++) {
      const dx = x - 31.5, dy = y - 31.5;
      const d = Math.hypot(dx, dy);
      let r = 7, g = 11, b = 16, a = 255;
      if (Math.abs(d - 21) < 1.4) { r = 54; g = 183; b = 255; }
      else if (Math.abs(d - 9) < 1.4) { r = 54; g = 183; b = 255; }
      else if (Math.abs(d - 27) < 1.0) { r = Math.round(54 * 0.35); g = Math.round(183 * 0.35); b = Math.round(255 * 0.35); }
      if ((Math.abs(dx) < 1.3 && Math.abs(dy) > 25 && Math.abs(dy) < 34) || (Math.abs(dy) < 1.3 && Math.abs(dx) > 25 && Math.abs(dx) < 34)) {
        r = 255; g = 87; b = 87;
      }
      if (d < 2.6) { r = 255; g = 87; b = 87; }
      const i = 1 + x * 4;
      row[i] = r; row[i + 1] = g; row[i + 2] = b; row[i + 3] = a;
    }
    rows.push(row);
  }
  const raw = Buffer.concat(rows);
  const idat = zlib.deflateSync(raw);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const tb = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32fallback(tb), 0);
    return Buffer.concat([len, tb, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------------ artifacts
function buildWebZip(files, single) {
  const readme = `WAR OBSERVE — Операция «МЕРИДИАН» ${VERSION}

САМЫЙ ПРОСТОЙ СПОСОБ ЗАПУСТИТЬ:
  Откройте файл WAR-OBSERVE.html двойным кликом.
  Игра запустится прямо в браузере, интернет и сервер не нужны.

Если браузер не открывает — используйте сборку в папке app/ и один из скриптов:

  start.sh              Linux/macOS: поднимет локальный сервер и откроет браузер
  start-windows.bat     Windows: то же самое
  python3 -m http.server 8080   вручную, затем http://localhost:8080

Требуется браузер с WebGL 2 (Chrome, Edge, Firefox, Safari).
`;
  const extra = [
    ['WAR-OBSERVE.html', single],
    ['README.txt', Buffer.from('\ufeff' + readme, 'utf8')],
    ['start.sh', Buffer.from('#!/bin/sh\ncd "$(dirname "$0")"\nPORT="${PORT:-8080}"\necho "WAR OBSERVE → http://localhost:$PORT"\n(python3 -m http.server "$PORT" 2>/dev/null || npx serve -l "$PORT") &\nsleep 1\n(command -v xdg-open >/dev/null && xdg-open "http://localhost:$PORT") || (command -v open >/dev/null && open "http://localhost:$PORT")\nwait\n', 'utf8')],
    ['start-windows.bat', Buffer.from('@echo off\r\ncd /d "%~dp0"\r\nset PORT=8080\r\nstart "" http://localhost:%PORT%\r\npython -m http.server %PORT% 2>nul || npx serve -l %PORT%\r\n', 'utf8')],
  ];
  const appFiles = files.map(([name, data]) => [`app/${name}`, data]);
  const zip = makeZip([
    ...extra,
    ...appFiles,
  ]);
  const out = path.join(REL, `${APP}-${VERSION}-web.zip`);
  fs.writeFileSync(out, zip);
  log(`web zip → ${path.relative(ROOT, out)} (${(zip.length / 1024).toFixed(0)} KiB)`);
  return out;
}

function buildLinuxBinary(files, single) {
  const exe = path.join(REL, `${APP}-${VERSION}-linux-x64`);
  const bin = path.join('/tmp', `warobserve-launcher-${process.pid}`);
  execFileSync('gcc', ['-O2', '-s', '-o', bin, path.join(PKG, 'launcher.c')], { stdio: 'inherit' });
  const payloadZip = makeZip([['index.html', single]]);
  const lenBuf = Buffer.alloc(8);
  lenBuf.writeBigUInt64LE(BigInt(payloadZip.length), 0);
  const magic = Buffer.alloc(16);
  magic.write('WAROBSERVE-PL01', 0, 'utf8');
  const launcher = fs.readFileSync(bin);
  fs.writeFileSync(exe, Buffer.concat([launcher, payloadZip, lenBuf, magic]));
  fs.chmodSync(exe, 0o755);
  fs.unlinkSync(bin);
  log(`linux launcher → ${path.relative(ROOT, exe)} (${(fs.statSync(exe).size / 1024).toFixed(0)} KiB)`);
  return exe;
}

/** ar(1) writer for .deb */
function writeAr(entries, out) {
  const parts = [Buffer.from('!<arch>\n')];
  for (const { name, data, mode = 0o100644 } of entries) {
    const header = Buffer.alloc(60, 0x20);
    const n = name.length > 15 ? name.slice(0, 15) : name;
    header.write(n.endsWith('/') ? n : n.padEnd(16, ' '), 0);
    header.write(String(Math.floor(Date.now() / 1000)).padEnd(12, ' '), 16);
    header.write('0'.padEnd(6, ' '), 28);       // uid
    header.write('0'.padEnd(6, ' '), 34);       // gid
    header.write(mode.toString(8).padEnd(8, ' '), 40);
    header.write(String(data.length).padEnd(10, ' '), 48);
    header.write('`\n', 58);
    parts.push(header, data);
    if (data.length % 2 === 1) parts.push(Buffer.from('\n'));
  }
  const buf = Buffer.concat(parts);
  fs.writeFileSync(out, buf);
  return buf;
}

function buildDeb(files, single, pngIcon) {
  const control = `Package: war-observe
Version: ${VERSION}
Section: games
Priority: optional
Architecture: amd64
Maintainer: WAR OBSERVE <noreply@war-observe.local>
Installed-Size: ${Math.round(files.reduce((s, [, d]) => s + d.length, 0) / 1024) + 96}
Depends: python3
Recommends: xdg-utils
Description: WAR OBSERVE — Операция «МЕРИДИАН»
 Наблюдательная игра о вымышленной войне: стратегическая карта на реальной
 географии, 3D-сражения на 2000 солдат и режим солдата от первого лица.
`;
  const desktop = `[Desktop Entry]
Type=Application
Name=WAR OBSERVE
Name[ru]=WAR OBSERVE — Операция «МЕРИДИАН»
Comment=Стратегическая карта и 3D-сражения
Comment[ru]=Наблюдайте за войной на реальной карте и в 3D
Exec=/opt/war-observe/war-observe
Icon=war-observe
Terminal=false
Categories=Game;StrategyGame;
StartupWMClass=war-observe
`;
  const launcherPath = path.join(REL, `${APP}-${VERSION}-linux-x64`);
  const launcher = fs.existsSync(launcherPath) ? fs.readFileSync(launcherPath) : Buffer.alloc(0);

  const dataEntries = [];
  for (const [name, data] of files) dataEntries.push({ name: `./opt/war-observe/app/${name}`, data });
  dataEntries.push({ name: './opt/war-observe/WAR-OBSERVE.html', data: single });
  dataEntries.push({ name: './opt/war-observe/war-observe', data: launcher, mode: 0o100755 });
  dataEntries.push({ name: './usr/share/applications/war-observe.desktop', data: Buffer.from(desktop) });
  dataEntries.push({ name: './usr/share/icons/hicolor/64x64/apps/war-observe.png', data: pngIcon });
  dataEntries.push({ name: './usr/share/icons/hicolor/scalable/apps/war-observe.svg', data: Buffer.from(ICON_SVG) });

  const controlEntries = [
    { name: './control', data: Buffer.from(control) },
    { name: './md5sums', data: Buffer.from(dataEntries.map((e) => `${sha256(e.data)}  ${e.name.replace(/^\.\//, '')}`).join('\n') + '\n') },
  ];

  const tmp = fs.mkdtempSync('/tmp/warobserve-deb-');
  const dataTarPath = path.join(tmp, 'data.tar.gz');
  const controlTarPath = path.join(tmp, 'control.tar.gz');
  const writeTar = (entries, outPath) => {
    const blocks = [];
    for (const { name, data, mode = 0o100644 } of entries) {
      const h = Buffer.alloc(512);
      h.write(name, 0, 100, 'utf8');
      h.write(mode.toString(8).padStart(7, '0') + '\0', 100);
      h.write('0'.padStart(7, '0') + '\0', 108);
      h.write('0'.padStart(7, '0') + '\0', 116);
      h.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
      h.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 136);
      h.write('        ', 148);
      h.write('0', 156);
      let sum = 0;
      for (const b of h) sum += b;
      h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
      blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
    }
    blocks.push(Buffer.alloc(1024));
    fs.writeFileSync(outPath, zlib.gzipSync(Buffer.concat(blocks), { level: 9 }));
  };
  writeTar(dataEntries, dataTarPath);
  writeTar(controlEntries, controlTarPath);

  const debPath = path.join(REL, `${APP.replace('-', '_')}_${VERSION}_amd64.deb`);
  writeAr(
    [
      { name: 'debian-binary', data: Buffer.from('2.0\n') },
      { name: 'control.tar.gz', data: fs.readFileSync(controlTarPath) },
      { name: 'data.tar.gz', data: fs.readFileSync(dataTarPath) },
    ],
    debPath
  );
  fs.rmSync(tmp, { recursive: true, force: true });
  log(`deb → ${path.relative(ROOT, debPath)} (${(fs.statSync(debPath).size / 1024).toFixed(0)} KiB)`);
  return debPath;
}

function buildWindowsInstaller(files, single) {
  // Windows: a normal zip with a real install script (PowerShell is built in).
  // install-windows.bat copies the game to %LOCALAPPDATA%\WarObserve and creates
  // a Start-menu shortcut; start-windows.bat just runs it.
  const installPs = [
    "$ErrorActionPreference = 'Stop'",
    "$src = Split-Path -Parent $MyInvocation.MyCommand.Path",
    "$root = Join-Path $env:LOCALAPPDATA 'WarObserve'",
    "if (Test-Path $root) { Remove-Item $root -Recurse -Force }",
    "Copy-Item $src $root -Recurse -Force",
    "$exe = Join-Path $root 'start-windows.bat'",
    "$shell = New-Object -ComObject WScript.Shell",
    "$lnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'WAR OBSERVE.lnk'",
    "$s = $shell.CreateShortcut($lnk)",
    "$s.TargetPath = $exe",
    "$s.WorkingDirectory = $root",
    "$s.IconLocation = 'shell32.dll,13'",
    "$s.Description = 'WAR OBSERVE'",
    "$s.Save()",
    "Write-Host ''",
    "Write-Host '  WAR OBSERVE installed to' $root -ForegroundColor Cyan",
    "Write-Host '  Shortcut added to the Start menu.' -ForegroundColor Cyan",
    "Write-Host ''",
    "Start-Process -FilePath $exe -WorkingDirectory $root",
    "Start-Sleep -Seconds 2",
  ].join('\r\n');

  const readme = [
    'WAR OBSERVE \u2014 \u041e\u043f\u0435\u0440\u0430\u0446\u0438\u044f \u00ab\u041c\u0415\u0420\u0418\u0414\u0418\u0410\u041d\u00bb ' + VERSION,
    '',
    '\u0423\u0441\u0442\u0430\u043d\u043e\u0432\u043a\u0430:',
    '  1. \u0420\u0430\u0441\u043f\u0430\u043a\u0443\u0439\u0442\u0435 \u0430\u0440\u0445\u0438\u0432 \u0432 \u043b\u044e\u0431\u0443\u044e \u043f\u0430\u043f\u043a\u0443.',
    '  2. \u0417\u0430\u043f\u0443\u0441\u0442\u0438\u0442\u0435 install-windows.bat (\u0443\u0441\u0442\u0430\u043d\u043e\u0432\u0438\u0442 \u0432 %LOCALAPPDATA%\\WarObserve \u0438 \u0441\u043e\u0437\u0434\u0430\u0441\u0442 \u044f\u0440\u043b\u044b\u043a \u0432 \u041f\u0443\u0441\u043a\u0435).',
    '  3. \u0418\u043b\u0438 \u0437\u0430\u043f\u0443\u0441\u043a\u0430\u0439\u0442\u0435 start-windows.bat \u043f\u0440\u044f\u043c\u043e \u0438\u0437 \u044d\u0442\u043e\u0439 \u043f\u0430\u043f\u043a\u0438.',
    '',
    '\u0418\u0433\u0440\u0430 \u043e\u0442\u043a\u0440\u043e\u0435\u0442\u0441\u044f \u0432 \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u0435. \u0418\u043d\u0442\u0435\u0440\u043d\u0435\u0442 \u043d\u0435 \u043d\u0443\u0436\u0435\u043d.',
    '\u0422\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044f Python 3 \u0438\u043b\u0438 Node.js (\u0434\u043b\u044f \u043b\u043e\u043a\u0430\u043b\u044c\u043d\u043e\u0433\u043e \u0441\u0435\u0440\u0432\u0435\u0440\u0430).',
  ].map(s => s.replace(/\\u([0-9a-f]{4})/g, (m, h) => JSON.parse('"\\u' + h + '"'))).join('\r\n');

  const extra = [
    ['WAR-OBSERVE.html', single],
    ['install-windows.bat', Buffer.from(
      '@echo off\r\ncd /d "%~dp0"\r\npowershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-windows.ps1"\r\npause\r\n', 'utf8')],
    ['install-windows.ps1', Buffer.from('\ufeff' + installPs, 'utf8')],
    ['start-windows.bat', Buffer.from(
      '@echo off\r\ncd /d "%~dp0"\r\nset PORT=8080\r\nstart "" http://localhost:%PORT%\r\npython -m http.server %PORT% 2>nul || npx serve -l %PORT%\r\n', 'utf8')],
    ['README-WINDOWS.txt', Buffer.from('\ufeff' + readme, 'utf8')],
  ];
  const zip = makeZip([...files, ...extra]);
  const out = path.join(REL, `${APP}-${VERSION}-windows.zip`);
  fs.writeFileSync(out, zip);
  log(`windows package → ${path.relative(ROOT, out)} (${(zip.length / 1024).toFixed(0)} KiB)`);
  return out;
}

// ------------------------------------------------------------------------ run
fs.mkdirSync(REL, { recursive: true });
const files = ensureDist();
const single = ensureSingle();
const icon = makePngIcon();
const artifacts = [
  buildWebZip(files, single),
  buildLinuxBinary(files, single),
  buildDeb(files, single, icon),
  buildWindowsInstaller(files, single),
];
const sums = artifacts.map((a) => `${sha256(fs.readFileSync(a))}  ${path.basename(a)}`).join('\n') + '\n';
fs.writeFileSync(path.join(REL, 'checksums.txt'), sums);
log('checksums.txt');
console.log('\nRelease artifacts in release/:');
for (const a of artifacts) console.log(' ', path.basename(a), (fs.statSync(a).size / 1024).toFixed(0) + ' KiB');
