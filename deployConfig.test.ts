import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, writeFileSync, existsSync } from 'fs';
import { spawn, spawnSync } from 'child_process';
import http from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';

/**
 * The hard rule: a server needs nothing but docker-compose.yml (and .env for
 * what differs): the Caddyfile is part of the caddy service in it, written
 * out when the container starts (0.800.0). These checks keep that Caddyfile,
 * the compose file and .env.example saying the same thing: the choice of
 * certificate (TLS_MODUS), where the files are read from, and the ports.
 */

const compose = readFileSync('docker-compose.yml', 'utf8');

/** The script of the caddy service as a shell gets it: the indent gone and `$$` unescaped. */
function caddyScript(): string {
  const block = compose.match(/command:\n\s+- sh\n\s+- -c\n\s+- \|\n((?:        .*\n|\n)+)/);
  if (!block) throw new Error('geen start-check in docker-compose.yml');
  return block[1]
    .split('\n')
    .map((line) => line.slice(8))
    .join('\n')
    .replace(/\$\$/g, '$');
}

/** The Caddyfile the caddy service writes before it starts Caddy. */
function caddyfileUitCompose(): string {
  const m = caddyScript().match(/cat > \/tmp\/Caddyfile <<'CADDYFILE'\n([\s\S]*?)\nCADDYFILE\n/);
  if (!m) throw new Error('geen Caddyfile in docker-compose.yml');
  return m[1];
}

const caddyfile = caddyfileUitCompose();

const envExample = readFileSync('.env.example', 'utf8');

describe('certificate choice (TLS_MODUS)', () => {
  it('the Caddyfile imports the snippet TLS_MODUS names and falls back to intern', () => {
    expect(caddyfile).toMatch(/import tls_\{\$TLS_MODUS:intern\}/);
    expect(caddyfile).toMatch(/\(tls_intern\) \{[^}]*tls internal/);
  });

  it('the bestand snippet reads the files the compose file mounts', () => {
    expect(caddyfile).toMatch(/\(tls_bestand\) \{\s*tls \/certs\/rooster\.pem \/certs\/rooster\.key\s*\}/);
    expect(compose).toContain('./certs:/certs:ro');
  });

  it('the compose file hands TLS_MODUS on to caddy, intern when left out', () => {
    expect(compose).toContain('TLS_MODUS: "${TLS_MODUS:-intern}"');
  });

  it('.env.example documents TLS_MODUS with the certificate file names', () => {
    expect(envExample).toMatch(/^TLS_MODUS=bestand$/m);
    expect(envExample).toContain('certs/rooster.pem');
    expect(envExample).toContain('certs/rooster.key');
  });
});

describe('one file is the installation (0.800.0)', () => {
  it('the compose file mounts no Caddyfile and no file of the repository but its folders', () => {
    const mounts = [...compose.matchAll(/^\s+- (\.[^\s:]*|\$\{DATA_DIR[^}]*\}):/gm)].map((m) => m[1]);
    expect([...mounts].sort()).toEqual(['./certs', '${DATA_DIR:-./data}'].sort());
    expect(compose).not.toMatch(/Caddyfile:\/etc\/caddy/);
  });

  it('listens on 443 unless APP_PORT says otherwise: published, handed to caddy, and in the site address', () => {
    expect(compose).toContain('- "${APP_PORT:-443}:${APP_PORT:-443}"');
    expect(compose).toContain('APP_PORT: "${APP_PORT:-443}"');
    expect(caddyfile).toContain('https://:{$APP_PORT:443} {');
    expect(caddyfile).toContain('redir https://{host}:{$APP_PORT:443}{uri} 308');
    expect(compose).not.toContain('8010}');
  });

  it('.env.example gives a NAS that uses 443 itself the way out', () => {
    expect(envExample).toMatch(/^# APP_PORT=8010$/m);
  });

  // The real thing, when a Caddy binary is at hand (CADDY_BIN, or caddy on the PATH): the file it writes is one Caddy accepts.
  const caddy = process.env.CADDY_BIN || 'caddy';
  const heeftCaddy = spawnSync(caddy, ['version'], { encoding: 'utf8' }).status === 0;
  // A skipped check looks like a passing one: say so, and let a release run insist on it (REQUIRE_CADDY=true).
  if (!heeftCaddy) console.warn('[deployConfig] geen Caddy gevonden (CADDY_BIN of caddy op het PATH): de Caddyfile in het compose-bestand is niet gevalideerd');
  it('has a Caddy to validate the compose file with when a release asks for it (REQUIRE_CADDY=true)', () => {
    if (process.env.REQUIRE_CADDY === 'true') expect(heeftCaddy).toBe(true);
  });
  it.skipIf(!heeftCaddy)('the Caddyfile in the compose file is valid for Caddy, with and without the own certificate', () => {
    const map = mkdtempSync(join(tmpdir(), 'caddyfile-'));
    const bestand = join(map, 'Caddyfile');
    writeFileSync(bestand, caddyfile);
    const sleutels = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=rooster.test', '-keyout', join(map, 'rooster.key'), '-out', join(map, 'rooster.pem')], { encoding: 'utf8' });
    expect(sleutels.status).toBe(0);
    for (const tlsModus of ['intern', 'bestand']) {
      const r = spawnSync(caddy, ['validate', '--config', bestand, '--adapter', 'caddyfile'], {
        encoding: 'utf8',
        env: { ...process.env, TLS_MODUS: tlsModus, APP_PORT: '443', BASE_PATH: '/achterwacht', XDG_DATA_HOME: map, XDG_CONFIG_HOME: map },
      });
      // The certificate is read from /certs, which a test machine does not have: only that may be what fails.
      const fout = `${r.stdout}${r.stderr}`;
      if (tlsModus === 'intern') expect(r.status, fout).toBe(0);
      else if (r.status !== 0) expect(fout).toContain('/certs/rooster');
    }
  });

  // The limits on a request body, run for real: 1 MB for everything, 32 MB for the restore of a backup, which
  // carries the backup file (lib/dbBackupTerugzetten.ts). The site is the compose file's, over plain HTTP to a
  // stand-in for the app that answers 200 to whatever reaches it.
  it.skipIf(!heeftCaddy)('lets a backup of a few MB through to the restore only, and keeps every other request at 1 MB', async () => {
    const app = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => res.end('ok'));
    });
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    const appPoort = (app.address() as AddressInfo).port;
    const vrij = http.createServer();
    await new Promise<void>((r) => vrij.listen(0, '127.0.0.1', r));
    const poort = (vrij.address() as AddressInfo).port;
    await new Promise<void>((r) => vrij.close(() => r()));

    const site = caddyfile.match(/https:\/\/:\{\$APP_PORT:443\} \{\n([\s\S]*?)\n\}\n?$/);
    expect(site, 'het blok van de site in de Caddyfile').toBeTruthy();
    const blok = site![1]
      .split('\n')
      .filter((l) => !/import tls_|redir @buitenSubmap|@buitenSubmap/.test(l))
      .join('\n')
      .replace(/reverse_proxy web:3000/, `reverse_proxy 127.0.0.1:${appPoort}`);
    const map = mkdtempSync(join(tmpdir(), 'caddy-body-'));
    const bestand = join(map, 'Caddyfile');
    writeFileSync(bestand, `{\n  admin off\n  auto_https off\n}\nhttp://127.0.0.1:${poort} {\n${blok}\n}\n`);
    const proces = spawn(caddy, ['run', '--config', bestand, '--adapter', 'caddyfile'], { env: { ...process.env, XDG_DATA_HOME: map, XDG_CONFIG_HOME: map } });
    const stuur = (pad: string, bytes: number) =>
      new Promise<number>((resolve) => {
        const req = http.request({ host: '127.0.0.1', port: poort, path: pad, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': bytes } }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        req.on('error', () => resolve(0));
        req.end(Buffer.alloc(bytes, 0x61));
      });
    try {
      // Until Caddy listens.
      for (let i = 0; i < 50 && (await stuur('/', 10)) !== 200; i++) await new Promise((r) => setTimeout(r, 100));
      const vijfMB = 5 * 1024 * 1024;
      expect(await stuur('/api/admin/back-up/terugzetten', vijfMB)).toBe(200);
      expect(await stuur('/achterwacht/api/admin/back-up/terugzetten', vijfMB)).toBe(200);
      expect(await stuur('/api/planner/periods', vijfMB)).toBe(413);
      expect(await stuur('/api/admin/back-up/terugzetten/x', vijfMB)).toBe(413);
      expect(await stuur('/api/admin/back-up/terugzetten', 40 * 1024 * 1024)).toBe(413);
      expect(await stuur('/api/planner/periods', 900 * 1024)).toBe(200);
    } finally {
      proces.kill();
      await new Promise<void>((r) => app.close(() => r()));
    }
  }, 30_000);
});

describe('port 80 (HTTP_PORT)', () => {
  it('is published on every interface on port 80 without any .env, and HTTP_PORT moves it', () => {
    expect(compose).toContain('- "${HTTP_PORT:-80}:80"');
    expect(compose).not.toContain('127.0.0.1:}');
  });

  it('.env.example documents HTTP_PORT as the way out for a NAS that has port 80 taken', () => {
    expect(envExample).toMatch(/^# HTTP_PORT=8080$/m);
  });
});

/**
 * The caddy service starts through a small shell check that names, in Dutch,
 * a wrong TLS_MODUS or missing certificate files, and then hands over to
 * Caddy. Run here as the compose file has it: `$$` unescaped, and the final
 * `exec caddy` swapped for a marker, so a green test also proves the
 * check never keeps Caddy from starting.
 */
function startCheck(): string {
  return caddyScript()
    .replace(/cat > \/tmp\/Caddyfile <<'CADDYFILE'\n[\s\S]*?\nCADDYFILE\n/, '')
    .replace(/exec caddy run .*/, 'echo CADDY-GESTART');
}

function runCheck(env: Record<string, string>): { stdout: string; stderr: string } {
  const result = spawnSync('sh', ['-c', startCheck()], { env: { ...process.env, ...env }, encoding: 'utf8' });
  return { stdout: result.stdout, stderr: result.stderr };
}

describe('start check of caddy', () => {
  const map = mkdtempSync(join(tmpdir(), 'certs-'));
  writeFileSync(join(map, 'rooster.pem'), 'x');
  writeFileSync(join(map, 'rooster.key'), 'x');
  const legeMap = mkdtempSync(join(tmpdir(), 'certs-leeg-'));

  it('says nothing and starts Caddy with the own CA', () => {
    const r = runCheck({ TLS_MODUS: 'intern', CERTS_DIR: legeMap });
    expect(r.stderr).toBe('');
    expect(r.stdout).toContain('CADDY-GESTART');
  });

  it('says nothing when both certificate files are there', () => {
    const r = runCheck({ TLS_MODUS: 'bestand', CERTS_DIR: map });
    expect(r.stderr).toBe('');
    expect(r.stdout).toContain('CADDY-GESTART');
  });

  it('names the missing certificate file, and still hands over to Caddy', () => {
    const r = runCheck({ TLS_MODUS: 'bestand', CERTS_DIR: legeMap });
    expect(r.stderr).toContain('certs/rooster.pem ontbreekt');
    expect(r.stderr).toContain('certs/rooster.key ontbreekt');
    expect(r.stdout).toContain('CADDY-GESTART');
  });

  it.each(['Bestand', 'file', 'intren'])('names a TLS_MODUS that does not exist (%s)', (waarde) => {
    const r = runCheck({ TLS_MODUS: waarde, CERTS_DIR: map });
    expect(r.stderr).toContain(`TLS_MODUS="${waarde}" bestaat niet`);
    expect(r.stderr).toContain('bestand of intern');
    expect(r.stdout).toContain('CADDY-GESTART');
  });
});

describe('the installation files in the image', () => {
  it('the Dockerfile puts the compose file and the IT guide in /app/installatie', () => {
    const dockerfile = readFileSync('Dockerfile', 'utf8');
    expect(dockerfile).toContain('COPY docker-compose.yml docs/installatie-it.md /app/installatie/');
  });

  it('those files exist and the build context does not leave them out', () => {
    const dockerignore = readFileSync('.dockerignore', 'utf8').split('\n').map((l) => l.trim());
    for (const file of ['docker-compose.yml', 'docs/installatie-it.md']) {
      expect(existsSync(file)).toBe(true);
      expect(dockerignore).not.toContain(file);
      expect(dockerignore).not.toContain(file.split('/')[0]);
    }
  });

  it('the guide tells how to take them out of the image', () => {
    const gids = readFileSync('docs/installatie-it.md', 'utf8');
    expect(gids).toContain('--entrypoint tar $IMAGE -cf - -C /app/installatie .');
  });
});

/**
 * The workflows (0.111.0): a release checks everything before `stable` moves, and the jobs that run the packages of
 * the lockfiles hold no write rights and no stored git credentials.
 */
describe('the workflows', () => {
  const release = readFileSync('.github/workflows/release.yml', 'utf8');
  const images = readFileSync('.github/workflows/images.yml', 'utf8');

  it('the release checks the images and the tag before it moves stable', () => {
    const controle = release.indexOf('name: Check the images and the tag');
    const stable = release.indexOf('name: Point stable at this version');
    expect(controle).toBeGreaterThan(-1);
    expect(stable).toBeGreaterThan(controle);
    // The AIOS's solver is one of the images that must exist, from 0.74.0 on.
    expect(release.slice(controle, stable)).toMatch(/images="\$images aios-solver"/);
    expect(release.slice(controle, stable)).toContain('Tag $tag bestaat niet');
  });

  // 1.1.1: the Caddy checks above skipped themselves everywhere, GitHub included, so a broken Caddyfile shipped unseen.
  it('the app tests on GitHub run with a Caddy, checked by its sha512, and insist on it', () => {
    const job = images.slice(images.indexOf('\n  test-app:'), images.indexOf('\n  test-solver:'));
    const caddy = job.indexOf('name: Caddy voor de controle van de Caddyfile');
    const vitest = job.indexOf('- run: npx vitest run');
    expect(caddy).toBeGreaterThan(-1);
    expect(vitest).toBeGreaterThan(caddy);
    expect(job.slice(caddy, vitest)).toMatch(/sha512sum -c -/);
    expect(job.slice(caddy, vitest)).toMatch(/caddy_\d+\.\d+\.\d+_linux_amd64\.tar\.gz/);
    expect(job.slice(vitest)).toMatch(/REQUIRE_CADDY: 'true'/);
  });

  it('only a job that pushes an image may write packages; the workflow itself writes nothing', () => {
    const werk = images.slice(images.indexOf('\npermissions:'), images.indexOf('\nconcurrency:'));
    expect(werk).toContain('contents: read');
    expect(werk).not.toContain('write');
    const jobs = images.slice(images.indexOf('\njobs:'));
    const delen = jobs.split(/\n  (?=[a-z-]+:\n)/).slice(1);
    const packagesWrite = delen.filter((d) => /packages: write/.test(d)).map((d) => d.split(':')[0]);
    expect(packagesWrite).toEqual(['build']);
  });

  // 2.28.0: the tests run on Debian, the image is Alpine. A native module that does not load there showed on the server only.
  it('every image is started once, without a network, before it is pushed', () => {
    const job = images.slice(images.indexOf('\n  build:'), images.indexOf('\n  tag:'));
    const start = job.indexOf('docker run -d --name proef --network none');
    expect(start).toBeGreaterThan(job.indexOf('load: true'));
    expect(job.indexOf('push: true')).toBeGreaterThan(start);
    const stap = job.slice(start, job.indexOf('push: true'));
    expect(stap).toMatch(/!= healthy \] \|\| grep -q 'continuing startup' proef\.log; then[\s\S]*exit 1/);
    // What the check looks for is what the start script really says.
    expect(readFileSync('docker-entrypoint.sh', 'utf8')).toContain('Seed step failed - continuing startup.');
  });

  it('the image installs without a compiler, on modules made ready for Alpine', () => {
    // `npm ci` compiles a package with a binding.gyp whatever the package itself says; the first build of 2.28.0 broke on that.
    const dockerfile = readFileSync('Dockerfile', 'utf8');
    expect(dockerfile).not.toMatch(/apk add[^\n]*(python3|g\+\+|make)/);
    const regels = dockerfile.match(/^RUN npm (?:ci|prune).*$/gm) ?? [];
    expect(regels).toHaveLength(2);
    for (const regel of regels) expect(regel).toContain('--ignore-scripts');
    for (const bestand of ['better-sqlite3/prebuilds/linuxmusl-x64.node', 'bcrypt/prebuilds/linux-x64/bcrypt.musl.node']) {
      expect(existsSync(`node_modules/${bestand}`), bestand).toBe(true);
    }
  });

  it('the tests run on the Node version of the image', () => {
    const image = [...readFileSync('Dockerfile', 'utf8').matchAll(/^FROM node:(\d+)-alpine/gm)].map((m) => m[1]);
    expect(image).toHaveLength(2);
    expect(new Set([...image, images.match(/container: node:(\d+)\n/)?.[1]]).size).toBe(1);
  });

  it('every checkout keeps no git credentials', () => {
    for (const bron of [images, release]) {
      const checkouts = bron.match(/uses: actions\/checkout@[^\n]*\n(\s+with:\n(\s+[a-z-]+: [^\n]*\n)+)?/g) ?? [];
      expect(checkouts.length).toBeGreaterThan(0);
      for (const c of checkouts) expect(c).toContain('persist-credentials: false');
    }
  });
});

describe('the networks (2.28.0)', () => {
  const services = compose.slice(compose.indexOf('\nservices:'), compose.indexOf('\nnetworks:'));
  const netten = (naam: string) => {
    const blok = services.split(/\n  (?=[a-z-]+:\n)/).find((d) => d.startsWith(`${naam}:\n`))!;
    return [...(blok.match(/\n    networks:\n((?:      - .*\n)+)/)?.[1] ?? '').matchAll(/- (\S+)/g)].map((m) => m[1]);
  };

  it('the solvers are on a network without a way out, and on no other', () => {
    expect(netten('solver')).toEqual(['solvers']);
    expect(netten('aios-solver')).toEqual(['solvers']);
    expect(compose.slice(compose.indexOf('\nnetworks:'))).toMatch(/\n  solvers:\n    driver: bridge\n    internal: true\n/);
  });

  it('the app reaches the solvers and Gmail, caddy only the app', () => {
    expect(netten('web')).toEqual(['internal', 'solvers']);
    expect(netten('caddy')).toEqual(['internal']);
  });
});

describe('the size of a request body', () => {
  // proxy.ts makes Next buffer every /api body and cut it off past proxyClientMaxBodySize, 10 MB unless set: the
  // restore of a backup would arrive cut off. tests/e2e/back-up.e2e.ts sends one of more than 10 MB through the app.
  it('Next buffers at least what the restore of a backup may carry', async () => {
    const { MAX_BACKUP_UPLOAD_BYTES } = await import('./lib/api-errors');
    const config = readFileSync('next.config.js', 'utf8');
    const m = config.match(/proxyClientMaxBodySize:\s*'(\d+)mb'/);
    expect(m, 'proxyClientMaxBodySize in next.config.js').toBeTruthy();
    expect(Number(m![1]) * 1024 * 1024).toBeGreaterThanOrEqual(MAX_BACKUP_UPLOAD_BYTES);
  });
});

describe('the web server', () => {
  it('does not announce itself with an X-Powered-By header', () => {
    expect(readFileSync('next.config.js', 'utf8')).toMatch(/poweredByHeader:\s*false/);
  });

  it('lets nobody keep an answer with names or addresses (2.100.0)', async () => {
    const { default: config } = await import('./next.config.js');
    const api = (await config.headers()).find((h: { source: string }) => h.source === '/api/:path*');
    expect(api?.headers).toEqual([{ key: 'Cache-Control', value: 'no-store' }]);
  });
});

describe('the build context and the start', () => {
  const dockerignore = readFileSync('.dockerignore', 'utf8').split('\n').map((l) => l.trim());

  it('keeps every secret pattern of .gitignore out of the image, as well', () => {
    // A build from the source (docker compose up --build) copies the folder: a private key or a
    // certificate that git ignores would travel into the image.
    for (const patroon of ['*.pem', '*.key', '*.crt']) {
      expect(readFileSync('.gitignore', 'utf8')).toContain(patroon);
      expect(dockerignore, patroon).toContain(patroon);
      expect(dockerignore, `**/${patroon}`).toContain(`**/${patroon}`);
    }
    expect(dockerignore).toContain('certs');
  });

  it('starts Next itself, so that SIGTERM reaches it', () => {
    const entrypoint = readFileSync('docker-entrypoint.sh', 'utf8');
    const laatste = entrypoint.trim().split('\n').filter((l) => !l.trim().startsWith('#')).pop()!;
    // npm stays between as a parent that passes no signal on; reproduced: the server was left running.
    expect(laatste).not.toMatch(/\bnpm\b/);
    expect(laatste).toMatch(/^exec .*next start/);
  });

  it('re-owns the data folder without following links', () => {
    expect(readFileSync('docker-entrypoint.sh', 'utf8')).toMatch(/chown -R -h node:node \/data/);
  });

  // 2.25.2: with the default rights every account on the server could read the database and its copies.
  it('closes the data folder to every account but the app, before it hands over to the app', () => {
    const regels = readFileSync('docker-entrypoint.sh', 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '' && !l.startsWith('#'));
    const overdracht = regels.findIndex((l) => l.startsWith('exec su-exec node'));
    expect(overdracht).toBeGreaterThan(-1);
    for (const regel of ['umask 077', 'chmod 700 /data']) {
      const plek = regels.indexOf(regel);
      expect(plek, regel).toBeGreaterThan(-1);
      // Before su-exec: as root the folder can be changed whoever owns it, and the app inherits the umask.
      expect(plek, regel).toBeLessThan(overdracht);
    }
  });
});

// 1.6.1: an installation was made from this file alone, without the handleiding. What only the handleiding
// said therefore travels in the one file people open.
describe('the compose file says what it does not arrange (1.6.1)', () => {
  const kop = compose.slice(0, compose.indexOf('x-logging:'));
  it('names the certificate, the backup and updating, and where the handleiding is', () => {
    expect(kop).toMatch(/TLS_MODUS=bestand/);
    expect(kop).toMatch(/Back-up/);
    expect(kop).toMatch(/back-upwachtwoord op een plek buiten deze machine/);
    expect(kop).toMatch(/docker compose pull.*niet dit bestand/);
    expect(kop).toMatch(/installatie-it\.md/);
    expect(kop).toMatch(/\/app\/installatie/);
  });
  it('is comment only, so an installed file stays valid', () => {
    expect(kop.split('\n').filter((l) => l.trim() !== '' && !l.startsWith('#'))).toEqual([]);
  });
});
