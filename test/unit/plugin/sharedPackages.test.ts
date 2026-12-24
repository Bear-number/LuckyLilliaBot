import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { environmentIdentity, packageRoot, SharedPackages, withPackageRootLock } from '@/plugin/host/shared-packages'

vi.mock('node:fs/promises', async importOriginal => {
  const original = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...original,
    readFile: vi.fn(original.readFile),
    readlink: vi.fn(original.readlink),
    writeFile: vi.fn(original.writeFile),
  }
})

const children: ChildProcess[] = []
const coordinators: SharedPackages[] = []
const directories: string[] = []

async function directory() {
  const base = path.resolve('.tmp')
  await mkdir(base, { recursive: true })
  const root = await mkdtemp(path.join(base, 'shared-packages-'))
  directories.push(root)
  await mkdir(path.join(root, 'example'))
  await writeFile(path.join(root, 'example', 'package.json'), JSON.stringify({ name: 'example', version: '1.0.0' }))
  return root
}

function child(root: string, name: string, mode = 'peer') {
  const process = spawn(globalThis.process.execPath, ['--import', 'tsx', 'test/fixtures/plugins/shared-packages-child.mts', root, name, mode], {
    cwd: path.resolve('.'), stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
  })
  children.push(process)
  const messages: Record<string, any>[] = []
  let output = ''
  process.on('message', message => messages.push(message as Record<string, any>))
  process.stdout?.on('data', chunk => { output += chunk.toString() })
  process.stderr?.on('data', chunk => { output += chunk.toString() })
  const wait = async (event: string) => {
    await vi.waitFor(() => {
      if (process.exitCode !== null) throw new Error(`worker exited: ${output}`)
      expect(messages.some(message => message.event === event), output).toBe(true)
    }, { timeout: 10_000, interval: 20 })
    return messages.find(message => message.event === event)!
  }
  return { process, messages, wait }
}

async function kill(worker: ChildProcess) {
  if (worker.exitCode !== null || worker.signalCode) return
  const exited = new Promise<void>(resolve => worker.once('exit', () => resolve()))
  worker.kill('SIGKILL')
  await exited
}

afterEach(async () => {
  for (const worker of children.splice(0)) await kill(worker)
  for (const coordinator of coordinators.splice(0)) await coordinator.close()
  for (const root of directories.splice(0)) {
    await rm(root, { recursive: true, force: true })
    const canonical = process.platform === 'win32' ? root.toLowerCase() : root
    await rm(path.join(tmpdir(), 'llbot-plugin-peers', createHash('sha256').update(canonical).digest('hex')), { recursive: true, force: true })
  }
})

describe('shared plugin package processes', () => {
  it.each([false, true])('recovers local removals using the scanned path and the link itself (removed: %s)', async removed => {
    const root = await directory()
    const finish = vi.fn(async (_change, _applied) => ({ status: 'unchanged' as const, entries: [] }))
    const local = new SharedPackages({ roots: [root], instance: 'local-removal', async prepare() {}, finish, warn() {} })
    coordinators.push(local)
    await local.initialize(async () => {})
    // A dangling junction is still installed as a filesystem link; it has not been unlinked yet.
    if (!removed) await symlink(path.join(root, 'source-no-longer-present'), path.join(root, 'development-ai'), 'junction')
    const peer = JSON.parse(await readFile(path.join(root, '.llbot-packages', 'peers', `${local.id}.json`), 'utf8'))
    await writeFile(path.join(root, '.llbot-packages', 'pending.json'), JSON.stringify({
      change: { id: 'local-removal-pending', root: await packageRoot(root), name: '@example/plugin', directory: 'development-ai', kind: 'uninstall', initiator: local.id },
      applied: false, peers: [peer],
    }))
    await local.exclusive(root, async () => {})
    expect(finish).toHaveBeenCalledWith(expect.objectContaining({ directory: 'development-ai' }), removed)
  })

  it('keeps a live writer exclusive and releases its kernel lock on process death', async () => {
    const root = await directory()
    const holder = child(root, 'holder', 'lock')
    await holder.wait('locked')
    await expect(withPackageRootLock(root, async () => 'wrong', 0)).rejects.toThrow(/另一个实例|协调端点/)
    await kill(holder.process)
    expect(await withPackageRootLock(root, async () => 'released', 1000)).toBe('released')
  })

  it('prepares and finishes a real peer process before reporting a successful change', async () => {
    const root = await directory()
    const peer = child(root, '第二个实例')
    await peer.wait('ready')
    const local = new SharedPackages({ roots: [root], instance: 'first', async prepare() {},
      async finish() { return { status: 'unchanged', entries: [] } }, warn() {} })
    coordinators.push(local)
    await local.initialize(async () => {})
    const result = await local.exclusive(root, () => local.change({ root, name: 'example', kind: 'install', manifest: { version: '2.0.0' } }, async () => {
      await peer.wait('prepared')
      await writeFile(path.join(root, 'example', 'package.json'), JSON.stringify({ name: 'example', version: '2.0.0' }))
    }))
    expect(result.instances).toContainEqual(expect.objectContaining({ instance: '第二个实例', pid: peer.process.pid, status: 'reloaded' }))
    expect(await peer.wait('finished')).toMatchObject({ version: '2.0.0', applied: true })
  })

  it('holds a newly starting instance outside a directory while its writer owns the lock', async () => {
    const root = await directory()
    const holder = child(root, 'holder', 'lock')
    await holder.wait('locked')
    const newcomer = child(root, 'newcomer')
    await newcomer.wait('starting')
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(newcomer.messages.some(message => message.event === 'ready')).toBe(false)
    await kill(holder.process)
    await newcomer.wait('ready')
  })

  it('registers readonly readers outside the package root and refuses a writer before replacement', async () => {
    const root = await directory()
    const options = { roots: [root], async prepare() {}, async finish() { return { status: 'unchanged' as const, entries: [] } }, warn() {} }
    const writer = new SharedPackages({ ...options, instance: 'writer' })
    const reader = new SharedPackages({ ...options, instance: 'readonly-reader' })
    coordinators.push(writer, reader)
    await writer.initialize(async () => {})
    const write = (await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')).writeFile
    const denied = vi.spyOn(fs, 'writeFile').mockImplementation((...args: Parameters<typeof fs.writeFile>) => {
      if (String(args[0]).toLowerCase().startsWith(path.join(root, '.llbot-packages').toLowerCase()) && String(args[1]).includes(reader.id)) {
        return Promise.reject(Object.assign(new Error('read-only mount'), { code: 'EROFS' }))
      }
      return write(...args)
    })
    try { await reader.initialize(async () => {}) } finally { denied.mockRestore() }
    expect(reader.writable(root)).toBe(false)
    await expect(reader.exclusive(root, async () => {})).rejects.toThrow(/只读模式/)
    const replace = vi.fn(async () => {})
    await expect(writer.exclusive(root, () => writer.change({ root, name: 'example', kind: 'install', manifest: { version: '2.0.0' } }, replace))).rejects.toThrow(/readonly-reader.*只读模式/)
    expect(replace).not.toHaveBeenCalled()
    expect(JSON.parse(await readFile(path.join(root, 'example', 'package.json'), 'utf8')).version).toBe('1.0.0')
  })

  it('restores the old package after a writer dies between renames, then resumes surviving peers', async () => {
    const root = await directory()
    const observer = child(root, 'survivor')
    await observer.wait('ready')
    const writer = child(root, 'writer')
    await writer.wait('ready')
    writer.process.send({ action: 'crash-swap' })
    await writer.wait('mid-swap')
    await expect(readFile(path.join(root, 'example', 'package.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    // A heartbeat must never resume the peer while the original writer still holds its OS lock.
    await new Promise(resolve => setTimeout(resolve, 1100))
    expect(observer.messages.some(message => message.event === 'finished')).toBe(false)
    await kill(writer.process)
    expect(await observer.wait('finished')).toMatchObject({ version: '1.0.0', applied: false })
    expect(JSON.parse(await readFile(path.join(root, 'example', 'package.json'), 'utf8')).version).toBe('1.0.0')
    await vi.waitFor(async () => {
      await expect(readFile(path.join(root, '.llbot-packages', 'pending.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    })
  })

  it('prunes stale peer registrations whose PID was reused by an unrelated process when the endpoint refuses connections', async () => {
    const root = await directory()
    const net = await import('node:net')
    const closed = net.createServer()
    await new Promise<void>(resolve => closed.listen(0, '127.0.0.1', resolve))
    const closedPort = (closed.address() as net.AddressInfo).port
    await new Promise<void>(resolve => closed.close(() => resolve()))

    const local = new SharedPackages({ roots: [root], instance: 'writer', async prepare() {},
      async finish() { return { status: 'unchanged', entries: [] } }, warn() {} })
    coordinators.push(local)
    await local.initialize(async () => {})

    // Copy own host/environment and use the live current PID (simulating OS PID reuse) with a closed loopback port.
    const own = JSON.parse(await readFile(path.join(root, '.llbot-packages', 'peers', `${local.id}.json`), 'utf8'))
    const staleId = 'stale-reused-pid-peer'
    const stalePeer = { ...own, id: staleId, secret: 'stale-secret', pid: process.pid, port: closedPort }
    const staleFile = path.join(root, '.llbot-packages', 'peers', `${staleId}.json`)
    await writeFile(staleFile, JSON.stringify(stalePeer))

    const result = await local.exclusive(root, () => local.change({ root, name: 'example', kind: 'uninstall' }, async () => {}))
    expect(result.instances).toHaveLength(1)
    expect(result.instances[0].instance).toBe('writer')
    await expect(readFile(staleFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('refreshes its own peer file heartbeat mtime while running', async () => {
    const root = await directory()
    const local = new SharedPackages({
      roots: [root],
      instance: 'heartbeater',
      heartbeatInterval: 30,
      async prepare() {},
      async finish() { return { status: 'unchanged', entries: [] } },
      warn() {},
    })
    coordinators.push(local)
    await local.initialize(async () => {})

    const peerFile = path.join(root, '.llbot-packages', 'peers', `${local.id}.json`)
    const peerData = JSON.parse(await readFile(peerFile, 'utf8'))
    expect(peerData.heartbeat).toBe(30)

    const oldTime = new Date(Date.now() - 120_000)
    await utimes(peerFile, oldTime, oldTime)
    await vi.waitFor(async () => {
      const info = await stat(peerFile)
      expect(info.mtimeMs).toBeGreaterThan(oldTime.getTime() + 60_000)
    }, { timeout: 2000, interval: 20 })
  })

  it('auto-prunes expired foreign-host peer files while refusing active or legacy foreign peers with diagnostic details', async () => {
    const root = await directory()
    const local = new SharedPackages({
      roots: [root],
      instance: 'writer',
      async prepare() {},
      async finish() { return { status: 'unchanged', entries: [] } },
      warn() {},
    })
    coordinators.push(local)
    await local.initialize(async () => {})

    const peersDir = path.join(root, '.llbot-packages', 'peers')

    // 1. Fresh foreign peer with heartbeat -> refused with instance/host/pid/file details
    const freshFile = path.join(peersDir, 'foreign-fresh.json')
    await writeFile(freshFile, JSON.stringify({
      id: 'foreign-fresh',
      instance: 'old-container',
      pid: 42,
      host: 'other-container-host',
      environment: 'other-boot:pid:[1]:net:[1]',
      port: 34567,
      secret: 's1',
      heartbeat: 15_000,
    }))
    await expect(
      local.exclusive(root, () => local.change({ root, name: 'example', kind: 'uninstall' }, async () => {})),
    ).rejects.toThrow(/old-container.*host=other-container-host, pid=42.*foreign-fresh\.json/)

    // 2. Same foreign peer once its heartbeat expires (> 4 * 15_000ms) -> auto-pruned and update succeeds
    const expired = new Date(Date.now() - 120_000)
    await utimes(freshFile, expired, expired)
    const result = await local.exclusive(root, () => local.change({ root, name: 'example', kind: 'uninstall' }, async () => {}))
    expect(result.instances).toHaveLength(1)
    await expect(readFile(freshFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })

    // 3. Legacy foreign peer without heartbeat field -> still refused even with old mtime, with file path hint
    const legacyFile = path.join(peersDir, 'foreign-legacy.json')
    await writeFile(legacyFile, JSON.stringify({
      id: 'foreign-legacy',
      instance: 'legacy-container',
      pid: 99,
      host: 'legacy-host',
      environment: 'legacy-boot:pid:[2]:net:[2]',
      port: 34568,
      secret: 's2',
    }))
    await utimes(legacyFile, expired, expired)
    await expect(
      local.exclusive(root, () => local.change({ root, name: 'example', kind: 'uninstall' }, async () => {})),
    ).rejects.toThrow(/legacy-container.*host=legacy-host, pid=99.*foreign-legacy\.json/)
  })

  it('falls back deterministically on Linux chroots missing /proc/self/ns/pid or restricted /proc', async () => {
    const mockedReadFile = vi.mocked(fs.readFile)
    const mockedReadlink = vi.mocked(fs.readlink)

    try {
      // Case 1: Android Debian chroot (Issue #962) where /proc/self/ns/pid does not exist (ENOENT)
      mockedReadFile.mockImplementation((async (target: any) => {
        if (target === '/proc/sys/kernel/random/boot_id') return 'boot-1234\n'
        throw Object.assign(new Error(`unexpected ${String(target)}`), { code: 'ENOENT' })
      }) as any)
      mockedReadlink.mockImplementation((async (target: any) => {
        if (target === '/proc/self/ns/pid') {
          throw Object.assign(new Error("ENOENT: no such file or directory, readlink '/proc/self/ns/pid'"), { code: 'ENOENT' })
        }
        if (target === '/proc/self/ns/net') return 'net:[4026531840]'
        throw Object.assign(new Error(`unexpected ${String(target)}`), { code: 'ENOENT' })
      }) as any)

      const id1 = await environmentIdentity('linux')
      const id2 = await environmentIdentity('linux')
      expect(id1).toBe('boot-1234:pid-ns:ENOENT:net:[4026531840]')
      expect(id2).toBe(id1)

      // Case 2: Fully restricted sandbox where boot_id, ns/pid, and ns/net all fail
      mockedReadFile.mockRejectedValue(Object.assign(new Error('EACCES'), { code: 'EACCES' }))
      mockedReadlink.mockRejectedValue(Object.assign(new Error('EACCES'), { code: 'EACCES' }))
      const restricted1 = await environmentIdentity('linux')
      const restricted2 = await environmentIdentity('linux')
      expect(restricted1).toMatch(/^host:.+:EACCES:pid-ns:EACCES:net-ns:EACCES$/)
      expect(restricted2).toBe(restricted1)
    } finally {
      mockedReadFile.mockRestore()
      mockedReadlink.mockRestore()
    }
  })
})
