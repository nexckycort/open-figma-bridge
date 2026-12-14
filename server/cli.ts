// Command-line subcommands: install, upgrade, uninstall, token.
// Without a subcommand the binary runs the MCP server over stdio.
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import {
  chmod,
  lstat,
  mkdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { loadToken, tokenPath } from './state.ts'
import { VERSION } from './version.ts'

const REPO = 'nexckycort/open-figma-bridge'
const MCP_NAME = 'figma-local'
/** Short command name; release assets keep the long name. */
export const CMD = 'ofb'

const say = (msg: string) => console.log(`\x1b[1m==>\x1b[0m ${msg}`)

function dataDir() {
  const base =
    process.platform === 'win32'
      ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
      : process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share')
  return join(base, 'open-figma-bridge')
}

export const pluginDir = () => join(dataDir(), 'plugin')

/** True when running as a `bun build --compile` executable rather than `bun server/index.ts`. */
const isCompiled = () => !/^bun(\.exe)?$/i.test(basename(process.execPath))

function serverCommand(): string[] {
  return isCompiled()
    ? [process.execPath]
    : [process.execPath, join(import.meta.dir, 'index.ts')]
}

function run(cmd: string[]) {
  const p = Bun.spawnSync(cmd, {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return {
    ok: p.exitCode === 0,
    out: `${p.stdout.toString()}${p.stderr.toString()}`.trim(),
  }
}

const has = (bin: string) => Bun.which(bin) !== null

async function writePlugin() {
  const { MANIFEST_JSON, MAIN_JS, UI_HTML } =
    await import('../plugin/dist/bundle.ts')
  const dir = pluginDir()
  await mkdir(join(dir, 'dist'), { recursive: true })
  await writeFile(join(dir, 'manifest.json'), MANIFEST_JSON)
  await writeFile(join(dir, 'dist', 'main.js'), MAIN_JS)
  await writeFile(join(dir, 'dist', 'ui.html'), UI_HTML)
  return join(dir, 'manifest.json')
}

interface Client {
  name: string
  bin: string
  get: string[]
  add: (server: string[]) => string[]
  remove: string[]
}

const CLIENTS: Client[] = [
  {
    name: 'Claude Code',
    bin: 'claude',
    get: ['claude', 'mcp', 'get', MCP_NAME],
    add: (server) => [
      'claude',
      'mcp',
      'add',
      '--scope',
      'user',
      MCP_NAME,
      '--',
      ...server,
    ],
    remove: ['claude', 'mcp', 'remove', '--scope', 'user', MCP_NAME],
  },
  {
    name: 'Codex',
    bin: 'codex',
    get: ['codex', 'mcp', 'get', MCP_NAME],
    add: (server) => ['codex', 'mcp', 'add', MCP_NAME, '--', ...server],
    remove: ['codex', 'mcp', 'remove', MCP_NAME],
  },
]

function registerClients() {
  const server = serverCommand()
  for (const c of CLIENTS) {
    if (!has(c.bin)) continue
    if (run(c.get).ok) {
      // Re-register so the entry always points at this binary.
      run(c.remove)
    }
    const r = run(c.add(server))
    say(
      r.ok
        ? `Registered "${MCP_NAME}" in ${c.name}`
        : `Could not register in ${c.name}: ${r.out}`
    )
  }
}

/** Binaries installed before the rename are called open-figma-bridge: give them an `ofb` link. */
async function linkShortName() {
  if (!isCompiled() || process.platform === 'win32') return
  const exe = realpathSync(process.execPath)
  if (basename(exe) === CMD) return
  const link = join(dirname(exe), CMD)
  const exists = await lstat(link).then(
    () => true,
    () => false
  )
  if (exists) return
  await symlink(exe, link).then(
    () => say(`Linked ${link} → ${exe}`),
    () => {}
  )
}

async function install(args: string[]) {
  const token = await loadToken()
  await linkShortName()
  const manifest = await writePlugin()
  say(`Plugin files written to ${dirname(manifest)}`)
  if (!args.includes('--no-clients')) registerClients()
  console.log(`
Open Figma Bridge ${VERSION} is installed.

1. In Figma Desktop: Plugins → Development → Import plugin from manifest…
   ${manifest}
2. Run "Open Figma Bridge" in your file and paste this pairing token once:
   ${token}
   (saved in ${tokenPath()}; print it again with: ${CMD} token)
3. Ask your agent to use the "${MCP_NAME}" MCP server.

Other MCP clients: command = ${serverCommand().join(' ')}
Update later with: ${CMD} upgrade`)
}

async function uninstall() {
  for (const c of CLIENTS) {
    if (has(c.bin) && run(c.get).ok) {
      const r = run(c.remove)
      say(
        r.ok
          ? `Removed "${MCP_NAME}" from ${c.name}`
          : `Could not remove from ${c.name}: ${r.out}`
      )
    }
  }
  await rm(dataDir(), { recursive: true, force: true })
  say(`Removed ${dataDir()}`)
  const exe = realpathSync(process.execPath)
  const files = new Set([process.execPath, exe, join(dirname(exe), CMD)])
  console.log(
    `\nThe pairing token is kept in ${tokenPath()}. Delete the binary with:\n  rm -f ${[...files].join(' ')}`
  )
}

// ---------------------------------------------------------------------------
// Self-update from GitHub Releases

function assetName(): string {
  const os = { linux: 'linux', darwin: 'macos', win32: 'windows' }[
    process.platform as string
  ]
  const arch = { x64: 'x64', arm64: 'arm64' }[process.arch as string]
  if (!os || !arch)
    throw Error(`No release binary for ${process.platform}/${process.arch}`)
  return `open-figma-bridge-${os}-${arch}${os === 'windows' ? '.exe' : ''}`
}

const parseVersion = (v: string) =>
  v.replace(/^v/, '').split(/[.-]/).slice(0, 3).map(Number)

function compareVersions(a: string, b: string) {
  const [x, y] = [parseVersion(a), parseVersion(b)]
  for (let i = 0; i < 3; i++)
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  return 0
}

async function latestTag(): Promise<string> {
  // /releases/latest redirects to /releases/tag/<tag>; avoids the rate-limited REST API.
  const r = await fetch(`https://github.com/${REPO}/releases/latest`, {
    redirect: 'manual',
  })
  const location = r.headers.get('location') || ''
  const tag = location.split('/').pop() || ''
  if (!/^v\d+\.\d+\.\d+/.test(tag)) throw Error('No release published yet')
  return tag
}

async function download(url: string): Promise<Uint8Array> {
  const r = await fetch(url)
  if (!r.ok) throw Error(`Download failed (${r.status}): ${url}`)
  return new Uint8Array(await r.arrayBuffer())
}

async function upgrade(args: string[]) {
  const flag = (name: string) => args.includes(name)
  const versionArg = args[args.indexOf('--version') + 1]
  const wanted = flag('--version') && versionArg ? versionArg : undefined
  const tag = wanted
    ? wanted.startsWith('v')
      ? wanted
      : `v${wanted}`
    : await latestTag()
  const newer = compareVersions(tag, VERSION) > 0
  if (flag('--check')) {
    console.log(
      newer
        ? `Update available: ${VERSION} → ${tag} (run: ${CMD} upgrade)`
        : `${CMD} ${VERSION} is up to date (latest ${tag})`
    )
    return
  }
  if (!newer && !flag('--force')) {
    console.log(
      `${CMD} ${VERSION} is up to date (latest ${tag}). Use --force to reinstall.`
    )
    return
  }
  if (!isCompiled())
    throw Error('Running from source: use git pull instead of upgrade')

  const asset = assetName()
  const base = `https://github.com/${REPO}/releases/download/${tag}`
  say(`Downloading ${asset} ${tag}...`)
  const [bin, sums] = await Promise.all([
    download(`${base}/${asset}`),
    download(`${base}/checksums.txt`),
  ])
  const expected = new TextDecoder()
    .decode(sums)
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .find(([, name]) => name === asset)?.[0]
  const actual = createHash('sha256').update(bin).digest('hex')
  if (!expected) throw Error(`checksums.txt has no entry for ${asset}`)
  if (expected !== actual) throw Error(`Checksum mismatch for ${asset}`)

  // Write next to the binary and rename over it: atomic on POSIX, and Windows allows renaming a running .exe.
  const target = realpathSync(process.execPath)
  const temp = `${target}.new`
  await writeFile(temp, bin)
  await chmod(temp, 0o755)
  if (process.platform === 'win32')
    await rename(target, `${target}.old`).catch(() => {})
  await rename(temp, target)
  say(`Upgraded ${VERSION} → ${tag} (sha256 ${actual.slice(0, 12)}…)`)
  // Refresh the plugin files and client registrations with the new binary.
  const refreshed = run([target, 'install', '--quiet'])
  if (!refreshed.ok) console.error(refreshed.out)
  say(
    'Plugin files refreshed. Reopen the plugin in Figma to load the new version.'
  )
}

// ---------------------------------------------------------------------------

export const HELP = `Open Figma Bridge ${VERSION}: local MCP server (stdio) for Figma.

Usage: ${CMD} [command]

Commands:
  (none)        run the MCP server over stdio (what MCP clients launch)
  install       write the Figma plugin files, create the pairing token and
                register "${MCP_NAME}" in Claude Code / Codex when installed
                (--no-clients to skip registration)
  upgrade       update to the latest GitHub release (--check, --force, --version vX.Y.Z)
  uninstall     remove client registrations and plugin files
  token         print the pairing token
  version       print the version

Pairing token: ${tokenPath()}
Plugin files:  ${pluginDir()}
Environment:   FIGMA_BRIDGE_PORT (default 3055), FIGMA_BRIDGE_STATE_DIR (default ~/.open-figma-bridge)`

/** Runs a subcommand and returns true, or returns false when the MCP server should start. */
export async function runCli(argv: string[]): Promise<boolean> {
  const [command, ...args] = argv
  switch (command) {
    case undefined:
      return false
    case 'install':
      if (args.includes('--quiet')) {
        await loadToken()
        await linkShortName()
        await writePlugin()
        if (!args.includes('--no-clients')) registerClients()
      } else {
        await install(args)
      }
      return true
    case 'upgrade':
      await upgrade(args)
      return true
    case 'uninstall':
      await uninstall()
      return true
    case 'token':
    case '--print-token':
      console.log(await loadToken())
      return true
    case 'version':
    case '--version':
      console.log(VERSION)
      return true
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP)
      return true
    default:
      console.error(`Unknown command "${command}".\n\n${HELP}`)
      process.exit(2)
      return true
  }
}
