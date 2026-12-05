import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { _electron as electron } from 'playwright';
import feed from '../desktop/update-feed.cjs';

if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true') throw new Error('Run the native installer test on the disposable Windows CI runner.');

const root = process.cwd();
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const previous = '1.0.0';
const fixture = await mkdtemp(path.join(root, 'release', 'update-fixture-'));
const installDir = path.join(fixture, 'Installed Motion Labs');
const executable = path.join(installDir, 'Motion Labs.exe');
const candidate = path.join(root, 'release', 'Motion-Labs-Windows-x64-Setup.exe');
const previousInstaller = path.join(fixture, 'release', 'Motion-Labs-Windows-x64-Setup.exe');
const keys = generateKeyPairSync('ed25519');
const script = (code, variables = {}) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', code], {
  env: { ...process.env, ...variables }, encoding: 'utf8', timeout: 120000
}).trim();

let app;
let restarted;
try {
  for (const name of ['dist', 'desktop', 'package.json', 'package-lock.json']) {
    await cp(path.join(root, name), path.join(fixture, name), { recursive: true });
  }
  await symlink(path.join(root, 'node_modules'), path.join(fixture, 'node_modules'), 'junction');
  for (const name of ['package.json', 'package-lock.json']) {
    const pathname = path.join(fixture, name);
    const data = JSON.parse(await readFile(pathname, 'utf8'));
    data.version = previous;
    if (data.packages) data.packages[''].version = previous;
    await writeFile(pathname, JSON.stringify(data));
  }
  await writeFile(path.join(fixture, 'desktop/update-public-key.pem'), keys.publicKey.export({ type: 'spki', format: 'pem' }));
  execFileSync(process.execPath, [path.join(root, 'node_modules/electron-builder/cli.js'), '--config', 'desktop/builder.yml',
    '--win', '--x64', '--publish', 'never'], { cwd: fixture, stdio: 'inherit', timeout: 300000 });
  script('$p = Start-Process -FilePath $env:ML_FIXTURE_SETUP -ArgumentList ("/S /D=" + $env:ML_FIXTURE_DEST) -Wait -PassThru; exit $p.ExitCode', {
    ML_FIXTURE_SETUP: previousInstaller, ML_FIXTURE_DEST: installDir
  });

  const digest = createHash('sha512');
  for await (const bytes of createReadStream(candidate)) digest.update(bytes);
  const asset = { name: feed.artifactName(version, 'win32-x64'), size: (await stat(candidate)).size, sha512: digest.digest('hex') };
  const payload = Buffer.from(JSON.stringify({ schema: 1, version, assets: { 'win32-x64': asset } }));
  const signed = JSON.stringify({ payload: payload.toString('base64'), signature: sign(null, payload, keys.privateKey).toString('base64') });

  app = await electron.launch({ executablePath: executable, args: [], timeout: 30000 });
  await app.evaluate(({ app }, { signed, candidate, previous }) => {
    if (app.getVersion() !== previous) throw new Error('Expected the test bootstrap version.');
    const fs = process.mainModule.require('node:fs');
    const { Readable } = process.mainModule.require('node:stream');
    globalThis.fetch = async url => {
      if (String(url).endsWith('/update-manifest.json')) return new Response(signed);
      if (String(url).endsWith('-Windows-x64-Setup.exe')) return new Response(Readable.toWeb(fs.createReadStream(candidate)));
      return new Response(null, { status: 404 });
    };
  }, { signed, candidate, previous });
  let page = await app.firstWindow();
  const button = name => page.getByRole('button', { name, exact: true });
  await button('File menu').click();
  await page.getByRole('menuitem', { name: 'New project', exact: true }).click();
  await page.getByRole('textbox', { name: 'Project name' }).fill('Survives the signed update');
  await button('Create project').click();
  await button('Rename current project: Survives the signed update').waitFor();
  await button('Help menu').click();
  await page.getByRole('menuitem', { name: 'Check for updates', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Motion Labs updates' });
  await dialog.getByText(`Version ${version} is available`, { exact: false }).waitFor();
  await button('Download update').click();
  await button('Save and restart').click({ timeout: 120000 });
  const old = app.process();
  for (let attempt = 0; old.exitCode === null && attempt < 120; attempt++) await wait(250);
  assert.equal(old.exitCode, 0, 'Previous app did not exit cleanly.');
  app = undefined;

  const deadline = Date.now() + 120000;
  while (!restarted && Date.now() < deadline) {
    await wait(1000);
    restarted = Number(script(`$p = Get-Process -Name 'Motion Labs' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:ML_FIXTURE_APP -and $_.MainWindowTitle -like 'Motion Labs*' } | Select-Object -First 1
      if ($p -and (Get-Item $env:ML_FIXTURE_APP).VersionInfo.ProductVersion -match ('^' + [regex]::Escape($env:ML_FIXTURE_VERSION) + '(\.0)?$')) { $p.Id }`, {
      ML_FIXTURE_APP: executable, ML_FIXTURE_VERSION: version
    }));
  }
  assert.ok(restarted, 'The new installer did not replace and reopen the app at the same install path.');
  script('Stop-Process -Id ([int]$env:ML_FIXTURE_PID) -ErrorAction Stop', { ML_FIXTURE_PID: String(restarted) });
  restarted = undefined;
  await wait(500);
  app = await electron.launch({ executablePath: executable, args: [], timeout: 30000 });
  page = await app.firstWindow();
  assert.equal(await app.evaluate(({ app }) => app.getVersion()), version);
  await button('Rename current project: Survives the signed update').waitFor();
  console.log(`Signed Windows update ${previous} → ${version} replaced and restarted the installed app. The saved project survived.`);
} finally {
  await app?.close().catch(() => {});
  if (restarted) script('Stop-Process -Id ([int]$env:ML_FIXTURE_PID) -ErrorAction SilentlyContinue', { ML_FIXTURE_PID: String(restarted) });
  await rm(fixture, { recursive: true, force: true, maxRetries: 5 });
}
