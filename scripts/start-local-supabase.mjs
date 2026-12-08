import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { release } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const projectRoot = realpathSync(process.cwd());
const cliPackage = join(projectRoot, 'node_modules', 'supabase');
const cli = join(cliPackage, JSON.parse(readFileSync(join(cliPackage, 'package.json'), 'utf8')).bin.supabase);
const args = process.argv.slice(2);
const dockerHost = 'unix:///var/run/docker.sock';
const dockerEnv = { ...process.env, DOCKER_HOST: dockerHost };
delete dockerEnv.DOCKER_CONTEXT;
delete dockerEnv.DOCKER_TLS_VERIFY;
delete dockerEnv.DOCKER_CERT_PATH;

function runCli(env = process.env) {
  const result = spawnSync(process.execPath, [cli, 'start', ...args], { cwd: projectRoot, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Supabase CLI start failed.');
}

function docker(...command) {
  const result = spawnSync('docker', ['--host', dockerHost, ...command], { env: dockerEnv, encoding: 'utf8', timeout: 30_000 });
  if (result.status !== 0) throw new Error(result.stderr?.trim() || result.error?.message || 'Local Docker command failed.');
  return result.stdout.trim();
}

async function waitFor(check, message, timeout = 90_000) {
  const deadline = Date.now() + timeout;
  do {
    const value = check();
    if (value) return value;
    await delay(1000);
  } while (Date.now() < deadline);
  throw new Error(message);
}

function dockerPlatform() {
  const result = spawnSync('docker', ['--host', dockerHost, 'info', '--format', '{{.OperatingSystem}}'], {
    env: dockerEnv, encoding: 'utf8', timeout: 3000,
  });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

function projectContainers(projectId) {
  const ids = docker(
    'container', 'ls', '-aq',
    '--filter', 'label=com.supabase.cli.project=' + projectId,
    '--filter', 'label=com.supabase.cli.workdir=' + projectRoot,
  ).split(/\s+/).filter(Boolean);
  return ids.length ? JSON.parse(docker('container', 'inspect', ...ids)) : [];
}

function limitRestarts(containers) {
  const ids = containers.filter(({ HostConfig }) => ['always', 'unless-stopped'].includes(HostConfig.RestartPolicy.Name))
    .map(({ Id }) => Id);
  if (ids.length) docker('container', 'update', '--restart=on-failure:3', ...ids);
}

function ready(container) {
  const { State } = container;
  return State.Running && !State.Restarting && (!State.Health || State.Health.Status === 'healthy');
}

async function main() {
  if (!/microsoft/i.test(release()) || args.some(arg => ['--help', '-h', '--version', '-v'].includes(arg))) {
    runCli();
    return;
  }

  // Start Docker Desktop only when the usual local socket is not ready yet.
  let platform = dockerPlatform();
  if (!platform) {
    const launch = spawnSync('docker.exe', ['desktop', 'start', '--detach'], { stdio: 'ignore', timeout: 20_000 });
    if (launch.error?.code !== 'ENOENT') {
      platform = await waitFor(dockerPlatform, 'Docker Desktop did not become available through the Ubuntu Docker socket.');
    }
  }
  if (!platform?.startsWith('Docker Desktop')) {
    runCli(platform ? dockerEnv : process.env);
    return;
  }

  const config = readFileSync(join(projectRoot, 'supabase', 'config.toml'), 'utf8');
  const projectId = config.match(/^project_id\s*=\s*"([\w-]+)"\s*(?:#.*)?$/m)?.[1];
  if (!projectId) throw new Error('The local Supabase project ID could not be read from supabase/config.toml.');

  const existing = projectContainers(projectId);
  if (args.length || !existing.length) {
    runCli(dockerEnv);
    limitRestarts(projectContainers(projectId));
    return;
  }

  // On Desktop, start existing containers only after their Ubuntu mounts are ready.
  const database = existing.find(({ Name }) => Name === '/supabase_db_' + projectId);
  if (!database) throw new Error('The local stack is missing its PostgreSQL container.');
  const stopped = existing.filter(({ State }) => !State.Running);
  const mounts = stopped.flatMap(({ Mounts }) => Mounts.filter(({ Type }) => Type === 'bind'));
  const bindFiles = mounts.filter(({ Destination }) => [
    '/etc/postgresql-custom/pgsodium_root.key', '/home/kong/kong.yml',
    '/home/kong/localhost.crt', '/home/kong/localhost.key', '/var/run/docker.sock',
  ].includes(Destination));
  await waitFor(() => bindFiles.every(mount => {
    const desktopRoot = '/run/desktop/mnt/host/wsl/';
    const source = mount.Source.startsWith(desktopRoot) ? '/mnt/wsl/' + mount.Source.slice(desktopRoot.length) : mount.Source;
    const stat = statSync(source, { throwIfNoEntry: false });
    return mount.Destination === '/var/run/docker.sock' ? stat?.isSocket() : stat?.isFile();
  }), 'Ubuntu has not published the existing Supabase key, certificate, configuration or Docker socket.');

  limitRestarts(existing);
  if (!database.State.Running) docker('container', 'start', database.Id);
  await waitFor(() => ready(JSON.parse(docker('container', 'inspect', database.Id))[0]), 'Local PostgreSQL did not become healthy.');

  const dependencies = stopped.filter(({ Id }) => Id !== database.Id).map(({ Id }) => Id);
  if (dependencies.length) docker('container', 'start', ...dependencies);
  await waitFor(() => {
    const current = projectContainers(projectId);
    return current.length === existing.length && current.every(ready);
  }, 'One or more local Supabase services did not become healthy.');
  console.log('Local Supabase is running. Use pnpm db:status for connection details.');
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

