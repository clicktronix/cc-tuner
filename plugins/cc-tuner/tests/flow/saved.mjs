// Run by test_saved.sh: node saved.mjs <root> [filter]. Prints PASS and FAIL lines.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { spawnSync } from 'node:child_process'

const [ROOT, ONLY] = [fs.realpathSync(process.argv[2]), process.argv[3]]
const { Peers } = await import(ROOT + '/hooks/peers.ts')
const { steps, unacked, leadAcks } = await import(ROOT + '/hooks/register.ts')

// The user's own config is left out; a repository's hooks, and settings that change what git prints or asks, are not.
const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'en_US.UTF-8' }
const WHO = { GIT_AUTHOR_NAME: 'u', GIT_AUTHOR_EMAIL: 'u@example.invalid', GIT_COMMITTER_NAME: 'u', GIT_COMMITTER_EMAIL: 'u@example.invalid' }
const SHELLS = ['bash', 'zsh'].filter(s => spawnSync(s, ['-c', ':']).status === 0)
function sh(cwd, command, shell = 'bash') {
  const r = spawnSync(shell, [...(shell === 'zsh' ? ['-f'] : []), '-c', command], { cwd, env: { ...env, ...WHO }, encoding: 'utf8' })
  return { code: r.status, out: r.stdout + r.stderr }
}
function must(cwd, command) {
  const r = sh(cwd, command)
  if (r.code !== 0) throw new Error(command + ': ' + r.out)
  return r.out.trim()
}
const q = x => "'" + x.replaceAll("'", "'\\''") + "'"
const put = (p, text, mode) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); if (mode !== undefined) fs.chmodSync(p, mode) }
const text = p => { try { return fs.readFileSync(p, 'utf8') } catch { return undefined } }

let failed = 0
let checks = 0
function is(name, got, want) {
  checks++
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)]
  if (a === b) return
  failed++
  console.log('FAIL ' + current + ': ' + name + ' (want ' + b + ', got ' + a + ')')
}
const has = (name, got, ...parts) => { for (const p of parts) is(name + ' says ' + p, String(got).includes(p) ? p : got, p) }
let current = ''
const cases = []
const test = (name, f) => cases.push([name, f])

const lstart = ms => { const d = new Date(ms).toUTCString().split(/[ ,]+/); return d[0] + ' ' + d[2] + ' ' + d[1].replace(/^0/, ' ') + ' ' + d[4] + ' ' + d[3] }
let machines = 0
class Machine {
  constructor() { this.dir = ROOT + '/m' + ++machines; this.live = new Map(); this.pid = 1000; this.off = 0; this.slow = false; this.noPs = false; this.full = false; this.ran = []; fs.mkdirSync(this.dir) }
  world(pid) {
    return {
      dir: async () => this.dir + '/peers', config: async () => this.dir + '/resources.json', home: async () => env.HOME,
      read: async p => fs.readFileSync(p, 'utf8'),
      write: async (p, t) => { if (this.full) throw new Error('no space left'); put(p, t) },
      list: async d => fs.readdirSync(d, { withFileTypes: true }).map(e => { const s = fs.lstatSync(d + '/' + e.name); return { name: e.name, kind: e.isDirectory() ? 'dir' : 'file', size: s.size, mtimeMs: s.mtimeMs, isLink: e.isSymbolicLink() } }),
      stat: async p => { try { const s = fs.statSync(p); return { kind: s.isDirectory() ? 'dir' : 'file', realPath: fs.realpathSync(p), mtimeMs: s.mtimeMs, size: s.size } } catch { return undefined } },
      now: () => Date.now() + this.off,
      run: async (argv, init) => {
        this.ran.push(argv)
        if (argv[2] === 'echo $PPID') return { exitCode: 0, stdout: pid + '\n' }
        if (argv[0] === 'ps') {
          if (this.noPs) return { exitCode: 2, stdout: '' }
          const want = argv.includes('-p') ? argv.at(-1).split(',').map(Number) : undefined
          return { exitCode: 0, stdout: [...this.live].filter(([p]) => want === undefined || want.includes(p)).map(([p, start]) => p + ' 1 ' + start + ' claude').join('\n') + '\n' }
        }
        if (this.slow && argv[2]?.includes('write-tree')) throw new Error('timed out')
        const r = spawnSync(argv[0], argv.slice(1), { env: { ...env, ...init?.env }, input: init?.stdin, encoding: 'utf8', maxBuffer: 1 << 28 })
        return { exitCode: r.status ?? 1, stdout: r.stdout ?? '' }
      },
    }
  }
  // Commits the files, then leaves the checkout to the case.
  repo(files = { 'a.txt': 'a\n', 'src/b.txt': 'b\n', 'src/c.txt': 'c\n' }, name = 'r') {
    const top = this.dir + '/' + name
    for (const [f, t] of Object.entries(files)) put(top + '/' + f, t)
    must(top, 'git init -q -b main && git add -A && git commit -qm one')
    return top
  }
  // A session whose process started a minute after everything made so far, or an hour before with { old: true }.
  session(sid, cwd, { old = false } = {}) { return new Session(this, sid, cwd, old) }
}
class Session {
  constructor(m, sid, cwd, old) {
    Object.assign(this, { m, sid, cwd, pid: m.pid++ })
    m.live.set(this.pid, lstart(Date.now() + (old ? -3600_000 : 60_000)))
    this.peers = new Peers(m.world(this.pid))
  }
  check(ev) { return this.peers.check({ session_id: this.sid, cwd: this.cwd, ...ev }) }
  start() { return this.check({ phase: 'start' }) }
  judge(command, cwd = this.cwd) { return this.check({ phase: 'before', tool: 'Bash', cwd, steps: steps(unacked(command), env.HOME), acks: leadAcks(command) }) }
  // The call as the module makes it: the guard, the command itself unless it was stopped, the guard again.
  async bash(command, cwd = this.cwd) {
    const v = await this.judge(command, cwd)
    if (v.decision === 'stop') return v
    this.last = sh(cwd, unacked(command))
    await this.check({ phase: 'after', tool: 'Bash', cwd, steps: steps(unacked(command), env.HOME), seen: v.seen, ok: true })
    return v
  }
  async acked(command) { const v = await this.judge(command); return this.bash('CC_TUNER_ACK=' + keyOf(v) + ' ' + command) }
  async edit(file, t) {
    const p = path.join(this.cwd, file)
    const v = await this.check({ phase: 'before', tool: 'Edit', path: p })
    put(p, t)
    await this.check({ phase: 'after', tool: 'Edit', path: p, ok: true })
    return v
  }
  rec() { return JSON.parse(text(this.m.dir + '/peers/' + this.sid + '.json')) }
}
const keyOf = v => /CC_TUNER_ACK=([0-9a-f]{8})/.exec(v.reason ?? '')?.[1]
const refsOf = top => must(top, "git for-each-ref --sort=refname --format='%(refname)' refs/cc-tuner/saved").split('\n').filter(Boolean)
const refOf = v => /refs\/cc-tuner\/saved\/[0-9a-f-]+/.exec(v.reason ?? '')?.[0]
const backOf = v => /bring it back: `([^`]+)`\./.exec(v.reason ?? '')?.[1]

// Every file of a checkout as the disk has it: kind, mode and bytes. And what a save must leave as it was.
function disk(top, dir = top, out = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = dir + '/' + e.name
    if (e.name === '.git') continue
    if (e.isDirectory()) disk(top, p, out)
    else out[path.relative(top, p)] = e.isSymbolicLink() ? 'link ' + fs.readlinkSync(p) : ((fs.statSync(p).mode & 0o100) ? 'x ' : '- ') + fs.readFileSync(p).toString('base64')
  }
  return out
}
const state = top => [disk(top), sh(top, 'cat "$(git rev-parse --git-path index)" | cksum; git rev-parse HEAD; git symbolic-ref HEAD; git reflog --all; git stash list; ls "$(git rev-parse --git-dir)" "$(git rev-parse --git-common-dir)/logs/refs"; git config --list --local').out]
// Compares two states of a checkout file by file.
const same = (name, got, want) => is(name, Object.fromEntries(Object.entries(got).filter(([f, x]) => want[f] !== x)), Object.fromEntries(Object.entries(want).filter(([f, x]) => got[f] !== x)))
// Brings each file back that the command changed, one at a time, and compares it with what it was.
function restored(name, top, ref, was) {
  const lost = [...new Set([...Object.keys(was), ...Object.keys(disk(top))])].filter(f => disk(top)[f] !== was[f])
  for (const f of lost) {
    const r = sh(top, 'git --literal-pathspecs -C ' + q(top) + ' restore --source=' + ref + ' -- ' + q(f), SHELLS.at(-1))
    if (r.code !== 0) is(name + ': ' + JSON.stringify(f), r.out, '')
  }
  same(name + ': every file is as it was', disk(top), was)
  return lost.length
}

// --- 1. what a step discards is saved first, whatever it is, and comes back -----------------------------------------
const ODD = ["it's [id]/*.tsx", 'new\nline.txt', ':(top)x', '-dash', 'sp ace/ünï.txt', '$HOME', 'back\\slash']
// A checkout with every kind of change in it, all made before the session came.
function busy(m, name) {
  const top = m.repo({ 'a.txt': 'a\n', 'src/b.txt': 'b\n', 'src/c.txt': 'c\n', 'gone.txt': 'g\n', 'swap': 's\n', 'dir/x': 'x\n', 'mode.sh': 'm\n', 'clean.txt': 'k\n', '[id]/page.tsx': 'p\n', 'i/page.tsx': 'i\n', '.gitignore': 'dist\n.env\n' }, name)
  put(top + '/a.txt', 'user a\n')
  put(top + '/src/b.txt', 'user b\n'); must(top, 'git add src/b.txt')
  put(top + '/src/c.txt', 'staged c\n'); must(top, 'git add src/c.txt'); put(top + '/src/c.txt', 'user c\n')
  fs.rmSync(top + '/gone.txt')
  fs.rmSync(top + '/swap'); put(top + '/swap/in.txt', 'in\n')
  fs.rmSync(top + '/dir', { recursive: true }); fs.symlinkSync('src', top + '/dir')
  fs.chmodSync(top + '/mode.sh', 0o755)
  put(top + '/[id]/page.tsx', 'user p\n'); put(top + '/i/page.tsx', 'user i\n')
  put(top + '/staged new.txt', 'sn\n'); must(top, "git add 'staged new.txt'")
  put(top + '/intent.txt', 'intent\n'); must(top, 'git add -N intent.txt')
  for (const f of ODD) put(top + '/' + f, 'odd ' + f)
  put(top + '/run me.sh', '#!/bin/sh\n', 0o755)
  put(top + '/bytes.bin', Buffer.from([0, 255, 13, 10, 128]))
  fs.symlinkSync('/nowhere', top + '/link')
  return top
}
for (const [command, some] of [['git reset --hard'], ['git checkout -f'], ['git switch --discard-changes main'], ['git checkout -- .'], ['git restore .'], ['git restore --staged --worktree .'], ['git checkout HEAD .'], ['git clean -fd'],
  ["git clean -ffd 'sp ace'"], ["rm -rf -- '[id]'"], ['git checkout -- swap dir/x'], ['git restore --source=HEAD -W -S swap dir'], ['rm -rf src sp*'], ['rm -f a.txt src/c.txt "it\'s [id]/"*'], ['rm -rf -- * .gitignore'], ['git rm -rqf .'], ["git checkout -- '[id]/page.tsx'"], ['git add -A && git reset --hard'], ['git add . && git rm -rqf .'],
  ['git restore --staged . && git restore .'], ['git reset -q && git checkout .'], ['git reset -q; git checkout -- .; git clean -fd'], ['git add -A && git restore --staged . && git clean -fd'],
  ['git reset --hard $NOWHERE'], ['cd src\nfor f in 1 2; do\n  git checkout -- .\ndone\ngit clean -fd ..'], ['git reset -q --hard && git clean -qfd']]) {
  test('saved: ' + command, async () => {
    const m = new Machine()
    const top = busy(m)
    must(top, 'git update-index --split-index')
    const s = m.session('me', top)
    await s.start()
    const before = state(top)
    is('judging leaves the checkout alone', [(await s.judge(command)).decision, state(top)], ['note', before])
    is('the same state is said once', (await s.judge(command)).decision, 'allow')
    m.live.clear()
    const v = await m.session('two', top).bash(command)
    is('it runs', [v.decision, refsOf(top).length], ['note', 1])
    has('the note', v.reason, 'saved before `', refsOf(top)[0])
    is('one line', v.reason.split('\n').length, 1)
    is('something was lost', restored(command, top, refOf(v), before[0]) > 0, true)
  })
}

test('saved: the command in the note works as pasted, in each shell, for a deleted, a modified and an untracked file', async () => {
  for (const shell of SHELLS) for (const [file, command, change] of [
    ['a.txt', 'git reset --hard', p => fs.rmSync(p)], ['a.txt', 'git reset --hard', p => put(p, 'user\n')], ['a.txt', 'git rm -qf a.txt', p => put(p, 'user\n')],
    ...['new.txt', ...ODD].map(f => [f, 'git clean -fd', p => put(p, 'user\n')]), ['src/n', 'rm -r src', p => put(p, 'user\n')], ['new.txt', 'git reset --hard', p => { put(p, 'user\n'); must(path.dirname(p), 'git add new.txt && rm new.txt') }], ['link', 'git clean -fd', p => fs.symlinkSync('a.txt', p)]]) {
    const m = new Machine()
    const top = m.repo()
    change(top + '/' + file)
    const was = disk(top)
    const s = m.session('me', top)
    const v = await s.bash(command)
    const r = sh('/', backOf(v), shell)
    is(shell + ' ' + command + ' ' + JSON.stringify(file) + (r.code === 0 ? '' : ' ' + r.out), disk(top)[file], was[file] ?? (command === 'git reset --hard' && file === 'new.txt' ? '- dXNlcgo=' : undefined))
  }
})

test('saved: the commit is shaped like a stash, with the staged state in it, and needs no identity', async () => {
  const m = new Machine()
  const top = busy(m)
  must(top, 'git config user.useConfigOnly true; git config commit.gpgSign true; git config core.logAllRefUpdates always; git config core.splitIndex true; printf "#!/bin/sh\necho ran >> \"$PWD/../hooked\"\n" > .git/hooks/post-index-change; cp .git/hooks/post-index-change .git/hooks/reference-transaction; chmod +x .git/hooks/post-index-change .git/hooks/reference-transaction')
  fs.rmSync(m.dir + '/hooked', { force: true })
  const s = m.session('me', top)
  await s.start()
  const before = state(top)
  const ref = refOf(await s.judge('git reset --hard'))
  is('nothing of the repository moved', state(top), before)
  is('no hook ran', text(m.dir + '/hooked'), undefined)
  is('its parents are HEAD and the index', must(top, 'git rev-parse ' + ref + '^1 ' + ref + '^2^1'), must(top, 'git rev-parse HEAD HEAD'))
  is('the staged content is kept', [must(top, 'git show ' + ref + '^2:src/c.txt'), must(top, 'git show ' + ref + ':src/c.txt')], ['staged c', 'user c'])
  must(top, 'git reset -q --hard && git clean -qfd')
  must(top, 'git stash apply --index ' + ref)
  is('git reads it as a stash', [disk(top)['src/c.txt'], must(top, 'git show :src/c.txt')], [before[0]['src/c.txt'], 'staged c'])
})

test('saved: an unborn HEAD, a merge with conflicts, a SHA-256 repository', async () => {
  const m = new Machine()
  const top = m.dir + '/unborn'
  put(top + '/a.txt', 'one\n')
  must(top, 'git init -q --object-format=sha256 -b main && git add a.txt')
  put(top + '/a.txt', 'two\n')
  const was = disk(top)
  const v = await m.session('me', top).bash('git rm -qf a.txt')
  is('unborn', [v.decision, restored('unborn', top, refOf(v), was)], ['note', 1])
  const c = m.repo({ 'a.txt': 'a\n', 'b.txt': 'b\n', 'k.txt': 'k\n' }, 'conflict')
  must(c, "git switch -qc x && echo x > a.txt && git rm -q b.txt && git commit -qam x && git switch -q main && echo m > a.txt && echo m > b.txt && git commit -qam m && ! git merge -q x && echo user >> a.txt")
  const [files, s] = [disk(c), m.session('two', c)]
  const w = await s.bash('git reset --hard')
  is('conflict', [w.decision, restored('conflict', c, refOf(w), files) > 0], ['note', true])
})

test('saved: a file changed within the tick the index was written in', async () => {
  const m = new Machine()
  const top = m.repo({ 'a.txt': 'one\n' })
  // As on a disk whose times are coarse: the size and the time of the file are all there is to go by.
  must(top, 'git config core.trustctime false; git config core.checkStat minimal')
  const s = m.session('me', top)
  await s.start()
  put(top + '/a.txt', 'two\n')
  must(top, 'touch -t 202001010000 a.txt .git/index && git add a.txt')
  put(top + '/a.txt', 'six\n')
  must(top, 'touch -t 202001010000 a.txt .git/index')
  const v = await s.bash('git reset --hard')
  is('the later content', must(top, 'git show ' + refOf(v) + ':a.txt'), 'six')
})

test('saved: a clean and smudge filter, and line endings, come back as git stores them', async () => {
  const m = new Machine()
  const top = m.repo({ 'a.up': 'KEY\n', 'w.txt': 'l\r\n', '.gitattributes': '*.up filter=rot\n*.txt text eol=crlf\n' })
  must(top, "git config filter.rot.clean 'tr a-zA-Z n-za-mN-ZA-M'; git config filter.rot.smudge 'tr a-zA-Z n-za-mN-ZA-M'; git config filter.rot.required true; git config core.safecrlf true; git rm -q --cached a.up && git add a.up && git commit -qm f")
  put(top + '/a.up', 'user\n'); put(top + '/w.txt', 'mine\r\n'); put(top + '/new.up', 'new\n')
  const was = disk(top)
  const v = await m.session('me', top).bash('git reset -q --hard; git clean -fd')
  is('filtered', [v.decision, restored('filter', top, refOf(v), was), must(top, 'git show ' + refOf(v) + ':a.up')], ['note', 3, 'hfre'])
  put(top + '/w.txt', 'no carriage return\n')
  m.live.clear()
  is('a line ending git would warn of', (await m.session('three', top).bash('git clean -fd; git checkout -- w.txt')).decision, 'note')
  must(top, 'git config filter.rot.clean false')
  put(top + '/a.up', 'again\n')
  m.live.clear()
  has('a filter that fails is a save that fails', (await m.session('two', top).bash('git reset --hard')).reason, 'git could not save them', 'CC_TUNER_ACK=')
})

test('saved: what the call itself takes out of the index before it discards', async () => {
  for (const c of ['git restore --staged . && git restore .', 'git reset && git checkout .', 'git reset; git checkout -- .; git clean -fd', 'git rm -rq --cached n.txt && git clean -fd', 'git add -A && git reset && git clean -fd', 'git reset --merge']) {
    const m = new Machine()
    const top = m.repo()
    put(top + '/a.txt', 'user\n'); put(top + '/n.txt', 'user\n'); must(top, 'git add -A')
    const [was, s] = [disk(top), m.session('me', top)]
    const v = await s.bash(c)
    is(c, v.decision, 'note')
    restored(c, top, refOf(v), was)
  }
})

test('saved: every untracked file goes with the changes, a repository inside does not', async () => {
  {
    const m = new Machine()
    const top = m.repo()
    must(top, 'git init -q vendor/lib && echo user > vendor/lib/f')
    put(top + '/n', 'user\n')
    const s = m.session('me', top)
    is('an unrelated repository inside', (await s.judge('git reset --hard HEAD')).decision, 'note')
    is('unknown destination cannot rule out a collision', (await s.judge('git reset --hard "$REF"')).decision, 'stop')
  }
  for (const c of ['git reset --hard other', 'git add n.txt && git reset --hard', 'git add n.txt && git restore -SW .', 'cd "$D" && git add -A && git reset --hard', 'cd "$D" && git reset --hard other', 'git add . && git checkout -f']) {
    const m = new Machine()
    const top = m.repo()
    must(top, 'git switch -qc other && echo t > n.txt && git add . && git commit -qm n && git switch -q main')
    put(top + '/n.txt', 'user\n')
    is(c, must(top, 'git show ' + refOf(await m.session('me', top).judge(c)) + ':n.txt'), 'user')
  }
})

test('guard: a target that writes into an untracked repository stops before any work is lost', async () => {
  const m = new Machine()
  const top = m.repo()
  must(top, 'git switch -qc collision && mkdir lib && echo incoming > lib/x && git add lib/x && git commit -qm incoming && git switch -q main')
  must(top, 'git init -q lib && echo tracked > lib/x && git -C lib add x && git -C lib commit -qm original')
  put(top + '/lib/x', 'local edit')
  const s = m.session('me', top)
  is('only the nested repo is listed', must(top, 'git status --porcelain -uall'), '?? lib/')
  is('no overlap', (await s.judge('git reset --hard HEAD')).decision, 'allow')
  for (const cmd of ['git reset --hard collision', 'git switch -f collision', 'git checkout -f collision']) {
    const v = await s.bash(cmd)
    is(cmd, [v.decision, text(top + '/lib/x')], ['stop', 'local edit'])
    has('names the nested checkout', v.reason, 'lib')
  }
  put(top + '/a.txt', 'another edit')
  is('alongside a saveable change', (await s.judge('git reset --hard collision')).decision, 'stop')
})

test('saved: one file of a merge with conflicts at a time', async () => {
  for (const c of ['git checkout --ours a.txt', 'git checkout --theirs a.txt && git add a.txt', 'git restore c.txt', 'git clean -fd', 'rm -rf b.txt n']) {
    const m = new Machine()
    const top = m.repo({ 'a.txt': 'a\n', 'b.txt': 'b\n', 'c.txt': 'c\n' })
    must(top, 'git switch -qc x && echo x > a.txt && echo x > b.txt && git commit -qam x && git switch -q main && echo m > a.txt && echo m > b.txt && git commit -qam m && ! git merge -q x')
    put(top + '/c.txt', 'user\n'); put(top + '/n', 'user\n')
    const [was, s] = [disk(top), m.session('me', top)]
    const v = await s.bash(c)
    is(c, v.decision, 'note')
    for (const f of Object.keys(was)) if (disk(top)[f] !== was[f]) is(c + ' has ' + f, must(top, 'git show ' + refOf(v) + ':' + f), Buffer.from(was[f].slice(2), 'base64').toString().trim())
  }
})

test('saved: line endings the user\'s settings would change', async () => {
  const m = new Machine()
  const top = m.repo({ 'a.txt': 'a\n' })
  must(top, 'git config core.autocrlf input')
  put(top + '/a.txt', 'one\r\ntwo\r\n'); put(top + '/n.txt', 'n\r\n')
  const was = disk(top)
  const v = await m.session('me', top).bash('git reset -q --hard; git clean -fdq')
  is('crlf', [v.decision, restored('crlf', top, refOf(v), was)], ['note', 2])
})

test('saved: submodules and their edits are left as they are', async () => {
  const m = new Machine()
  const sub = m.repo({ x: 'one\n' }, 'sub')
  const top = m.repo()
  must(top, 'git -c protocol.file.allow=always submodule add -q ' + sub + ' sm && git commit -qm sm')
  put(top + '/sm/x', 'user\n'); put(top + '/a.txt', 'user\n')
  const s = m.session('me', top)
  const v = await s.bash('git reset --hard')
  is('the edit in it stays', [v.decision, text(top + '/sm/x'), must(top, 'git ls-tree ' + refOf(v) + ' sm').split(' ')[1]], ['note', 'user\n', 'commit'])
  for (const c of ['git reset --hard --recurse-submodules', 'cd "$D" && git reset --hard --recurse-submodules', 'git checkout --recurse-submodules a.txt']) has(c, (await s.judge(c)).reason, 'reaches the submodules', 'CC_TUNER_ACK=')
})

test('saved: silent when all of it is this session\'s own edits, a note when one file is not', async () => {
  const m = new Machine()
  const top = m.repo()
  const s = m.session('me', top)
  await s.start()
  await s.edit('src/b.txt', 'mine\n'); await s.edit('own.txt', 'mine\n')
  is('its own', [(await s.bash('git checkout -- src')).decision, refsOf(top).length, text(top + '/src/b.txt')], ['allow', 1, 'b\n'])
  is('its ref says so', refsOf(top)[0].endsWith('-own'), true)
  await s.edit('src/b.txt', 'mine\n'); put(top + '/a.txt', 'user\n')
  const v = await s.bash('git reset --hard')
  has('the user\'s', v.reason, ': a.txt; if it discarded one and that was not asked for, bring it back: `')
  await s.edit('a.txt', 'mine over it\n')
  put(top + '/a.txt', 'user\n'); must(top, 'git commit -qam user')
  await s.bash('git status')
  await s.bash('echo made > src/c.txt')
  is('what a command made is not known to be its own', (await s.bash('git checkout -- src')).decision, 'note')
})

test('saved: an edit over a change of the user or of another session does not make it silent', async () => {
  const m = new Machine()
  const top = m.repo()
  put(top + '/a.txt', 'user\n')
  const [s, peer] = [m.session('me', top), m.session('peer', top)]
  has('the edit', (await s.edit('a.txt', 'user\nmine\n')).reason, 'a.txt has uncommitted changes this session did not make', 'changed when this session came')
  is('the user\'s is under it', (await s.bash('git checkout -- a.txt')).decision, 'note')
  await peer.edit('src/b.txt', 'peer\n')
  await s.edit('src/b.txt', 'peer\nmine\n')
  m.off = 3 * 3600_000
  is('the other session\'s is under it', (await s.judge('git checkout -- src/b.txt')).decision, 'note')
  m.live.delete(peer.pid)
  m.off += 61_000
  is('one that ended is not beside it', (await s.bash('git checkout -- src/b.txt')).decision, 'allow')
})

test('nothing to lose is a plain allow with nothing saved', async () => {
  const m = new Machine()
  const top = m.repo({ 'a.txt': 'a\n', 'src/b.txt': 'b\n', 'src/gone': 'g\n', '.gitignore': 'dist\n' })
  put(top + '/dist/o', 'o')
  const s = m.session('me', top)
  for (const c of ['git reset --hard', 'git stash', 'rm -rf src/gone src/none', 'git checkout -- src/b.txt', 'git restore src/b.txt', 'git clean -fd', 'rm -rf dist', 'rm -rf node_modules dist', 'git restore --staged src/b.txt', 'git checkout -b x', 'git worktree remove ../none',  'git stash list', 'git checkout -- nosuch', 'rm -rf /tmp/nosuch-dir']) {
    is(c, [(await s.judge(c)).decision, refsOf(top)], ['allow', []])
  }
  put(top + '/a.txt', 'user\n'); put(top + '/n', 'user\n')
  for (const c of ['git status && git log -1', 'git clean -n', 'git checkout -b x', 'git restore --staged a.txt', 'git reset', 'git switch x', 'git stash list', 'rm -rf src dist']) is(c + ' beside a change', [(await s.judge(c)).decision, refsOf(top)], ['allow', []])
})

test('saved: an untracked file the destination holds, or one in its way', async () => {
  const m = new Machine()
  const top = m.repo({ a: 'a\n' })
  must(top, 'git switch -qc other && echo t > u.txt && echo t > " lead" && mkdir e && echo t > e/g && echo t > d && git add . && git commit -qm o && git switch -q main')
  put(top + '/ lead', 'user\n'); put(top + '/u.txt', 'user\n'); put(top + '/e', 'user\n'); put(top + '/d/f', 'user\n'); put(top + '/bystander', 'user\n')
  const was = disk(top)
  const s = m.session('me', top)
  const v = await s.bash('git reset --hard other')
  is('they are saved', [v.decision, sh(top, 'git ls-tree -r --name-only ' + refOf(v)).out.trimEnd().split('\n').sort()], ['note', [' lead', 'a', 'bystander', 'd/f', 'e', 'u.txt']])
  must(top, 'git reset -q --hard main')
  restored('collisions', top, refOf(v), was)
  for (const c of ['git checkout -f other', 'git switch -f other', 'git switch -f -c nb other', 'git checkout -f -b nb other', 'git switch -f -', 'git checkout -f -', 'git switch -q -c x && git switch -f @{-2}', 'git checkout - -- u.txt']) {
    const n = new Machine()
    const r = n.repo({ a: 'a\n' })
    must(r, 'git switch -qc other && echo t > u.txt && git add . && git commit -qm o && git switch -q main')
    put(r + '/u.txt', 'user\n')
    const w = await n.session('me', r).bash(c)
    is(c, [w.decision, text(r + '/u.txt'), must(r, 'git show ' + refOf(w) + ':u.txt')], ['note', 't\n', 'user'])
  }
})

test('saved: an untracked file that a step of the call itself puts in the way or out in the open', async () => {
  for (const c of ['git fetch -q && git reset --hard origin/main', 'git fetch -q origin; git checkout -f origin/main', 'git remote update >/dev/null && git reset --hard @{u}', 'git fetch -q origin main && git reset --hard FETCH_HEAD', 'cd "$PWD" && git fetch -q && git reset --hard origin/main']) {
    const m = new Machine()
    const up = m.repo({ a: 'a\n' }, 'up')
    must(m.dir, 'git clone -q up r')
    must(up, 'echo t > n.txt && git add . && git commit -qm n')
    const top = m.dir + '/r'
    put(top + '/n.txt', 'user\n')
    const s = m.session('me', top)
    const v = await s.bash(c)
    is(c, [v.decision, text(top + '/n.txt'), must(top, 'git show ' + refOf(v) + ':n.txt')], ['note', 't\n', 'user'])
  }
  const dirs = [['git switch feat && git clean -f', ''], ['git reset -q --hard feat && git clean -f', ''], ['git merge -q feat && git clean -f', ''], ['git pull -q . feat && git clean -f', ''], ['git stash pop && git clean -f', 'git switch -qc s && git checkout -q feat -- docs && git stash -q && git switch -q main'], ['git add docs/b && git clean -f', '']]
  for (const [c, before] of dirs) {
    const m = new Machine()
    const top = m.repo({ a: 'a\n' })
    must(top, 'git switch -qc feat && mkdir docs && echo t > docs/a.md && git add . && git commit -qm f && git switch -q main')
    if (before) must(top, before)
    put(top + '/docs/notes.txt', 'user\n'); put(top + '/docs/b', 'user\n')
    const v = await m.session('me', top).bash(c)
    is(c, [v.decision, text(top + '/docs/notes.txt'), must(top, 'git show ' + refOf(v) + ':docs/notes.txt')], ['note', undefined, 'user'])
    must('/', backOf(v).replace('docs/b', 'docs/notes.txt'))
    is(c + ' brought back', text(top + '/docs/notes.txt'), 'user\n')
  }
})

test('saved: what an abort or a skip throws away', async () => {
  const start = { merge: 'git merge -q x', rebase: 'git rebase -q x', 'cherry-pick': 'git cherry-pick x', revert: 'git revert --no-edit HEAD~1', am: 'git format-patch -q -1 x --stdout > ../p && git am -q -3 ../p' }
  for (const c of ['git merge --abort', 'git rebase --abort', 'git rebase --skip', 'git cherry-pick --abort', 'git cherry-pick --skip', 'git revert --abort', 'git am --abort', 'git am --skip']) {
    const m = new Machine()
    const top = m.repo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
    must(top, 'git switch -qc x && echo x > a.txt && git commit -qam x && git switch -q main && echo m > a.txt && git commit -qam m && echo n > a.txt && git commit -qam n')
    must(top, '! { ' + start[c.split(' ')[1]] + '; } >/dev/null 2>&1')
    put(top + '/a.txt', 'resolved\n'); must(top, 'git add a.txt'); put(top + '/b.txt', 'user\n')
    const v = await m.session('me', top).bash(c)
    is(c, [v.decision, must(top, 'git show ' + refOf(v) + ':a.txt'), must(top, 'git show ' + refOf(v) + ':b.txt')], ['note', 'resolved', 'user'])
  }
})

test('the guard runs no program of the repository to fetch a missing object', async () => {
  const m = new Machine()
  const src = m.repo()
  must(src, 'git config uploadpack.allowFilter true')
  must(m.dir, 'git clone -q --no-checkout --filter=tree:0 file://' + src + ' partial 2>/dev/null')
  const top = m.dir + '/partial'
  must(top, 'git config remote.origin.url "ext::sh -c echo% ran% >>% ' + m.dir + '/ran" && git config protocol.ext.allow always')
  has('unread', (await m.session('me', top).judge('git reset --hard')).reason, 'could not read git status')
  is('the guard', text(m.dir + '/ran'), undefined)
  sh(top, 'git status')
  is('git itself does', text(m.dir + '/ran')?.includes('ran'), true)
})

test('saved: an untracked file under a path taken from another commit', async () => {
  const m = new Machine()
  const top = m.repo({ a: 'a\n' })
  must(top, 'git switch -qc other && echo t > u.txt && echo t > v.txt && git add . && git commit -qm o && git switch -q main')
  let n = 0
  for (const c of ['git checkout other -- u.txt', 'git checkout other u.txt', 'git restore --source=other u.txt', 'git restore -s other -- u.txt']) {
    put(top + '/u.txt', 'user\n'); put(top + '/v.txt', 'user\n')
    const v = await m.session('s' + n++, top).bash(c)
    is(c, [v.decision, text(top + '/u.txt'), must(top, 'git show ' + refOf(v) + ':u.txt')], ['note', 't\n', 'user'])
    must(top, 'git rm -qf --cached --ignore-unmatch u.txt')
  }
})

test('saved: a linked worktree that goes, by git or by rm, comes back whole', async () => {
  for (const command of ['git worktree remove --force "../w t"', 'rm -rf "../w t"', 'rm -rf ../w*', 'cd .. && rm -rf "w t"', 'git worktree remove -f "../w t"']) {
    const m = new Machine()
    const top = m.repo()
    must(top, 'git worktree add -q "../w t" -b w')
    const wt = m.dir + '/w t'
    put(wt + '/a.txt', 'user\n'); put(wt + '/new', 'user\n')
    const was = disk(wt)
    const v = await m.session('me', top).bash(command)
    is(command + ' ran', [v.decision, fs.existsSync(wt)], ['note', false])
    const r = sh('/', backOf(v), SHELLS.at(-1))
    is(command + ' is undone' + (r.code === 0 ? '' : ' ' + r.out), fs.existsSync(wt) && disk(wt), was)
  }
  const n = new Machine()
  must(n.repo(), 'git worktree add -q ../all/w -b w')
  put(n.dir + '/all/w/a.txt', 'user\n')
  is('one no session was in, under the directory that goes', (await n.session('me', n.dir + '/r').bash('rm -rf ../all')).decision, 'note')
  const m = new Machine()
  const top = m.repo()
  must(top, 'git worktree add -q ../w -b w')
  put(m.dir + '/w/a.txt', 'user\n')
  is('git refuses one without --force itself', [(await m.session('me', top).bash('git worktree remove ../w')).decision, refsOf(top).length, fs.existsSync(m.dir + '/w')], ['allow', 0, true])
})

test('saved: the same content reuses its ref, and a ref older than 14 days goes when a new one is saved', async () => {
  const m = new Machine()
  const top = m.repo()
  put(top + '/a.txt', 'user\n')
  const s = m.session('me', top)
  const first = refOf(await s.judge('git reset --hard'))
  is('the same tree', [(await s.judge('git checkout -- .')).decision, refOf(await m.session('two', top).judge('git checkout -- .')), refsOf(top)], ['allow', first, [first]])
  must(top, 'git add a.txt')
  is('with another staged state it is another save', refOf(await s.judge('git reset --hard')) === first, false)
  put(top + '/a.txt', 'later\n')
  m.off = 13 * 24 * 3600_000
  await s.judge('git reset --hard')
  is('13 days', refsOf(top).includes(first), true)
  put(top + '/a.txt', 'last\n')
  m.off = 15 * 24 * 3600_000
  const last = refOf(await s.judge('git reset --hard'))
  is('15 days', [refsOf(top).includes(first), refsOf(top).includes(last)], [false, true])
})

test('saved: the same content keeps its ref whatever was saved in between, and silent saves go before noted ones', async () => {
  const m = new Machine()
  const top = m.repo()
  must(top, 'git worktree add -q ../w -b w')
  const s = m.session('me', top)
  await s.start()
  for (let i = 0; i < 3; i++) {
    m.off += 3000
    put(top + '/a.txt', 'one\n'); put(m.dir + '/w/a.txt', 'two\n')
    await s.bash('git checkout -- a.txt'); await s.bash('git checkout -- a.txt', m.dir + '/w')
  }
  is('two contents, two refs', refsOf(top).length, 2)
  const noted = refsOf(top)
  for (let i = 0; i < 13; i++) {
    m.off += 3000
    await s.edit('src/b.txt', 'mine ' + i + '\n'); await s.bash('git checkout -- src')
  }
  is('the newest 10 silent ones, and what a note named', [refsOf(top).length, noted.every(r => refsOf(top).includes(r))], [12, true])
  put(top + '/src/b.txt', 'mine 12\n')
  m.live.delete(s.pid)
  const w = await m.session('three', top).bash('git restore src/b.txt')
  is('a note makes a silent save a noted one', [refsOf(top).length, refsOf(top).includes(refOf(w)), must(top, 'git show ' + refOf(w) + ':src/b.txt')], [12, true, 'mine 12'])
})

test('saved: at most 50 refs stay, and never one of the save that is made', async () => {
  const m = new Machine()
  const top = m.repo()
  const s = m.session('me', top)
  must(top, 'for i in $(seq 10 69); do git update-ref refs/cc-tuner/saved/17000000$i-aaaaaaaaaaaa HEAD; done; git update-ref refs/cc-tuner/saved/mine HEAD')
  m.off = 1700000100_000 - Date.now()
  put(top + '/a.txt', 'user\n')
  const v = await s.judge('git reset --hard')
  is('those of a day stay, however many', refsOf(top).filter(r => /saved\/\d/.test(r)).length, 61)
  m.off += 2 * 24 * 3600_000
  put(top + '/a.txt', 'later\n')
  const w = await s.judge('git reset --hard')
  is('50 of them', [refsOf(top).filter(r => /saved\/\d/.test(r)).length, refsOf(top).includes(refOf(w)), refsOf(top).includes('refs/cc-tuner/saved/mine')], [50, true, true])
  must(top, 'git checkout -- .; for i in $(seq 1 60); do echo $i > a.txt; git stash -q; done')
  m.off += 1000
  await s.judge('git stash clear')
  const last = refsOf(top).filter(r => /saved\/\d/.test(r)).at(-1).split('/').at(-1).split('-')[0]
  is('all 60 entries', refsOf(top).filter(r => r.includes(last)).length, 60)
})

test('saved: a stopped call saves nothing, and several discards of one call make one save and one note', async () => {
  const m = new Machine()
  const top = m.repo({ a: 'a\n', b: 'b\n', '.gitignore': '.env\n' })
  put(top + '/a', 'user\n'); put(top + '/n', 'user\n'); put(top + '/.env', 'x')
  const s = m.session('me', top)
  is('stopped', [(await s.bash('git checkout -- . && git clean -fdx')).decision, refsOf(top)], ['stop', []])
  const v = await s.bash('git checkout -- . && git clean -fd')
  is('one', [v.decision, refsOf(top).length, v.reason.match(/saved before/g).length], ['note', 1, 1])
  has('the note', v.reason, 'a, n', 'and 1 more')
})

// --- 2. the stops -----------------------------------------------------------------------------------------------------
test('stop: next to a live writer, for the files its record names, and with the ack they are saved', async () => {
  for (const c of ['git reset --hard', 'git checkout -- .', 'git clean -fd', 'git stash -u', 'git stash', 'rm -rf src', 'git restore src/b.txt']) {
    const m = new Machine()
    const top = m.repo()
    const [s, peer] = [m.session('me', top), m.session('peer', top)]
    await s.start()
    await peer.edit('src/b.txt', 'peer\n')
    await s.edit('a.txt', 'mine\n')
    await peer.edit('src/new', 'x\n')
    const v = await s.bash(c)
    is(c, [v.decision, refsOf(top), text(top + '/src/b.txt')], ['stop', [], 'peer\n'])
    has(c, v.reason, 'pid ' + peer.pid, 'CC_TUNER_ACK=')
    is(c + ' acked', [(await s.acked(c)).decision, refsOf(top).length], c.startsWith('git stash') ? ['allow', 0] : ['note', 1])
  }
  const m = new Machine()
  const top = m.repo()
  const [s, peer] = [m.session('me', top), m.session('peer', top)]
  await peer.edit('src/b.txt', 'peer\n')
  await s.edit('a.txt', 'mine\n')
  is('one stop for every command', (await s.judge('CC_TUNER_ACK=' + keyOf(await s.judge('git reset --hard')) + ' git restore .')).decision, 'note')
  is('rm names its own', (await s.judge('rm a.txt')).decision, 'allow')
  m.off = 3 * 3600_000
  is('a writer of three hours ago', (await s.judge('git reset --hard')).decision, 'note')
  m.off = 0
  m.live.clear()
  const t = m.session('three', top)
  is('a dead one', (await t.judge('git reset --hard')).decision, 'note')
})

test('stop: ignored files a clean or stash -a would take, named with the way to leave them', async () => {
  const m = new Machine()
  const top = m.repo({ a: 'a\n', '.gitignore': 'private\n.env\nnode_modules\n.*cache\n' })
  put(top + '/.env', 'K=1\n'); put(top + '/private/o', 'o'); put(top + '/app/node_modules/x', 'x'); put(top + '/.ruff_cache/x', 'x'); put(top + '/n', 'n')
  const s = m.session('me', top)
  const v = await s.bash('git clean -fdx')
  is('clean -x', [v.decision, text(top + '/.env')], ['stop', 'K=1\n'])
  has('clean -x', v.reason, '.env, private/.', '-e .env', '-e private')
  const w = await s.bash('git clean -fdx -e .env -e private')
  is('with -e', [w.decision, text(top + '/.env'), text(top + '/n')], ['note', 'K=1\n', undefined])
  const x = await s.judge('git clean -fdX')
  has('clean -X', x.reason, "-e '!.env'", "-e '!private'")
  is('as it says', (await s.bash("git clean -fdX -e '!.env' -e '!private'")).decision + text(top + '/.env'), 'allowK=1\n')
  has('stash -a', (await s.judge('git stash -a')).reason, '.env', '-u')
  is('the ack passes it', [(await s.acked('git clean -fdx')).decision, text(top + '/.env')], ['allow', undefined])
  for (const d of ['node_modules', '.venv', 'dist', 'packages/a/coverage', '.pytest_cache', '.next']) put(top + '/' + d + '/x', 'x')
  put(top + '/.gitignore', 'node_modules\n.venv\ndist\ncoverage\n.pytest_cache\n.next\nmine.cache\n'); must(top, 'git add .gitignore && git commit -qm i')
  for (const c of ['git clean -fdx', 'git clean -fdX', 'git stash -a']) is('what an install or a build brings back: ' + c, (await s.judge(c)).decision, 'allow')
  const litter = ['.DS_Store', 'npm.log', 'a.pyc', 'x.tsbuildinfo', '.eslintcache', 'out/x', '.nuxt/x', '.svelte-kit/x', '.gradle/x']
  for (const f of litter) put(top + '/' + f, 'x')
  put(top + '/.gitignore', text(top + '/.gitignore') + litter.map(f => f.replace('/x', '')).join('\n') + '\nlogs\n'); must(top, 'git commit -qam litter')
  is('nor what a tool or the system leaves', (await s.judge('git clean -fdx')).decision, 'allow')
  put(top + '/logs/x', 'x')
  is('another name', (await s.judge('git clean -fdx')).decision, 'stop')
})

test('stop: more or larger files than one save takes, a save that fails and one that takes too long', async () => {
  const m = new Machine()
  const top = m.repo({ a: 'a\n' })
  for (let i = 0; i < 5001; i++) put(top + '/n/' + i, '')
  const s = m.session('me', top)
  const v = await s.bash('git clean -fd')
  is('many', [v.decision, fs.existsSync(top + '/n/0')], ['stop', true])
  has('many', v.reason, 'not saved: one save takes 5000 files and 200 MB')
  is('the ack passes it', [(await s.acked('git clean -fd')).decision, fs.existsSync(top + '/n')], ['note', false])
  fs.closeSync(fs.openSync(top + '/big', 'w')); fs.truncateSync(top + '/big', 201 * 1048576)
  has('large', (await s.judge('git clean -fd')).reason, 'may take big in')
  fs.rmSync(top + '/big')
  put(top + '/a', 'user\n')
  m.slow = true
  is('too long', (await s.judge('git reset --hard')).decision, 'stop')
  m.slow = false
  must(top, 'chmod -R a-w .git/objects')
  const f = await s.judge('git reset --hard')
  must(top, 'chmod -R u+w .git/objects')
  is('failed', [f.decision, f.reason.includes('git could not save them')], process.getuid() === 0 ? ['note', false] : ['stop', true])
  const n = new Machine()
  const r = n.repo({ a: 'a\n', big: 'b\n' })
  const t = n.session('me', r)
  for (const f of ['big', 'loose']) { fs.closeSync(fs.openSync(r + '/' + f, 'w')); fs.truncateSync(r + '/' + f, 201 * 1048576) }
  put(r + '/n', 'user\n')
  is('rm of what is left out', (await t.judge('rm loose')).decision, 'stop')
  const w = await t.bash('git reset --hard')
  is('a command that is no clean runs: every tracked change is saved, then what fits', [w.decision, must(r, 'git cat-file -s ' + refOf(w) + ':big'), sh(r, 'git cat-file -e ' + refOf(w) + ':n').code, fs.existsSync(r + '/loose')], ['note', String(201 * 1048576), 128, true])
  has('it says so', w.reason, 'Not saved in ' + r + ': ')
})

test('stop: a main checkout with changes whose .git goes too, even after session start', async () => {
  for (const [command, cwd] of [['rm -rf r', ''], ['rm -rf ../r', '/r'], ['rm -r /ABS/r', '/r'], ['rm -rf *', '']]) {
    const m = new Machine()
    const top = m.repo()
    must(top, 'git worktree add -q ../w -b w')
    const s = m.session('me', top)
    await s.start()
    const c = command.replace('/ABS', m.dir)
    has(c + ' clean', (await s.judge(c, m.dir + cwd)).reason, 'which cannot be saved: commits on no remote.')
    must(top, 'git update-ref refs/remotes/origin/main HEAD')
    is(c + ' pushed', (await s.judge(c, m.dir + cwd)).decision, 'allow')
    put(top + '/a.txt', 'user\n')
    const v = await s.bash(c, m.dir + cwd)
    is(c, [v.decision, text(top + '/a.txt')], ['stop', 'user\n'])
    has(c, v.reason, 'cannot be saved', 'a.txt')
  }
  const m = new Machine()
  const s = m.session('me', m.repo(), { old: true })
  await s.bash('git init -q ../scratch && echo x > ../scratch/f')
  is('a timestamp alone cannot prove ownership', [(await s.bash('rm -rf ../scratch')).decision, fs.existsSync(m.dir + '/scratch')], ['stop', true])
  const manual = m.repo({ a: 'a' }, 'manual')
  put(manual + '/a', 'manual edit')
  is('new repository created independently', (await s.judge('rm -rf ../manual')).decision, 'stop')
  await s.bash('mkdir -p vendor && git init -q vendor/x && echo x > vendor/x/f')
  is('one inside the checkout', (await s.bash('git clean -ffd')).decision, 'stop')
  const young = m.repo({ a: 'a\n' }, 'young')
  put(young + '/a', 'user\n')
  const late = m.session('late', young)
  m.live.set(late.pid, lstart(fs.statSync(young + '/.git').birthtimeMs))
  is('the same second is not after', (await late.judge('rm -rf ' + young)).decision, 'stop')
  const n = new Machine()
  const top = n.repo()
  must(top, 'git init -q vendor/x && echo user > vendor/x/f')
  const t = n.session('me', top)
  is('the user\'s own repository inside', [(await t.judge('git clean -ffd')).decision, (await t.judge('rm -rf vendor')).decision, (await t.judge('git clean -fd')).decision], ['stop', 'stop', 'allow'])
})

test('stop: a repository that goes with a commit or a stash only it has, its .git too', async () => {
  const m = new Machine()
  const up = m.repo({ a: 'a\n' }, 'up')
  must(m.dir, 'git clone -q up r')
  const top = m.dir + '/r'
  const s = m.session('me', up)
  is('a clean clone', [(await s.judge('rm -rf ../r')).decision, (await s.judge('rm -rf ../r/.git')).decision], ['allow', 'allow'])
  must(top, 'git switch -qc feat && git commit -q --allow-empty -m mine && git switch -q main')
  for (const c of ['rm -rf ../r', 'rm -rf ../r/.git']) has(c, (await s.bash(c)).reason, 'commits on no remote', 'CC_TUNER_ACK=')
  must(top, 'git branch -qD feat && echo user > a && git stash -q')
  for (const c of ['rm -rf ../r', 'rm -rf ../r/.git']) has(c, (await s.bash(c)).reason, 'saved: stash entries.')
  must(top, 'git stash drop -q && git worktree add -q --detach ../d && git -C ../d commit -q --allow-empty -m detached')
  has('a commit on no branch, in a linked worktree', (await s.bash('rm -rf ../r')).reason, 'saved: commits on no remote.')
  must(top, 'git worktree remove --force ../d && git tag v1 && git update-ref refs/cc-tuner/saved/1-a $(git commit-tree -m s HEAD^{tree})')
  is('refs of the guard and tags are none', (await s.judge('rm -rf ../r')).decision, 'allow')
  must(m.dir, 'git -C up commit -q --allow-empty -m more && git -C up tag v2 && git -C up reset -q --hard HEAD~1 && git clone -q -b v2 --depth 1 file://$PWD/up t 2>/dev/null')
  is('a tag with no remote-tracking ref', (await s.judge('rm -rf ../t')).decision, 'stop')
  must(up, 'git tag local-only')
  is('no remote at all', (await s.judge('rm -rf ../up')).decision, 'stop')
  put(top + '/a', 'user\n')
  has('.git under a change', (await s.bash('rm -rf ../r/.git')).reason, 'uncommitted files (a)')
  is('a file in .git', (await s.judge('rm -f ../r/.git/index.lock')).decision, 'allow')
  is('acked', [(await s.acked('rm -rf ../r')).decision, fs.existsSync(top)], ['allow', false])
})

test('stop: ignored files a removal takes and nothing makes again, unless another worktree has the same bytes', async () => {
  const m = new Machine()
  const top = m.repo({ 'a.txt': 'a\n', 'app/x': 'x\n', '.gitignore': '.env\nprivate\nnode_modules\n.worktrees\n' })
  must(top, 'git worktree add -q ../w -b w && git worktree add -q ../v -b v && git worktree add -q .worktrees/n -b n')
  const [w, v] = [m.dir + '/w', m.dir + '/v']
  put(w + '/.env', 'K=1\n'); put(w + '/app/.env', 'K=2\n'); put(w + '/private/d/k.pem', 'k'); put(w + '/node_modules/x', 'x'); put(w + '/private/node_modules/ca.pem', 'x'); put(w + '/private/notes', 'x')
  const s = m.session('me', top)
  for (const c of ['git worktree remove ../w', 'git worktree remove --force ../w', 'rm -rf ../w', 'rm -rf ../w/app', 'rm ../w/.env', 'rm -rf ../w/private', 'rm -rf ../w/private/d', 'cd "$D" && git worktree remove ../w', 'cd "$D" && rm -rf ../w']) {
    const x = await s.judge(c)
    if (c.startsWith('cd')) has(c, x.reason, 'would take ignored files of ' + w)
    else { is(c, x.decision, 'stop'); has(c, x.reason, 'ignored files', 'CC_TUNER_ACK=') }
  }
  for (const c of ['rm -rf ../w/node_modules', 'rm -rf ../w/node_modules/x', 'rm ../w/private', 'rm -rf ../w/private/node_modules', 'rm -rf ../w/private/notes', 'rm -f ../w/private/none', 'git worktree remove .worktrees/n', 'rm -rf .worktrees/n', 'rm -rf .worktrees']) is(c, (await s.judge(c)).decision, 'allow')
  put(top + '/.worktrees/n/a.txt', 'user\n')
  has('a worktree in an ignored directory is judged as one', (await s.judge('rm -rf .worktrees')).reason, 'worktree add -f --detach')
  put(v + '/.env', 'K=1\n'); put(v + '/app/.env', 'K=2\n'); put(v + '/private/d/k.pem', 'k')
  for (const c of ['git worktree remove ../w', 'rm -rf ../w', 'rm -rf ../w/app', 'rm ../w/.env', 'rm -rf ../w/private/d']) is(c + ' with a copy', (await s.judge(c)).decision, 'allow')
  for (const c of ['rm -rf ../w ../v', 'git worktree remove ../w && git worktree remove ../v', 'rm ../w/.env ../v/.env', 'cd "$D" && rm -rf ../w ../v']) has(c, (await s.judge(c)).reason, 'ignored files')
  put(v + '/.env', 'K=9\n')
  is('other bytes', (await s.judge('rm -rf ../w')).decision, 'stop')
  fs.rmSync(v + '/.env'); fs.symlinkSync(w + '/.env', v + '/.env')
  is('a link to it is no copy', (await s.judge('rm -rf ../w')).decision, 'stop')
  fs.rmSync(top + '/.env', { force: true }); fs.rmSync(v + '/.env'); put(v + '/.env', 'K=1\n')
  fs.rmSync(w + '/.env'); fs.symlinkSync(v + '/.env', w + '/.env')
  is('a link is, to the file it leads to', (await s.bash('git worktree remove ../w')).decision + fs.existsSync(w), 'allowfalse')
})

test('an ignored file a tool makes again goes with its worktree, one with settings, a key or a database stops it', async () => {
  const m = new Machine()
  const top = m.repo({ a: 'a\n', '.gitignore': '.tmp\nnext-env.d.ts\ntest-results\n*.local\n.env*\n*.local.*\n*.key\nid_rsa\n*.sqlite3\n*.db\n' })
  must(top, 'git worktree add -q ../w -b w')
  const w = m.dir + '/w'
  put(w + '/.tmp/x', 'x'); put(w + '/next-env.d.ts', 'x'); put(w + '/test-results/r.xml', 'x')
  const s = m.session('me', top)
  const both = async () => [(await s.judge('git worktree remove ../w')).decision, (await s.judge('rm -rf ../w')).decision]
  is('made again', await both(), ['allow', 'allow'])
  for (const f of ['.env', '.env.local', 'app/.env.production', 'x.local', '.claude/settings.local.json', 'tls.key', 'id_rsa', 'dev.sqlite3', '.tmp/dev.db']) {
    put(w + '/' + f, 'mine')
    is(f, await both(), ['stop', 'stop'])
    has(f, (await s.judge('rm -rf ../w')).reason, 'ignored files of ' + w + ', which are not saved: ' + f)
    put(top + '/' + f, 'mine')
    is(f + ' as in the main checkout', await both(), ['allow', 'allow'])
    fs.rmSync(w + '/' + f)
  }
  is('clean -x stops for any', (await s.judge('git clean -fdx', w)).decision, 'stop')
  is('it goes', [(await s.bash('git worktree remove ../w')).decision, fs.existsSync(w)], ['allow', false])
})

test('a removal starts no process for each ignored file', async () => {
  const m = new Machine()
  const top = m.repo({ a: 'a\n', '.gitignore': '*.o\n*.key\nvendor\n.tox\n' })
  must(top, 'mkdir obj && cd obj && for i in $(seq 1000); do : > $i.o; done')
  put(top + '/vendor/ca.pem', 'x'); put(top + '/.tox/x/ca.pem', 'x')
  const s = m.session('me', top)
  await s.start()
  m.ran.length = 0
  is('they go', (await s.judge('rm -rf obj vendor .tox')).decision, 'allow')
  is('processes', m.ran.length < 12, true)
})

test('stop: a decision stands when the session\'s record cannot be written', async () => {
  const m = new Machine()
  const top = m.repo({ 'a.txt': 'a\n', '.gitignore': '.env\n' })
  put(top + '/.env', 'K'); put(top + '/a.txt', 'user\n')
  const s = m.session('me', top)
  m.full = true
  is('ignored files', [(await s.bash('git clean -fdx')).decision, text(top + '/.env')], ['stop', 'K'])
  const v = await s.bash('git reset --hard')
  is('a save', [v.decision, must(top, 'git show ' + refOf(v) + ':a.txt')], ['note', 'user'])
  has('it says so', v.inactive, 'no space left')
})

test('clean -x stops only for what git says it takes', async () => {
  const m = new Machine()
  const top = m.repo({ a: 'a\n', 'src/b': 'b\n', '.gitignore': '*.key\nprivate\n' })
  put(top + '/new/k.key', 'k'); put(top + '/src/s.key', 'k'); put(top + '/private/o', 'o')
  const s = m.session('me', top)
  for (const [c, dir, want] of [['git clean -fx', '', 'src/s.key'], ['git clean -fxq src', '', 'src/s.key'], ['git clean -fdx new', '', 'new/k.key'], ['git clean -fdx .', '/new', 'new/k.key'], ['git clean -fdx private/o', '', 'private/'], ['git clean -fdX -e "!private" -- new src', '', 'new/k.key, src/s.key']]) {
    has(c, (await s.judge(c, top + dir)).reason, 'which are not saved: ' + want + '.')
  }
  has('what the shell expands is anything', (await s.judge('git clean -fdx "$X"')).reason, 'private/')
  is('none of them', (await s.judge('git clean -fdx a')).decision, 'allow')
})

test('stop: a repository made just before the session is not the session\'s', async () => {
  const m = new Machine()
  const top = m.repo()
  put(top + '/a.txt', 'user\n')
  const s = m.session('me', m.dir)
  m.live.set(s.pid, lstart(Date.now() - 1500))
  is('rm of it', [(await s.bash('rm -rf r')).decision, text(top + '/a.txt')], ['stop', 'user\n'])
})

// --- 3. stashes ---------------------------------------------------------------------------------------------------------
test('left out: said again when another file is, and what git cannot read stops only what takes it', async () => {
  const big = p => { fs.closeSync(fs.openSync(p, 'w')); fs.truncateSync(p, 201 * 1048576) }
  const m = new Machine()
  const top = m.repo({ 'a.txt': 'a\n', 'src/b.txt': 'b\n' })
  put(top + '/a.txt', 'user\n')
  const s = m.session('me', top)
  has('the change', (await s.judge('git reset --hard')).reason, 'a.txt')
  must(top, 'git branch other && git switch -qc collision && echo incoming > model.bin && git add model.bin && git commit -qm incoming && git switch -q main')
  big(top + '/model.bin')
  for (const cmd of ['git reset --hard collision', 'git checkout -f collision', 'git switch --discard-changes collision']) {
    is(cmd, [(await s.judge(cmd)).decision, fs.statSync(top + '/model.bin').size], ['stop', 201 * 1048576])
  }
  is('unrelated tree', (await s.judge('git reset --hard other')).decision, 'note')
  for (const cmd of ['git switch -f -c fresh', 'git checkout -f -b fresh', 'git switch -f --force-create fresh', 'git switch -f -Ctopic', 'git checkout -f -Bfresh']) {
    is(cmd + ' defaults to HEAD', (await s.judge(cmd)).decision, 'note')
    is(cmd + ' with an explicit start point', (await s.judge(cmd + ' collision')).decision, 'stop')
  }
  has('a file over the limit', (await s.judge('git reset --hard other')).reason, 'Not saved in ' + top + ': model.bin')
  has('and at every call, since any may take it', (await s.judge('git reset --hard other')).reason, 'Not saved in ' + top + ': model.bin')
  put(top + '/tmp/x', 'x')
  is('a clean elsewhere', [(await s.judge('git clean -fd tmp')).decision, (await s.judge('git clean -fdX')).decision, (await s.judge('git clean -fd')).decision], ['note', 'allow', 'stop'])
  const n = new Machine()
  const r = n.repo({ 'a.txt': 'a\n', '.gitattributes': '*.x filter=bad\n' })
  must(r, 'git config filter.bad.clean false && git config filter.bad.required true')
  put(r + '/a.txt', 'user\n'); put(r + '/n.x', 'user\n')
  const t = n.session('me', r)
  const v = await t.judge('git reset --hard')
  is('the tracked change is saved', [v.decision, must(r, 'git show ' + refOf(v) + ':a.txt')], ['note', 'user'])
  has('the other is named', v.reason, 'Not saved in ' + r + ': n.x')
  const w = new Machine()
  const u = w.repo()
  must(u, 'git switch -qc other; echo o > notes.txt; git add notes.txt; git commit -qm o; git switch -q main')
  put(u + '/notes.txt', 'user\n'); put(u + '/root.key', 'k', 0o000)
  const x = w.session('me', u)
  await x.judge('git reset --hard')
  const y = await x.bash('git reset --hard other')
  is('what can be read is saved beside a file that cannot', must(u, 'git show ' + refsOf(u).at(-1) + ':notes.txt'), 'user')
  has('only the unreadable one is left out', y.reason, 'Not saved in ' + u + ': root.key (')
  for (const c of ['git clean -fd', 'rm n.x']) is(c, (await t.judge(c)).decision, 'stop')
})

test('stop: next to a live writer a clean puts only untracked files at stake', async () => {
  const m = new Machine()
  const top = m.repo({ 'a.txt': 'a\n', 'src/b.txt': 'b\n' })
  const [s, peer] = [m.session('me', top), m.session('peer', top)]
  await peer.edit('src/b.txt', 'peer\n'); await peer.edit('src/new', 'peer\n')
  put(top + '/tmp/x', 'x')
  for (const [c, stops] of [['git clean -fd tmp', false], ['git clean -fdX', false], ['git clean -fd', true], ['git clean -fd src', true], ['git clean -fd "t*"', true]]) is(c, (await s.judge(c)).decision === 'stop', stops)
})

test('saved: a submodule that goes comes back whole', async () => {
  const m = new Machine()
  const sub = m.repo({ x: 'one\n', y: 'y\n' }, 'sub')
  const top = m.repo()
  must(top, 'git -c protocol.file.allow=always submodule add -q ' + sub + ' "lib/s m" && git commit -qm sm')
  put(top + '/lib/s m/x', 'user\n'); put(top + '/lib/s m/new', 'user\n')
  const was = disk(top + '/lib/s m')
  const v = await m.session('me', top).bash('rm -rf "lib/s m"')
  is('it went', [v.decision, fs.existsSync(top + '/lib/s m')], ['note', false])
  const r = sh('/', backOf(v), SHELLS.at(-1))
  is('undone' + (r.code === 0 ? '' : ' ' + r.out), disk(top + '/lib/s m'), was)
})

test('stash: a push loses nothing, so it is neither saved nor named', async () => {
  const m = new Machine()
  const top = m.repo()
  put(top + '/a.txt', 'user\n'); put(top + '/n', 'user\n')
  const [s, peer] = [m.session('me', top), m.session('peer', top)]
  for (const c of ['git stash', 'git stash push -u -m x', 'git stash save x', 'git stash -a', 'cd "$D" && git stash']) is(c, [(await s.judge(c)).decision === 'stop' || refsOf(top).length > 0, (await s.judge(c)).reason?.includes('saved before') ?? false], [false, false])
  await peer.edit('src/b.txt', 'peer\n')
  is('from under a live writer', [(await s.judge('git stash')).decision, (await s.judge('git stash push -- a.txt')).decision], ['stop', 'allow'])
  m.live.delete(peer.pid)
  is('it ran', [(await m.session('two', top).bash('git stash')).decision, text(top + '/a.txt'), refsOf(top)], ['allow', 'a\n', []])
})

test('stop: next to a live writer plain paths put only themselves at stake', async () => {
  const m = new Machine()
  const top = m.repo({ 'a.txt': 'a\n', 'src/b.txt': 'b\n', 'src/c.txt': 'c\n' })
  const [s, peer] = [m.session('me', top), m.session('peer', top)]
  await peer.edit('src/b.txt', 'peer\n')
  put(top + '/a.txt', 'user\n'); put(top + '/src/c.txt', 'user\n')
  for (const c of ['git checkout -- a.txt src/c.txt', 'git restore a.txt', 'git restore -s HEAD src/c.txt', 'git rm -f a.txt', 'git checkout HEAD -- a.txt', 'git checkout HEAD a.txt', 'git checkout a.txt', 'cd src && git restore c.txt']) {
    const v = await s.judge(c)
    is(c, v.decision === 'stop', false)
  }
  is('the save is the whole checkout', must(top, 'git show ' + refsOf(top)[0] + ':src/b.txt'), 'peer')
  for (const c of ['git checkout -- a.txt src/b.txt', 'git restore src', 'git restore .', 'git rm -rf src', 'git checkout HEAD -- src', 'cd src && git restore .', 'git restore "*.txt"', 'git checkout -- ":(top)a.txt"', 'git restore {a,b}.txt', 'git restore "$F"', 'git checkout --pathspec-from-file=l', 'git reset --hard', 'git clean -fd && git restore src/b.txt']) {
    is(c, (await s.judge(c)).decision, 'stop')
  }
})

test('stash: dropped and cleared entries are saved and apply again, untracked files too', async () => {
  const m = new Machine()
  const top = m.repo()
  put(top + '/a.txt', 'one\n'); put(top + '/new', 'one\n')
  const was = disk(top)
  must(top, "GIT_COMMITTER_DATE='2020-01-01T00:00:00Z' git stash -qu")
  for (const t of ['two', 'three', 'four', 'five']) { put(top + '/a.txt', t + '\n'); must(top, 'git stash -q') }
  const s = m.session('me', top)
  const v = await s.bash('git stash drop stash@{4}')
  is('the oldest', [v.decision, refsOf(top).length, must(top, 'git stash list').split('\n').length], ['note', 1, 4])
  must('/', backOf(v))
  is('applied', disk(top), was)
  must(top, 'git reset -q --hard && git clean -qfd')
  const w = await s.bash('git stash drop; git stash drop')
  is('two drops of one call: every entry listed', [refsOf(top).length, must(top, 'git stash list').split('\n').length], [5, 2])
  has('two', w.reason, ': 4 stash entries; ')
  await s.bash('git stash clear')
  is('clear', [[...new Set(refsOf(top).map(r => must(top, 'git show ' + r + ':a.txt')))].sort(), sh(top, 'git stash list').out], [['five', 'four', 'one', 'three', 'two'], ''])
  put(top + '/a.txt', 'six\n')
  const x = await s.bash('git stash && git stash drop')
  is('an entry the call itself makes', must(top, 'git show ' + refOf(x) + ':a.txt'), 'six')
  is('no entry', (await s.bash('git stash drop')).decision, 'allow')
  for (const t of ['7', '8']) { put(top + '/a.txt', t + '\n'); must(top, 'git stash -q') }
  await s.bash('for i in 1 2; do git stash drop; done')
  is('a loop', refsOf(top).map(r => must(top, 'git show ' + r + ':a.txt')).filter(t => '78'.includes(t)).sort(), ['7', '8'])
})

test('stash: an entry popped or applied before a discard or a drop is saved, and one that is only popped is kept without a word', async () => {
  for (const c of ['git stash pop && git checkout .', 'git stash pop; git reset --hard', 'git stash apply && git stash drop && git reset --hard', 'git stash pop || git stash drop', 'cd "$D" && git stash pop && git checkout .']) {
    const m = new Machine()
    const top = m.repo()
    put(top + '/a.txt', 'user\n'); must(top, 'git stash -q')
    if (c.includes('||')) { put(top + '/a.txt', 'other\n'); must(top, 'git commit -qam other') }
    const v = await m.session('me', top).bash(c)
    is(c, [v.decision, refsOf(top).map(r => must(top, 'git show ' + r + ':a.txt')).includes('user')], ['note', true])
  }
  const m = new Machine()
  const top = m.repo()
  put(top + '/a.txt', 'user\n'); must(top, 'git stash -q')
  is('only popped', [(await m.session('me', top).bash('git stash pop && git status')).decision, refsOf(top).map(r => r.endsWith('-own'))], ['allow', [true]])
})

test('stash: new files a call adds, stashes and drops are saved with it', async () => {
  for (const c of ['git add -A && git stash && git stash drop', 'git add . && git stash -q; git stash drop -q', 'git add new.txt && git stash && git stash clear', 'D=.; cd "$D" && git add -A && git stash && git stash drop', 'git stage -A && git reset --hard']) {
    const m = new Machine()
    const top = m.repo()
    put(top + '/a.txt', 'user\n'); put(top + '/new.txt', 'new\n')
    const was = disk(top)
    const v = await m.session('me', top).bash(c)
    is(c, [v.decision, disk(top)['new.txt']], ['note', undefined])
    restored(c, top, refOf(v), was)
  }
})

// --- 4. staging and committing ----------------------------------------------------------------------------------------
test('staging and committing never stop, and name what another session edited or was changed at the start', async () => {
  const m = new Machine()
  const top = m.repo()
  put(top + '/a.txt', 'user\n')
  const [s, peer] = [m.session('me', top), m.session('peer', top)]
  await s.start()
  await peer.edit('src/b.txt', 'peer\n')
  await s.bash('echo mine > made.txt; echo mine > src/c.txt')
  is('its own work', [(await s.judge('git add made.txt src/c.txt')).decision, (await s.judge('git commit -m "a.txt"')).decision], ['allow', 'allow'])
  const v = await s.bash('git add -A')
  is('all', [v.decision, v.reason.includes('made.txt')], ['note', false])
  has('all', v.reason, 'a.txt (changed when this session came)', 'src/b.txt (edited by pid ' + peer.pid)
  is('once an hour for the same files', (await s.judge('git commit -m m')).decision, 'allow')
  is('it committed', [(await s.bash('git commit -qm m')).decision, must(top, 'git log -1 --format=%s')], ['allow', 'm'])
  is('the list only shrinks', s.rec().checkouts[top].before, [])
  put(top + '/a.txt', 'later\n')
  is('a later change of it is nobody\'s', (await s.judge('git add a.txt')).decision, 'allow')
})

// --- 5. a directory nobody can read -----------------------------------------------------------------------------------
test('an unread directory: a linked worktree no session was in is saved too', async () => {
  const m = new Machine()
  const top = m.repo()
  must(top, 'git worktree add -q ../w -b w')
  put(m.dir + '/w/a.txt', 'user\n')
  let n = 0
  for (const c of ['cd "$D" && git reset --hard', 'cd "$D" && git merge --abort', 'cd "$D" && rm a.txt', 'git -C "$D" checkout -- .']) {
    const v = await m.session('s' + n++, top).judge(c)
    is(c, [v.decision, must(top, 'git show ' + refOf(v) + ':a.txt')], ['note', 'user'])
    m.live.clear()
  }
})

test('an unread directory: every checkout it may mean is saved, and only what cannot be saved in the cwd\'s stops', async () => {
  for (const c of ['cd "$D" && git reset --hard', 'git -C "$D" checkout -- .', 'cd "$D" && git clean -fd', 'cd "$D" && git add -A && git clean -fd', 'cd "$D" && rm -rf src', 'cd /nonexistent; git reset --hard', 'cd "$D" && git checkout -f main', 'cd "$D" && git checkout .', 'cd "$D" && git checkout a.txt', 'cd "$D" && git checkout src', 'cd "$D" && git worktree remove --force ../w; cd "$D" && git checkout -- a.txt']) {
    const m = new Machine()
    const top = m.repo({ 'a.txt': 'a\n', 'src/b.txt': 'b\n', '.gitignore': '.env\n' })
    must(top, 'git worktree add -q ../w -b w')
    for (const t of [top, m.dir + '/w']) { put(t + '/a.txt', t); put(t + '/src/new', t); put(t + '/.env', 'K') }
    const [s, peer] = [m.session('me', top), m.session('peer', m.dir + '/w')]
    await s.start()
    await peer.edit('src/b.txt', 'peer\n')
    const other = m.session('other', top)
    await other.edit('src/b.txt', 'other\n')
    const v = await s.judge(c)
    is(c, [v.decision, refsOf(top).length], ['note', 2])
    has(c, v.reason, top, m.dir + '/w', ...refsOf(top))
  }
  {
    const m = new Machine()
    const top = m.repo({ 'a.txt': 'a\n', '.gitignore': '.env\nnode_modules\n' })
    must(top, 'git worktree add -q ../w -b w')
    put(top + '/node_modules/x', 'x'); put(m.dir + '/w/.env', 'K')
    const s = m.session('me', top)
    await s.start()
    await s.bash('git -C ../w status')
    has('ignored files of another checkout', (await s.judge('cd "$D" && git clean -fdx')).reason, 'would take ignored files of ' + m.dir + '/w')
    put(top + '/.env', 'K')
    const v = await s.judge('cd "$(git rev-parse --show-toplevel)" && git clean -fdx')
    is('those of the cwd\'s', v.decision, 'stop')
    has('those of the cwd\'s', v.reason, 'would take ignored files of ' + top, 'CC_TUNER_ACK=')
    is('acked', (await s.judge('CC_TUNER_ACK=' + keyOf(v) + ' cd "$(git rev-parse --show-toplevel)" && git clean -fdx')).decision, 'note')
    fs.closeSync(fs.openSync(top + '/big', 'w')); fs.truncateSync(top + '/big', 201 * 1048576)
    is('and what is too large there', (await s.judge('cd "$D" && git clean -fd')).decision, 'stop')
    fs.renameSync(top + '/big', m.dir + '/w/big')
    has('but not elsewhere', (await s.judge('cd "$D" && git clean -fd')).reason, 'Not saved in ' + m.dir + '/w: big')
    is('but not elsewhere', (await s.judge('cd "$D" && git clean -fd')).decision, 'note')
  }
  const m = new Machine()
  const top = m.repo()
  must(top, 'git worktree add -q .wt/x -b x')
  put(top + '/.wt/x/new', 'user\n')
  for (const c of ['cd "$D" && git worktree remove -f .wt/x', 'cd "$D" && rm -rf .wt', 'cd "$D" && git worktree remove -f ' + top + '/.wt/x', 'cd "$D" && rm -rf ' + top + '/.wt']) has(c, (await m.session('me', top).judge(c)).reason, 'worktree add -f --detach ' + top + '/.wt/x')
  fs.rmSync(top + '/.wt/x/new')
  m.live.clear()
  is('nothing changed anywhere', (await m.session('me', top).judge('cd "$D" && git reset --hard')).decision, 'allow')
})

// --- 6, 7. facts and records ------------------------------------------------------------------------------------------
test('guard: clean probes never change the checkout, even with a negated dry run', async () => {
  const m = new Machine()
  const top = m.repo({ '.gitignore': '.env\n', a: 'a' })
  const s = m.session('me', top)
  put(top + '/.env', 'local')
  put(top + '/notes.txt', 'user')
  const before = disk(top)
  for (const args of ['-fdx', '-fdx --no-dry-run', '-fdxn --no-dry-run', '-fdX --no-dry-run']) {
    is(args, (await s.judge('git clean ' + args)).decision, 'stop')
    same(args, disk(top), before)
  }
})

test('guard: peer worktrees, branch refs and case aliases', async () => {
  const m = new Machine()
  const top = m.repo()
  must(top, 'git worktree add -q -b topic ../topic')
  const s = m.session('me', top)
  await m.session('peer', m.dir + '/topic').edit('a.txt', 'peer change')
  for (const cmd of ['git worktree remove --force topic', 'git push --delete origin refs/heads/topic', 'git push origin :refs/heads/topic']) {
    is(cmd, (await s.judge(cmd)).decision, 'stop')
  }
  await m.session('other', top).edit('a.txt', 'user')
  if (fs.existsSync(top + '/A.txt')) is('file alias', (await s.judge('rm -f A.txt')).decision, 'stop')
})

test('without a process list a discard is saved and runs, and what cannot be saved still stops', async () => {
  const m = new Machine()
  const top = m.repo({ 'a.txt': 'a\n', '.gitignore': '.env\n' })
  put(top + '/a.txt', 'user\n'); put(top + '/.env', 'K')
  const s = m.session('me', top)
  m.noPs = true
  await s.bash('git checkout a.txt')
  is('implicit path restored from index', must(top, 'git show ' + refsOf(top)[0] + ':a.txt'), 'user')
  put(top + '/a.txt', 'user\n')
  const v = await s.bash('git reset --hard')
  is('runs', [v.decision, v.inactive, must(top, 'git show ' + refsOf(top)[0] + ':a.txt')], ['note', 'could not read the process list', 'user'])
  put(top + '/a.txt', 'again\n')
  await s.bash('git stash && git stash drop')
  is('a stash the call drops', refsOf(top).map(r => must(top, 'git show ' + r + ':a.txt')).includes('again'), true)
  is('ignored files', (await s.judge('git clean -fdx')).decision, 'stop')
  is('with its ack', [(await s.acked('git clean -fdx')).decision, text(top + '/.env')], ['allow', undefined])
  is('a process', (await s.judge('kill 4242')).decision, 'stop')
  for (const c of ['gh pr create --fill', 'gh pr merge 1 -d', 'git commit -m x']) is(c, (await s.judge(c)).decision, 'allow')
})

test('records: one of an older version loads, whatever fields it has', async () => {
  const m = new Machine()
  const top = m.repo()
  put(top + '/a.txt', 'user\n')
  const s = m.session('me', top)
  await s.start()
  const r = s.rec()
  const co = r.checkouts[top]
  delete co.before
  Object.assign(co, { since: 1, found: ['a.txt'], mixed: true, away: true })
  Object.assign(r, { calls: [[1, 2]], open: [3], stashes: ['x'], later: { any: 1 } })
  put(m.dir + '/peers/me.json', JSON.stringify(r))
  is('it is still the session\'s', [(await s.bash('git add -A')).decision, (await s.bash('git reset --hard')).decision, Object.keys(s.rec().checkouts)], ['allow', 'note', [top]])
})

for (const [name, f] of cases) {
  if (ONLY !== undefined && !name.includes(ONLY)) continue
  current = name
  const [was, t] = [failed, Date.now()]
  try { await f() } catch (err) { failed++; console.log('FAIL ' + name + ': ' + (err.stack ?? err)) }
  if (failed === was) console.log('PASS ' + name + (process.env.TIMES ? ' ' + (Date.now() - t) + ' ms' : ''))
}
console.log(cases.length + ' cases, ' + checks + ' checks, ' + failed + ' failed')
process.exit(failed === 0 ? 0 : 1)
