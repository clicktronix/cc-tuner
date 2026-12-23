import type { EngineInterface } from 'claude-code'

// Sessions of one product see each other: who is live next to this session, on which branch, claiming and
// editing which paths, and what the guard decides for a call (allow, a note, or a stop with its reason).
//
// One JSON record per Claude session in the record directory (CC_TUNER_PEERS_DIR, default
// ~/.cache/cc-tuner/sessions). A session writes only its own record, one write at a time in this
// process; other records are only read, and one that does not parse or has the wrong shape or version is skipped and
// noted. A session is its Claude process, pid plus start time; a nested `claude -p` is a session of its own, a peer of the
// process that started it. A record whose process is gone, or is another process now, is a tombstone: no
// longer a peer, its edited paths still on disk. A tombstone untouched for 24 h is removed, unless it wrote in
// a checkout since a live session came there; a resumed
// session with the same session_id adopts it, also in a running process (`/resume`): what changed in a checkout while
// it was gone is not its own, what its calls change from then on is. `/clear` drops acks, claims and the run record.
//
//   {v: 1, session_id, pid, start, seen, claims: {<plan>: {repo, paths}}, acks: {<key>: <epoch>}, kept: [{id, key, top}],
//    checkouts: {<toplevel>: {repo, expected, writer, paths}}, stashes: [<sha>], runs: [<plan>], calls: [[<ms>, <ms>]], open: [<ms>]}
//
// kept are the shared-resource tasks this process started: /clear leaves them running, and so does a reload of the module.
// repo is the git common directory, so worktrees of one repository share it. expected is the branch at
// first touch (any git step touches its checkout, a read-only one too), moved only by this session's own call that held a switch-like step, when HEAD changed during it or
// the step named the branch HEAD holds; writer the epoch of the last call the guard let through that could write
// (marked before it runs); paths what Edit/Write changed. acks also hold the hourly notes. `seen` is the epoch of the
// session's last call of any tool (renewed at most once a minute); a session whose `seen` is 8 h old is idle: it blocks nothing that depends only on its being alive, and its edited paths stay protected.
//
// Resources are declared, not detected: `<toplevel>/.claude/cc-tuner-resources.json` (`product` and `resources`)
// and the machine's own file (CC_TUNER_PEERS_CONFIG, else $XDG_CONFIG_HOME or ~/.config, cc-tuner/resources.json),
// each read again when its mtime changes. `"guard": false` in either turns the guard off there (records and the report
// stay); the machine's `products` maps names to paths (`~` allowed), a repository file's `product` winning. A shared resource (`start` and `stop` command prefixes) is not stopped
// while another session of the product is live; the machine's, while any session is. An exclusive one (`tools`,
// MCP tool-name patterns) is leased to the first session that calls one: a lock directory `lease.<key>` in the
// record directory that carries {v, key, pid, start, session, last use}. The holder renews it at most once a minute;
// the first take, a takeover, a renewal and a release each run under one kernel file lock (`lease.<key>.lock`) and
// compare the holder they read. The lease moves on the holder's `peers_release`, after 10 minutes of its silence, or when its process is gone.
//
// A process runs only for what a decision needs: `ps` (start times kept for a minute), `git status`
// before a command that could lose or commit files (and, limited to one path, before the first edit of it in an
// hour), and the reads `peers_report` and `kill` need. `git status` and merge-tree run in a git directory of their own with no
// config, so inspecting runs no filter or merge driver of the repository's, the user's or a submodule's; submodules are ignored.

// A step's directory when a `cd` could not be read: the checkout it acts on is not known.
export const UNKNOWN = '\0'
// The arguments xargs adds to a command, as a word of the step.
export const ADDED = '$@'
export const GLOB = /[*?[{]/
// In a step's directory: the top of the checkout of what comes before it.
export const TOP = '$(git rev-parse --show-toplevel)'
// op joins a step to the one before it: `&&`, `||`, `;` or `|`, empty for the first.
// config: git configuration the step gives itself; place: what points its git at another repository or index.
// assumed: `dir` holds only if a `cd` the step does not wait on succeeded; outputs: the files its redirections write,
// named from the cwd; heavy: heavy.sh starts it, in one of the machine's slots.
export interface Step {
  words: string[]; dir: string; op: string; writes: boolean; scope?: number; config?: string[]; place?: string[]
  assumed?: boolean; outputs?: string[]; heavy?: boolean
}
export interface Event {
  session_id?: string; phase: 'before' | 'after' | 'start'; tool?: string; cwd: string
  path?: string; steps?: Step[]; seen?: Record<string, string>; acks?: string[]; ok?: boolean
}
export interface Resource { key: string; kind: 'shared' | 'exclusive'; start: string[]; stop: string[]; tools: string[] }
interface Config { product?: string; off: boolean; products: Record<string, string[]>; resources: Resource[] }
interface Holder { v: 1; key: string; pid: number; start: string; session: string | null; last: number }
// inactive: why nothing was checked (a process list or a checkout that could not be read); the call runs.
export interface Verdict { decision: 'allow' | 'note' | 'stop'; reason?: string; seen?: Record<string, string>; inactive?: string }
export interface Kept { id: string; key: string; top?: string }
// `since` and `found`: when the session first touched the checkout and the files already changed then; absent in a
// record from before them, and where more files were changed than a record holds (FOUND_MAX). `mixed`: another session
// has written there since, or a live one ever did. `away`: the session was gone (a resume) and has not looked since.
interface Checkout { repo: string; expected: string; writer: number | null; paths: string[]; since?: number; found?: string[]; mixed?: boolean; away?: boolean }
export interface Rec {
  v: 1; session_id: string | null; pid: number; start: string; seen: number
  claims: Record<string, { repo: string; paths: string[] }>; acks: Record<string, number>; kept: Kept[]
  checkouts: Record<string, Checkout>
  // The session's own Bash calls that may write, as [start ms, end ms] in order, those that ran at once as one.
  calls?: [number, number][]
  // When each of them that has not ended began. Absent in a record from before it: which calls run there is not known.
  open?: number[]
  // The stash entries this session's calls made, by commit, newest last.
  stashes?: string[]
  // The plans this session runs (their real paths), one per checkout of a shared task: each added by peers_claim, kept
  // when the plan has no open Owned paths left, all ended by peers_release {run: true} and a /clear. While one is set the
  // run's barriers are on, for every agent of the session. `run` is the single plan a record from before the list kept.
  runs?: string[]
  run?: string
}
type Where = readonly [top: string, common: string]

// What the guard reads and runs, from the engine in a session and from a fake in the tests.
export interface World {
  dir: () => Promise<string>
  config: () => Promise<string>
  home: () => Promise<string | undefined>
  read: (path: string) => Promise<string>
  write: (path: string, text: string) => Promise<void>
  list: (dir: string) => Promise<readonly { name: string; kind: string; size: number; mtimeMs: number; isLink?: boolean }[]>
  stat: (path: string) => Promise<{ kind: string; realPath?: string; mtimeMs?: number; size?: number } | undefined>
  run: (argv: readonly string[], init?: { env?: Record<string, string> }) => Promise<{ exitCode: number; stdout: string; isStdoutTruncated?: boolean }>
  now: () => number
}

export function world($: EngineInterface): World {
  return {
    dir: async () => {
      const home = await $.env.get('HOME')
      if (!(await $.env.get('CC_TUNER_PEERS_DIR')) && !home) throw new Error('no HOME and no CC_TUNER_PEERS_DIR')
      return (await $.env.get('CC_TUNER_PEERS_DIR')) || `${home}/.cache/cc-tuner/sessions`
    },
    config: async () => (await $.env.get('CC_TUNER_PEERS_CONFIG')) ||
      `${(await $.env.get('XDG_CONFIG_HOME')) || `${await $.env.get('HOME')}/.config`}/cc-tuner/resources.json`,
    home: () => $.env.get('HOME'),
    read: path => $.fs.read(path),
    write: (path, text) => $.fs.write(path, text),
    list: dir => $.fs.list(dir),
    stat: path => $.fs.stat(path, { resolve: true }).catch(() => undefined),
    run: (argv, init) => $.process.run(argv, { ...init, timeoutMs: 5000 }),
    now: () => Date.now(),
  }
}

const DAY = 24 * 3600
const ACK_TTL = 30 * 60
const NOTE_TTL = 3600
const WRITER_WINDOW = 2 * 3600
// How long a call that never reported its end (an interrupted one) counts as still running, in ms.
const OPEN_MS = 3600_000
// How many of its own calls a session remembers, how many of its stash entries, and how many files already changed at
// a first touch: past that the record would grow with the tree, so nothing is inferred there.
const CALLS = 1000
const STASHES = 20
const FOUND_MAX = 500
const UNREAD_PS = 'could not read the process list'
const UNREAD_TOOL = 'cc-tuner: could not read the process list; try again shortly.'
// Whether a writer's mark may be a write after this checkout's first touch. Marks are whole seconds: one taken in the
// second before `since` may belong to a write after it.
const wroteSince = (them: Checkout, me: Checkout) => them.writer !== null && me.since !== undefined && them.writer >= me.since - 1
const CTIMES = '{ if stat -f %Fc / >/dev/null; then stat -f "%Fc %N" -- "$@"; else stat -c "%.9Z %n" -- "$@"; fi; } 2>/dev/null; echo .'
const CTIMES_MAX = 500
const INSIDE_MAX = 5000
// Windows of calls in order, those that overlap joined: sessions run calls side by side, and one window says the same.
const windows = (calls: readonly [number, number][]) => {
  const out: [number, number][] = []
  for (const [s, e] of [...calls].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1]
    if (last !== undefined && s <= last[1]) last[1] = Math.max(last[1], e)
    else out.push([s, e])
  }
  return out.slice(-CALLS)
}
// Whether a time falls in one of the windows. They are whole milliseconds and file times finer, so a file time counts
// by the millisecond it falls in.
const within = (calls: readonly [number, number][], t: number | undefined) => t !== undefined && calls.some(([s, e]) => Math.floor(t) >= s && Math.floor(t) <= e)
const CALL = '\u0000call'
const STASH = '\u0000stash:'
const IDLE = 8 * 3600
const PS_TTL = 60
const LEASE_RENEW = 60
// Use is written at most once a minute, so ten minutes from the last use is up to a minute more from the last write.
const LEASE_IDLE = 10 * 60 + LEASE_RENEW
const NONE: Config = { off: false, products: {}, resources: [] }
// The lease scripts: each is one step in the shell, run under LOCKED: a kernel lock (flock) on the permanent file
// `<lock>.lock`, taken without waiting (exit 2 while another caller holds it) and released by the kernel when the
// shell exits, however it exits, so nothing is left to sweep. The exit status of `mkdir` decides nothing: some
// builds (uutils coreutils 0.10) report success to both of two racing calls. python3 takes the lock on the shell's
// descriptor; exit 3 when the lock file cannot be opened or python3 cannot run (`true`, not `exec`, tries the file
// first: a redirection that fails on `exec` ends dash with a status of its own). TAKE replaces a lock that exists only
// while it still holds the text the caller read (an empty lock only when it is old), and writes the holder file only
// if none is there, so a session still running the scripts from before the file lock cannot be written over. RENEW
// and RELEASE act only while the lock holds the caller's own text, so neither lands on the lock of whoever took it
// over in between; CHECK only compares.
const FLOCK = 'import fcntl, sys\ntry: fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)\nexcept BlockingIOError: sys.exit(2)'
const LOCKED = `true 2>/dev/null >>"$d.lock" || exit 3; exec 9>>"$d.lock"; python3 -c '${FLOCK}' 2>/dev/null; case $? in 0) ;; 2) exit 2 ;; *) exit 3 ;; esac; `
const HELD = '[ "$(cat "$d/holder.json" 2>/dev/null)" = "$2" ]'
const TAKE = 'd="$1"; ' + LOCKED +
  `if [ -d "$d" ]; then ${HELD} && { [ -n "$2" ] || [ -n "$(find "$d" -maxdepth 0 -mmin +9)" ]; } || exit 1; rm -rf "$d"; fi; ` +
  'mkdir -p "$d" && (set -C; printf %s "$3" > "$d/holder.json") 2>/dev/null || exit 1'
const RENEW = 'd="$1"; ' + LOCKED + HELD + ' && printf %s "$3" > "$d/holder.json" || exit 1'
const RELEASE = 'd="$1"; ' + LOCKED + HELD + ' && rm -rf "$d" || exit 1'
const CHECK = 'd="$1"; ' + LOCKED + HELD + ' || exit 1'
const SWEEP = 'cd "$1" || exit 0; shift; rm -f -- "$@"; find merge -type f -mmin +1440 -exec rm -f {} + 2>/dev/null; ' +
  'find . -maxdepth 1 -name ".objects.*" -mmin +60 -exec rm -rf {} + 2>/dev/null; exit 0'
// merge-tree in a bare repository of its own. `$1` is the record directory (the temporary repository is `.objects.*`
// there, which SWEEP removes once it is an hour old), `$2` the real repository's common directory.
const ISOLATED_MERGE = 'unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_INDEX_FILE GIT_NAMESPACE GIT_CONFIG GIT_CONFIG_COUNT GIT_CONFIG_PARAMETERS ' +
  'GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES; export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1; ' +
  'd=$(mktemp -d "$1/.objects.XXXXXX") || exit 2; o="$2"; m="$3"; n="$4"; shift 4; ' +
  'f=$(git "$@" --git-dir="$o" rev-parse --show-object-format) || f=sha1; ' +
  'git init -q --bare --template= --object-format="$f" "$d" && echo "$o/objects" > "$d/objects/info/alternates" && ' +
  'git "$@" --git-dir="$d" merge-tree --write-tree --name-only -z "$m" "$n"; rc=$?; rm -rf "$d"; exit $rc'
// status of a checkout from a bare repository of its own: the objects borrowed through alternates, HEAD pinned to the
// checkout's commit, its index read (never written: GIT_OPTIONAL_LOCKS=0), info/exclude, info/attributes and the user's and
// system's attribute files copied (no driver exists there for a filter they name), and no config but the core
// settings the caller passes. No filter driver, hook or include exists there. `$1` is the record directory, `$2` the common
// directory, `$3` the checkout's git directory, `$4` the checkout, `$5` and `$6` the global and system attribute files (or
// empty); the rest goes to git.
const ISOLATED_STATUS = 'unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_INDEX_FILE GIT_NAMESPACE GIT_CONFIG GIT_CONFIG_COUNT GIT_CONFIG_PARAMETERS ' +
  'GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES; export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1; ' +
  'r="$1"; o="$2"; g="$3"; w="$4"; ga="$5"; sa="$6"; shift 6; ' +
  'rp() { f="$1"; h="${2:-}"; }; rp $(git --git-dir="$g" rev-parse --show-object-format HEAD 2>/dev/null); [ -n "$f" ] || exit 2; case "$h" in *[!0-9a-f]*) h= ;; esac; ' +
  // A replacement ref swaps HEAD's tree for git, and the isolated directory has none: such a tree is left unread.
  'x=$(git --git-dir="$o" for-each-ref --count=1 refs/replace/) && [ -z "$x" ] || exit 2; ' +
  'd=$(mktemp -d "$r/.objects.XXXXXX") || exit 2; ' +
  '{ git init -q --bare --template= --object-format="$f" "$d" && echo "$o/objects" > "$d/objects/info/alternates" && ' +
  '{ [ -z "$h" ] || echo "$h" > "$d/HEAD"; } && mkdir -p "$d/info" && for x in exclude attributes; do [ ! -f "$o/info/$x" ] || cat "$o/info/$x" > "$d/info/$x" || exit 2; done && ' +
  ': > "$d/attrs" && for x in "$sa" "$ga"; do [ -z "$x" ] || [ ! -f "$x" ] || { cat "$x" && echo; } >> "$d/attrs" || exit 2; done && ' +
  'cd "$w" && GIT_INDEX_FILE="$g/index" git --git-dir="$d" --work-tree="$w" -c core.attributesFile="$d/attrs" "$@"; }; rc=$?; rm -rf "$d"; exit $rc'
// The core settings that shape what status reports, copied into the isolated directory; none of them runs anything.
const CORE = /^core\.(ignorecase|precomposeunicode|filemode|symlinks|autocrlf|eol|safecrlf|excludesfile|quotepath|trustctime|checkstat)$/
const PS_ENV = { LC_ALL: 'C', TZ: 'UTC' }
const EDITS = new Set(['Edit', 'Write', 'NotebookEdit'])
const READ_ONLY = new Set(['ls', 'cat', 'grep', 'rg', 'find'])
const READ_ONLY_GIT = new Set(['status', 'log', 'diff', 'show'])
const NO_OWNER = "no session's; they may be the user's work"
const OPAQUE = new Set(['sudo', 'doas', 'su', 'eval', 'watch', 'bash', 'sh', 'zsh', 'dash'])
const NAMES_A_COMMAND = /(^|[\s/])(git|gh|kill|pkill|killall)(\s|$)/
const WRITING_ARGS = new Set(['-delete', '-exec', '-execdir', '-ok', '-okdir'])
const VALUED = new Set(['-t', '--subject', '-b', '--body', '-F', '--body-file', '-R', '--repo', '-A', '--author-email', '--match-head-commit'])
// Configuration that cannot change which files a command reaches: how git talks, signs and names its author.
const INERT_CONFIG = /^(advice|color|user|author|committer|gpg|commit|tag|pager|credential|http|log|format|pretty|column|i18n|help|trace2|gc|maintenance)\.|^core\.(pager|editor|quotepath|abbrev|commentchar|askpass|sshcommand)$/i
const SIGNAL = /^-(\d+|[A-Z][A-Z0-9]{2,})$/
const NULL_SIGNAL = /^0+$/
// Inspection is inert. A clean, smudge or process filter runs only when config defines the driver an attribute names, and
// the repository's config (an include, a conditional include, a branch switch away) is not under the guard's control, so
// `status` runs in a git directory of its own that has no such config: see ISOLATED_STATUS. They read the real
// attributes there, so line endings are git's. The one command a config can start by itself in other reads is
// core.fsmonitor. A merge driver is the one thing config can select without attributes (`merge.default`, a driver named
// `text`), so merge-tree never runs in the repository: see ISOLATED_MERGE.
// No transport either: a partial clone fetches missing objects on demand through its remote, and a remote can be a
// program (`ext::`, a remote helper). GIT_ALLOW_PROTOCOL naming no real protocol forbids every one over any config, and
// GIT_NO_LAZY_FETCH (git 2.44) stops the fetch itself; a missing object then fails the read, which is unread.
const GIT_ENV = { GIT_OPTIONAL_LOCKS: '0', GIT_ATTR_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'cc-tuner-none', GIT_NO_LAZY_FETCH: '1' }
// A path the guard passes is a name, never pathspec magic (`:(literal)f` is a file of that name).
const INERT = ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.attributesFile=/dev/null', '--literal-pathspecs']
// A command whose output the engine cut off answered nothing complete: it counts as failed.
const TRUNCATED = 124
const USAGE = 129
const LSTART = /^\s*(\d+)\s+(\d+)\s+(\w{3} \w{3} [ \d]\d \d\d:\d\d:\d\d \d{4})\s+(.*)$/

// --- paths ------------------------------------------------------------------------------------------
export function norm(p: string): string {
  const out: string[] = []
  for (const s of p.split('/')) {
    if (s === '' || s === '.') continue
    if (s === '..') { if (out.length > 0 && out[out.length - 1] !== '..') out.pop(); else if (!p.startsWith('/')) out.push('..') } else out.push(s)
  }
  return p.startsWith('/') ? `/${out.join('/')}` : out.join('/') || '.'
}
export const join = (a: string, b: string) => norm(b.startsWith("/") ? b : `${a}/${b}`)
const dirname = (p: string) => { const n = norm(p); const i = n.lastIndexOf('/'); return i <= 0 ? (n.startsWith('/') ? '/' : '.') : n.slice(0, i) }
const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1)
function relpath(p: string, base: string): string {
  const a = p.split('/').filter(Boolean)
  const b = base.split('/').filter(Boolean)
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return [...Array<string>(b.length - i).fill('..'), ...a.slice(i)].join('/') || '.'
}

// --- the policy's small readers ---------------------------------------------------------------------
const flags = (a: readonly string[]) => (a.includes('--') ? a.slice(0, a.indexOf('--')) : a).filter(x => x.startsWith('-'))
const operands = (a: readonly string[]) => a.filter(x => !x.startsWith('-'))

// Signal 0 delivers nothing: `kill -0 <pid>` asks whether the process exists. The last signal named wins, as in
// the shell's `kill`; `-s` and `-n` name one for `kill` only (for `pkill` and `killall` they mean other things).
function probes(name: string, a: readonly string[]): boolean {
  let probe = false
  for (let i = 0; i < a.length && a[i] !== '--'; i++) {
    const x = a[i]!
    if (SIGNAL.test(x)) probe = NULL_SIGNAL.test(x.slice(1))
    else if (name === 'kill' && (x === '-s' || x === '-n' || x === '--signal') && i + 1 < a.length) probe = NULL_SIGNAL.test(a[++i]!)
  }
  return probe
}
const has = (a: readonly string[], long: string, short = '') =>
  flags(a).some(x => x === long || (short !== '' && new RegExp(`^-[a-zA-Z]*[${short}]`).test(x)))
const owns = (paths: readonly string[], f: string) => paths.includes(f) || (f.endsWith('/') && paths.some(p => p.startsWith(f)))
const glob = (spec: string) => new RegExp(`^${spec.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`)
// A pathspec that is not a literal path (magic such as `:(top)` or `:!`, a glob, a substitution, what xargs adds) cannot be
// resolved here: it reaches every file.
const unresolved = (spec: string) => spec.startsWith(':') || /[*?[]|\$[(@]/.test(spec)
// A word with an expansion the shell alone can make.
const expands = (x: string) => /^~|\$/.test(x)
// The paths a removal's operand can name, when the shell alone knows which: a glob, or what a variable or a substitution
// stands for (anything). undefined when it says nothing of the path.
function pattern(path: string): RegExp | undefined {
  // A `..` takes back what came before it.
  const x = (expands(path) ? path.replace(/^.*\/\.\.(?=\/|$)/, '$()') : path).replace(/\/+$/, '')
  if (!/\w/.test(x.replace(/\$\{[^}]*\}|\$\w+|\$\([^)]*\)|^~[^/]*/g, ''))) return undefined
  const literal = (s: string) => s.replace(/[^\w/]/g, '\\$&')
  // Braces that hold more than a list of plain names stand for anything.
  const token = /\{([^{}*?[$]*,[^{}*?[$]*)\}|(\$\{[^}]*\}|\$\w+|\$\([^)]*\)|\$@|^~[^/]*|\{.*(?:,|\.\.).*\})|(\*|\[[^\]]*\]|\?)|([^])/g
  return new RegExp(`^${x.replace(token, (_, either?: string, any?: string, some?: string, c?: string, i = 0) => (any ? '.*' : either ? `(?:${either.split(',').map(literal).join('|')})`
    // A glob leaves out the names that start with a dot.
    : some ? `${x[i - 1] === '/' ? '(?!\\.)' : ''}[^/]${some === '*' ? '*' : ''}` : literal(c!)))}$`)
}
const covers = (spec: string, f: string) =>
  spec === '.' || f === spec || f.startsWith(`${spec.replace(/\/+$/, '')}/`) || (f.endsWith('/') && spec.startsWith(f))
// The changed files a command takes, by the first letter of their `git status` entry.
const KINDS = {
  all: (x: string) => x !== '!', tracked: (x: string) => !'?!'.includes(x), staged: (x: string) => !' ?!'.includes(x), untracked: (x: string) => x === '?',
  loose: (x: string) => '?!'.includes(x), everything: () => true,
}
type Kinds = keyof typeof KINDS
const overlaps = (a: string, b: string) => {
  const [x, y] = [a.replace(/\/+$/, ''), b.replace(/\/+$/, '')]
  return x === '.' || y === '.' || x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`)
}
const listing = (files: readonly string[]) => files.slice(0, 3).join(', ') + (files.length > 3 ? ` and ${files.length - 3} more` : '')
// A command as a reason names it: whole when short, else its head and its tail, so the operand at the end stays readable.
const brief = (w: readonly string[]) => { const s = w.join(' '); return s.length <= 72 ? s : `${s.slice(0, 24)} … ${s.slice(-44)}` }
const who = (r: Rec, co?: Checkout) => `pid ${r.pid}${co === undefined ? '' : ` on ${co.expected || 'a detached HEAD'}`}`
const prefixed = (words: readonly string[], prefix: string) => {
  const p = prefix.trim().split(/\s+/)
  return p.length <= words.length && p.every((x, i) => (i === 0 ? basename(x) === basename(words[0]!) : x === words[i]))
}

function readOnly(step: Partial<Step>): boolean {
  const w = step.words ?? []
  if (step.writes || w.length === 0) return false
  const [name, args] = [basename(w[0]!), w.slice(1)]
  if (args.some(a => WRITING_ARGS.has(a) || /^(--output|--pre|-fprint|-fls)/.test(a))) return false
  return name === 'git' ? args.length > 0 && READ_ONLY_GIT.has(args[0]!) : READ_ONLY.has(name)
}
// A step that may move HEAD: the ones this session's expected branch follows.
function switches(step: Partial<Step>): boolean {
  const [name, sub, rest] = [basename(step.words?.[0] ?? ''), step.words?.[1], step.words?.slice(2) ?? []]
  return (name === 'git' && (sub === 'switch' || sub === 'checkout' || (sub === 'branch' && has(rest, '--move', 'mM'))))
    || (name === 'gh' && sub === 'pr' && (rest[0] === 'checkout' || rest[0] === 'merge'))
}
// A step that signals processes, not a probe: whose they are needs the process list.
function kills(w: readonly string[]): boolean {
  const name = basename(w[0] ?? '')
  return (name === 'kill' || name === 'pkill' || name === 'killall') && !probes(name, w.slice(1))
}

// Whether a step is this command, whatever path names its program.
const stepIs = (step: Partial<Step>, ...head: string[]) => basename(step.words?.[0] ?? '') === head[0] && head.slice(1).every((x, i) => step.words?.[i + 1] === x)
// What a path ends with, whatever the shell or a `..` makes of its start: `$ROOT/wt/a`, `~/wt/a/` and `$(pwd)/../wt/a` (a
// substitution stands as `$()` in the word) end with `/wt/a`.
const ending = (x: string) => /(?:^|[$`~][^/]*|\/\.\.)((?:\/(?!\.\.(?:\/|$))[^/$`~]+)+)\/*$/.exec(x)?.[1]
// A deletion in `git status`: nothing of the file is left in the index, and committing it loses nothing. Something can still
// be on disk (a file taken out of the index only, a directory in its place).
const deleted = ([x, y]: readonly [string, string, string]) => (x === 'D' && y === ' ') || (x === ' ' && y === 'D')
// A `git restore` less the value of its `-s`.
const unsourced = (a: readonly string[]) => a.filter((_, i) => !['-s', '--source'].includes(a[i - 1] ?? '')).map(x => x.replace(/^(-[a-zA-Z]*?)s.+$/, '$1'))
// A `git clean` less its `-e` patterns, which name files it leaves.
function cleanArgs(a: readonly string[]) {
  const out = { rest: [] as string[], kept: [] as string[] }
  for (let i = 0; i < a.length; i++) {
    const [x, short] = [a[i]!, /^-([a-zA-Z]*?)e(.*)$/.exec(a[i]!)]
    if (x === '--') { out.rest.push(...a.slice(i)); break }
    if (x === '--exclude') out.kept.push(a[++i] ?? '')
    else if (x.startsWith('--exclude=')) out.kept.push(x.slice('--exclude='.length))
    else if (short === null) out.rest.push(x)
    else { out.rest.push(`-${short[1]}`); out.kept.push(short[2] || (a[++i] ?? '')) }
  }
  return out
}
// Whether an ignore pattern matches a file or a directory above it: a name at any depth, or a path from the top.
function ignores(pattern: string, f: string): boolean {
  const [p, parts] = [glob(pattern.replace(/^\/|\/$/g, '')), f.split('/').filter(Boolean)]
  return parts.some((x, i) => p.test(/\/./.test(pattern) || pattern.startsWith('/') ? parts.slice(0, i + 1).join('/') : x))
}
// What a `git stash` step does: `push` when it names nothing.
const stashOp = (a: readonly string[]) => (a.length > 0 && !a[0]!.startsWith('-') ? a[0]! : 'push')
const stashes = (step: Partial<Step>) => basename(step.words?.[0] ?? '') === 'git' && step.words?.[1] === 'stash' && ['push', 'save'].includes(stashOp(step.words.slice(2)))
const forces = (a: readonly string[]) => has(a, '--force', 'f') || flags(a).some(x => x.startsWith('--force-with-lease') || x === '--force-if-includes')
// A git step that rewrites the files of its checkout in place, as a branch switch does.
const rewrites = (sub: string, a: readonly string[]) => sub === 'rebase' || sub === 'merge' || sub === 'pull' || (sub === 'reset' && (a.includes('--keep') || a.includes('--merge')))

// A step that loses work when it runs in the wrong place: a recursive removal, and what git or gh discards, overwrites,
// deletes or stashes away. A `git checkout` discards when it names paths (`--`, or a second operand) or is forced.
function discards(w: readonly string[]): boolean {
  const [name, sub, a] = [basename(w[0] ?? ''), w[1] ?? '', w.slice(2)]
  if (name === 'rm') return has(w.slice(1), '--recursive', 'rR')
  if (name === 'gh') return sub === 'pr' && a[0] === 'checkout' && has(a.slice(1), '--force', 'f')
  if (name !== 'git') return false
  switch (sub) {
    // Without --worktree, --staged only takes files out of the index.
    case 'restore': return !has(unsourced(a), '--staged', 'S') || has(unsourced(a), '--worktree', 'W')
    case 'checkout': return a.includes('--') || has(a, '--force', 'f') || (!has(a, '--orphan', 'bB') && (operands(a).length > 1 || a.includes(ADDED)))
    case 'switch': return has(a, '--force', 'f') || a.includes('--discard-changes')
    case 'reset': return a.includes('--hard')
    case 'clean': return !has(cleanArgs(a).rest, '--dry-run', 'n')
    case 'stash': return ['push', 'save', 'drop', 'clear'].includes(stashOp(a))
    case 'branch': return has(a, '--delete', 'dD')
    case 'worktree': return a[0] === 'remove'
    default: return false
  }
}

// Every step a guard decision is about: the ones that lose work, and the ones that stage, commit, move a branch or
// rewrite one a peer may be on.
function destroys(w: readonly string[]): boolean {
  const [name, sub, a] = [basename(w[0] ?? ''), w[1] ?? '', w.slice(2)]
  if (discards(w)) return true
  if (name === 'gh') return sub === 'pr' && (a[0] === 'checkout' || (a[0] === 'merge' && has(a.slice(1), '--delete-branch', 'd')))
  if (name !== 'git') return false
  if (sub === 'push') return has(a, '--delete', 'd') || forces(a) || operands(a).some(x => x.startsWith(':') || x.startsWith('+'))
  return ['switch', 'checkout', 'commit', 'add'].includes(sub) || rewrites(sub, a)
}
// What a `git commit` says about its files: the paths it names, past the options that take a value and the message they
// carry (`-mmine`, `-m mine`, `-am mine`), whether it takes all tracked changes (`-a`) or the staged files too (`-i`),
// and whether it takes the staged files at all (`-o` ignores them, and with `--amend` and no paths commits none).
const COMMIT_VALUED = new Set(['--message', '--file', '--reuse-message', '--reedit-message', '--template', '--author', '--date', '--cleanup', '--fixup', '--squash', '--trailer'])
function commitArgs(a: readonly string[]) {
  const out = { paths: [] as string[], all: false, include: false, only: false, amend: false }
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!
    if (x === '--') { out.paths.push(...a.slice(i + 1)); break }
    if (x === '--all') out.all = true
    else if (x === '--include') out.include = true
    else if (x === '--only') out.only = true
    else if (x === '--amend') out.amend = true
    else if (COMMIT_VALUED.has(x)) i++
    else if (x.startsWith('-') && !x.startsWith('--')) {
      const bundle = x.slice(1)
      const value = bundle.search(/[mFCct]/)
      const letters = value === -1 ? bundle : bundle.slice(0, value)
      if (letters.includes('a')) out.all = true
      if (letters.includes('i')) out.include = true
      if (letters.includes('o')) out.only = true
      if (value === bundle.length - 1) i++
    } else if (!x.startsWith('-')) out.paths.push(x)
  }
  return out
}
// The commit a forced switch or checkout puts in the tree: its start point after a new branch's name, else the branch it names, else HEAD.
const checkedOut = (a: readonly string[]) => operands(a)[has(a, '--create', 'cCbB') || has(a, '--force-create') ? 1 : 0] ?? 'HEAD'
// The branch a `git switch` or `git checkout` step names.
const named = (step: Partial<Step>) => (step.words?.[1] === 'switch' || step.words?.[1] === 'checkout' ? operands(step.words.slice(2))[0] : undefined)

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
export function crc32(text: string): string {
  let c = 0xffffffff
  for (const b of new TextEncoder().encode(text)) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8)
  return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0')
}

// A lock's file name: a 64-bit FNV-1a digest of its scope and key, so it is the same on a file system that folds case and
// short enough for any.
export function lockName(key: string, scope?: string): string {
  let h = 0xcbf29ce484222325n
  for (const b of new TextEncoder().encode(JSON.stringify(scope === undefined ? ['m', key] : ['r', scope, key]))) h = ((h ^ BigInt(b)) * 0x100000001b3n) & 0xffffffffffffffffn
  return `lease.${h.toString(16).padStart(16, '0')}`
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const strings = (x: unknown) => Array.isArray(x) && x.every(v => typeof v === 'string')
const each = (x: unknown, ok: (v: Record<string, unknown>) => boolean) => isObject(x) && Object.values(x).every(v => isObject(v) && ok(v))

function valid(r: unknown): r is Rec {
  return isObject(r) && r.v === 1 && Number.isInteger(r.pid) && typeof r.start === 'string' && typeof r.seen === 'number'
    && (r.session_id === null || typeof r.session_id === 'string') && isObject(r.acks) && Object.values(r.acks).every(t => typeof t === 'number')
    && Array.isArray(r.kept) && r.kept.every(k => isObject(k) && typeof k.id === 'string' && typeof k.key === 'string')
    && each(r.claims, c => typeof c.repo === 'string' && strings(c.paths))
    && each(r.checkouts, c => typeof c.repo === 'string' && typeof c.expected === 'string' && (c.writer === null || typeof c.writer === 'number') && strings(c.paths)
      && (c.found === undefined || (strings(c.found) && typeof c.since === 'number')) && (c.mixed === undefined || typeof c.mixed === 'boolean')
      && (c.away === undefined || typeof c.away === 'boolean'))
    && (r.calls === undefined || (Array.isArray(r.calls) && r.calls.every(c => Array.isArray(c) && c.length === 2 && c.every(n => typeof n === 'number'))))
    && (r.open === undefined || (Array.isArray(r.open) && r.open.every(n => typeof n === 'number')))
    && (r.stashes === undefined || strings(r.stashes)) && (r.run === undefined || typeof r.run === 'string') && (r.runs === undefined || strings(r.runs))
}

function parseConfig(text: string): Config {
  const j = JSON.parse(text) as { product?: unknown; guard?: unknown; products?: unknown; resources?: unknown }
  const names = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : [])
  const resources = (Array.isArray(j.resources) ? j.resources : []).flatMap((r: Record<string, unknown> | null): Resource[] =>
    typeof r?.key === 'string' && (r.kind === 'shared' || r.kind === 'exclusive')
      ? [{ key: r.key, kind: r.kind, start: names(r.start), stop: names(r.stop), tools: names(r.tools) }]
      : [])
  const products = Object.fromEntries(Object.entries(isObject(j.products) ? j.products : {}).map(([k, v]) => [k, names(v)]))
  return { product: typeof j.product === 'string' && j.product !== '' ? j.product : undefined, off: j.guard === false, products, resources }
}

function holder(text: string): Holder | undefined {
  try {
    const h = JSON.parse(text) as Holder
    return h.v === 1 && Number.isInteger(h.pid) && typeof h.start === 'string' && typeof h.last === 'number' ? h : undefined
  } catch {
    return undefined
  }
}

// One step of a call as the guard decides it: whether it may write or switch, its checkout (`at`) and directory (`d`),
// and, for a step that may write, why its directory is unknown (`lost`) when it is.
interface Planned { st: Partial<Step>; writes: boolean; switch: boolean; lost: string | undefined; at: Where | undefined; d: string }

// ps could not be read: who this session is, or which peers still run, is unknown. Never taken for "none".
export class Unread extends Error { constructor() { super('cc-tuner: could not read the process list') } }

class Halt extends Error {}

// One module load's view of the record store: the Claude pid, start times read in the last minute, and
// records already read, re-read when the directory lists them changed. Calls run one at a time.
export class Peers {
  private claude: number | undefined
  private ps = new Map<number, { start: string | undefined; at: number }>()
  private cache = new Map<string, { key: string; rec: Rec }>()
  private configs = new Map<string, { key: string | undefined; config: Config }>()
  private user: string | undefined
  private swept = 0
  // The acks given while the process list could not be read, by key: there is no record to keep them in.
  private passed = new Map<string, number>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly w: World) {}

  private serial<T>(f: () => Promise<T>): Promise<T> {
    const run = this.queue.then(f, f)
    this.queue = run.catch(() => undefined)
    return run
  }

  private now() { return Math.floor(this.w.now() / 1000) }
  ms() { return this.w.now() }

  // The inode change time in ms of each path that exists: unlike the modification time, no tool can set it back. One
  // process reads hundreds: a process per file outlives the limit of `run` at about a thousand. `whole` is false when an
  // answer did not come to its end: then a path without a time may exist.
  async ctimes(paths: readonly string[]): Promise<Map<string, number> & { whole: boolean }> {
    const times = Object.assign(new Map<string, number>(), { whole: true })
    for (let i = 0; i < paths.length; i += CTIMES_MAX) {
      const r = await this.run(['/bin/sh', '-c', CTIMES, 'sh', ...paths.slice(i, i + CTIMES_MAX)]).catch(() => undefined)
      // What follows the last newline is empty, or a line cut off.
      const lines = r?.stdout.split('\n').slice(0, -1) ?? []
      if (lines[lines.length - 1] === '.') lines.pop()
      else times.whole = false
      for (const line of lines) {
        const at = line.indexOf(' ')
        if (Number.isFinite(Number(line.slice(0, at)))) times.set(line.slice(at + 1), Number(line.slice(0, at)) * 1000)
      }
    }
    return times
  }

  // A checkout of this session where another session wrote since it came, or where a live one ever wrote (its background
  // tasks may still), is mixed for good: a writer marks itself before it writes, so no write there goes unseen. One the
  // session has not looked at since it was gone waits for that look, which sets the moment its writers count from.
  private async mix(recs: Map<string, Rec>, me: [string, Rec] | undefined) {
    if (me === undefined) return
    const open = Object.entries(me[1].checkouts).filter(([, co]) => co.since !== undefined && co.mixed !== true && co.away !== true)
    const others = [...recs].filter(([n]) => n !== me[0]).map(([, r]) => r)
    const writers = (top: string) => others.filter(r => (r.checkouts[top]?.writer ?? null) !== null)
    const live = await this.live(open.flatMap(([top]) => writers(top)))
    for (const [top, co] of open) {
      if (writers(top).some(r => live.has(r) || wroteSince(r.checkouts[top]!, co))) co.mixed = true
    }
  }

  // The record directory, made private the first time this load needs it.
  private made = false
  private async dir() {
    const dir = await this.w.dir()
    if (!this.made) {
      this.made = true
      await this.run(['/bin/sh', '-c', 'umask 077; mkdir -p -- "$1"', 'sh', dir])
    }
    return dir
  }

  // --- processes ----------------------------------------------------------------------------------------
  // `ps` rows as (pid, ppid, start, name), undefined when ps failed or the engine cut the output off. `ps -p` exits 1 for
  // a pid that is gone, which is an answer.
  private async rows(argv: readonly string[], ok = [0]): Promise<[number, number, string, string][] | undefined> {
    const r = await this.run(argv, { env: PS_ENV }).catch(() => undefined)
    if (r === undefined || r.exitCode === TRUNCATED || !ok.includes(r.exitCode)) return undefined
    const out: [number, number, string, string][] = []
    for (const line of r.stdout.split('\n')) {
      const m = LSTART.exec(line)
      if (m !== null) out.push([Number(m[1]), Number(m[2]), m[3]!, basename(m[4]!.trim())])
    }
    return out
  }

  // pid -> (ppid, name) of every process, or undefined when the list came back cut off; the start times it reads are
  // kept like any other.
  async table(): Promise<Map<number, { ppid: number; name: string }> | undefined> {
    const rows = await this.rows(['ps', '-A', '-o', 'pid=,ppid=,lstart=,comm='])
    if (rows === undefined) return undefined
    const at = this.now()
    const table = new Map<number, { ppid: number; name: string }>()
    for (const [p, pp, start, name] of rows) { table.set(p, { ppid: pp, name }); this.ps.set(p, { start, at }) }
    return table
  }

  // One process's (ppid, name), asked of `ps` alone: what a walk up the tree uses when the full list was cut off.
  async parent(pid: number, table?: Map<number, { ppid: number; name: string }>): Promise<{ ppid: number; name: string } | undefined> {
    if (table !== undefined) return table.get(pid)
    const rows = await this.rows(['ps', '-o', 'pid=,ppid=,lstart=,comm=', '-p', String(pid)], [0, 1])
    if (rows === undefined) throw new Unread()
    const row = rows.find(([p]) => p === pid)
    if (row !== undefined) this.ps.set(pid, { start: row[2], at: this.now() })
    return row === undefined ? undefined : { ppid: row[1], name: row[3] }
  }

  // pid -> its start time, undefined once it is gone; read by `ps` at most once a minute per pid.
  async starts(pids: readonly number[]): Promise<Map<number, string | undefined>> {
    const at = this.now()
    const need = [...new Set(pids)].filter(p => { const e = this.ps.get(p); return e === undefined || (at - e.at >= PS_TTL && p !== this.claude) })
    if (need.length > 0) {
      // A list cut off is asked again one pid at a time; a pid whose own answer is cut off keeps what was known.
      const ask = (ps: number[]) => this.rows(['ps', '-o', 'pid=,ppid=,lstart=,comm=', '-p', ps.join(',')], [0, 1])
      const all = await ask(need)
      for (const p of need) {
        const rows = all ?? await ask([p])
        // Whether a peer still runs decides what is protected, so a pid ps cannot answer for is no answer at all.
        if (rows === undefined) throw new Unread()
        this.ps.set(p, { start: rows.find(([q]) => q === p)?.[2], at })
      }
    }
    return new Map(pids.map(p => [p, this.ps.get(p)?.start]))
  }

  private async live(recs: readonly Rec[]): Promise<Set<Rec>> {
    const run = await this.starts(recs.map(r => r.pid))
    return new Set(recs.filter(r => run.get(r.pid) === r.start))
  }

  // This session's Claude process, read once: the nearest `claude` at or above the caller (a nested `claude -p` is its
  // own session, so never the outermost). A caller with no `claude` above it (a stand-in) is itself. A read that found
  // none, or failed, is kept for a minute like any other answer of `ps`: the calls in between do not ask again.
  private nobody: { at: number; unread: boolean } | undefined
  async pid(): Promise<number | undefined> {
    if (this.claude !== undefined) return this.claude
    if (this.nobody !== undefined && this.now() - this.nobody.at < PS_TTL) {
      if (this.nobody.unread) throw new Unread()
      return undefined
    }
    try {
      const found = await this.readPid()
      this.nobody = found === undefined ? { at: this.now(), unread: false } : undefined
      return found
    } catch (err) {
      if (err instanceof Unread) this.nobody = { at: this.now(), unread: true }
      throw err
    }
  }

  private async readPid(): Promise<number | undefined> {
    const r = await this.run(['/bin/sh', '-c', 'echo $PPID']).catch(() => undefined)
    const given = Number(r?.stdout.trim())
    if (r === undefined || r.exitCode !== 0 || !/^\d+$/.test(r.stdout.trim()) || given <= 1) throw new Unread()
    const table = await this.table()
    if ((await this.parent(given, table)) === undefined) return undefined
    let found = given
    const seen = new Set<number>()
    for (let p = given, row = await this.parent(p, table); row !== undefined && !seen.has(p) && seen.size < 64; p = row.ppid, row = await this.parent(p, table)) {
      seen.add(p)
      if (/^claude(\.exe)?$/.test(row.name)) { found = p; break }
    }
    return (this.claude = found)
  }

  // --- checkouts ----------------------------------------------------------------------------------------
  private async gitdir(top: string): Promise<string | undefined> {
    const st = await this.w.stat(`${top}/.git`)
    if (st === undefined) return undefined
    if (st.kind === 'dir') return `${top}/.git`
    const line = (await this.w.read(`${top}/.git`).catch(() => '')).split('\n')[0]!
    return line.startsWith('gitdir:') ? join(top, line.slice(7).trim()) : undefined
  }

  // (toplevel, common dir) of the checkout holding d, read from the files: the first directory up holding
  // `.git`, and the common directory a worktree's git directory points to.
  async where(d: string): Promise<Where | undefined> {
    let x = norm(d)
    let st = await this.w.stat(x)
    while (st?.kind !== 'dir') {
      if (x === '/') return undefined
      x = dirname(x)
      st = await this.w.stat(x)
    }
    let top = st.realPath ?? x
    for (;;) {
      let gd = await this.gitdir(top)
      if (gd !== undefined) {
        const common = await this.w.read(`${gd}/commondir`).catch(() => undefined)
        if (common !== undefined) gd = join(gd, common.trim())
        return [top, (await this.w.stat(gd))?.realPath ?? gd]
      }
      if (top === '/') return undefined
      top = dirname(top)
    }
  }

  // Where a path lands, every link resolved, for a path that need not exist yet.
  async real(p: string): Promise<string> {
    const st = await this.w.stat(p)
    if (st?.realPath !== undefined) return st.realPath
    const up = dirname(p)
    return up === p ? p : join(await this.real(up), basename(p))
  }

  // The branch HEAD names, read from the file; a reftable repository keeps a placeholder there, so git is asked.
  // What HEAD names and when it last changed, so a branch round trip reads as a change: the HEAD file's text and time, and
  // in a reftable repository, whose HEAD file is a placeholder, the ref git resolves and the table list's time.
  private async head(top: string): Promise<string> {
    const gd = await this.gitdir(top)
    if (gd === undefined) return ''
    const [raw, st] = [((await this.w.read(`${gd}/HEAD`).catch(() => undefined)) ?? '').trim(), await this.w.stat(`${gd}/HEAD`)]
    if (raw !== 'ref: refs/heads/.invalid') return `${raw}\0${st?.mtimeMs ?? ''}`
    // A linked worktree keeps its HEAD in a reftable of its own, beside the common one.
    const common = (await this.where(top))?.[1] ?? gd
    const [own, shared] = [await this.w.stat(`${gd}/reftable/tables.list`), await this.w.stat(`${common}/reftable/tables.list`)]
    return `${(await this.git(top, 'symbolic-ref', '-q', 'HEAD')) ?? (await this.git(top, 'rev-parse', '-q', '--verify', 'HEAD')) ?? ''}\0${own?.mtimeMs ?? ''}\0${shared?.mtimeMs ?? ''}`
  }

  // The user's and the system's attribute files as git reads them, asked without the guard's own
  // core.attributesFile=/dev/null or GIT_ATTR_NOSYSTEM. The user's is core.attributesFile as written (git var would collapse
  // `link/..` before the link is followed), else ${XDG_CONFIG_HOME:-$HOME/.config}/git/attributes, built literally; a relative
  // path is the checkout's. The system's comes from `git var GIT_ATTR_SYSTEM` (2.42; exit 1 when GIT_ATTR_NOSYSTEM turns it
  // off). undefined when git cannot say, which leaves the tree unread: an older git, a failure, output cut off.
  private async attributeFiles(top: string): Promise<[string, string] | undefined> {
    const env = { GIT_OPTIONAL_LOCKS: '0', GIT_ALLOW_PROTOCOL: GIT_ENV.GIT_ALLOW_PROTOCOL, GIT_NO_LAZY_FETCH: '1' }
    const ask = (...args: string[]) => this.run(['git', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '--literal-pathspecs', '-C', top, ...args], { env }).catch(() => undefined)
    // Only the line terminator goes: a file name may end in a space.
    const line = (out: string) => out.replace(/\n$/, '')
    const set = await ask('config', '--type=path', '--get', 'core.attributesFile')
    if (set === undefined || (set.exitCode !== 0 && set.exitCode !== 1)) return undefined
    let path: string
    if (set.exitCode === 0) path = line(set.stdout)
    else {
      // printf, not echo: a backslash in the path is a byte of it.
      const d = await this.run(['/bin/sh', '-c', `printf '%s\\n' "\${XDG_CONFIG_HOME:-\$HOME/.config}/git/attributes"`]).catch(() => undefined)
      if (d === undefined || d.exitCode !== 0) return undefined
      path = line(d.stdout)
    }
    // Joined literally: git resolves a relative path in the checkout, and `link/..` through the link.
    const user = path === '' || path.startsWith('/') ? path : `${top}/${path}`
    const system = await ask('var', 'GIT_ATTR_SYSTEM')
    if (system?.exitCode === 1) return [user, '']
    if (system === undefined || system.exitCode !== 0) {
      if (system !== undefined && system.exitCode !== TRUNCATED) this.tooOld = true
      return undefined
    }
    return [user, line(system.stdout)]
  }


  // `fallback` stands for a HEAD that could not be read; a detached one is ''.
  async branch(top: string, fallback = ''): Promise<string> {
    const gd = await this.gitdir(top)
    const raw = gd === undefined ? undefined : await this.w.read(`${gd}/HEAD`).catch(() => undefined)
    if (raw === undefined) return fallback
    const head = raw.trim()
    if (head === 'ref: refs/heads/.invalid') return (await this.git(top, 'symbolic-ref', '-q', '--short', 'HEAD')) ?? ''
    return head.startsWith('ref: refs/heads/') ? head.slice('ref: refs/heads/'.length) : ''
  }

  // The files of a commit's tree, or undefined when git did not answer.
  async tree(top: string, rev: string): Promise<Set<string> | undefined> {
    // NUL-separated names are read raw: trimming would turn a first name such as " f" into "f".
    const r = await this.read(top, 'ls-tree', '-r', '--name-only', '-z', rev).catch(() => undefined)
    return r === undefined || r.exitCode !== 0 ? undefined : new Set(r.stdout.split('\0').filter(Boolean))
  }

  // Whether `submodule.recurse` is on: the commands that take --recurse-submodules then recurse without it. The engine's
  // own git calls carry `-c submodule.recurse=false`, which is not the user's setting: the last value of another scope is.
  // undefined when config could not be read: unknown recursion is treated as recursion.
  async recurses(top: string): Promise<boolean | undefined> {
    const r = await this.read(top, 'config', '--show-scope', '--type=bool', '--get-all', 'submodule.recurse').catch(() => undefined)
    if (r === undefined || (r.exitCode !== 0 && r.exitCode !== 1)) return undefined
    return r.stdout.trim().split('\n').filter(l => l !== '' && !l.startsWith('command\t')).pop()?.endsWith('\ttrue') ?? false
  }

  async rebasing(top: string): Promise<boolean> {
    const gd = await this.gitdir(top)
    return gd !== undefined && (await Promise.all(['rebase-merge', 'rebase-apply'].map(d => this.w.stat(`${gd}/${d}`)))).some(st => st !== undefined)
  }

  // Whether x names a file here that no ref of that name shadows: `git checkout x` then restores it.
  async isPath(top: string, dir: string, x: string | undefined): Promise<boolean> {
    return x !== undefined && (await this.git(top, 'rev-parse', '--verify', '--quiet', x)) === undefined && (await this.w.stat(join(dir, x))) !== undefined
  }

  // A resources file, read again only when its mtime or size changed; one that is missing or unreadable declares nothing.
  private async config(path: string): Promise<Config> {
    const st = await this.w.stat(path)
    if (st === undefined) return NONE
    const key = st.mtimeMs === undefined ? undefined : `${st.mtimeMs}:${st.size}`
    const hit = this.configs.get(path)
    if (hit !== undefined && key !== undefined && hit.key === key) return hit.config
    let config = NONE
    try {
      config = parseConfig(await this.w.read(path))
    } catch { /* declares nothing */ }
    this.configs.set(path, { key, config })
    return config
  }

  private async machine() { return this.config(this.user ??= await this.w.config()) }

  // `"guard": false` in the machine's file, or in the repository file of the checkout, turns the guard off there.
  async off(top: string | undefined): Promise<boolean> {
    return (await this.machine()).off || (top !== undefined && (await this.config(`${top}/.claude/cc-tuner-resources.json`)).off)
  }

  // The machine file's product paths, `~` and links resolved, read again with the file.
  private listed = new WeakMap<Config, [path: string, product: string][]>()
  private async listing(): Promise<[string, string][]> {
    const machine = await this.machine()
    let found = this.listed.get(machine)
    if (found === undefined) {
      const home = await this.w.home()
      found = []
      for (const [name, paths] of Object.entries(machine.products)) {
        for (const p of paths) {
          const abs = p === '~' || p.startsWith('~/') ? (home === undefined ? undefined : home + p.slice(1)) : p
          if (abs?.startsWith('/')) found.push([await this.real(norm(abs)), name])
        }
      }
      this.listed.set(machine, found)
    }
    return found
  }

  // The product of a checkout: its repository file's `product`, else the machine file's map, by the checkout or the
  // main worktree of its repository.
  private async product(top: string, common: string): Promise<string | undefined> {
    const own = (await this.config(`${top}/.claude/cc-tuner-resources.json`)).product
    if (own !== undefined) return own
    const listed = await this.listing()
    for (const x of [top, basename(common) === '.git' ? dirname(common) : undefined]) {
      const hit = x === undefined ? undefined : listed.find(([p]) => x === p || x.startsWith(`${p}/`))
      if (hit !== undefined) return hit[1]
    }
    return undefined
  }

  // The resources that apply at a checkout, with whether each is the machine's.
  async rules(top: string | undefined): Promise<[Resource, boolean][]> {
    const repo = top === undefined ? NONE : await this.config(`${top}/.claude/cc-tuner-resources.json`)
    const machine = await this.machine()
    return [...repo.resources.map(r => [r, false] as [Resource, boolean]), ...machine.resources.map(r => [r, true] as [Resource, boolean])]
  }

  // Whether an inspection met a git too old for it (`git var GIT_ATTR_GLOBAL` needs 2.42): said once by the stop that follows.
  tooOld = false

  // Every command runs through here: output the engine cut off is no answer.
  private async run(argv: readonly string[], init?: { env?: Record<string, string> }) {
    const r = await this.w.run(argv, init)
    return r.isStdoutTruncated ? { ...r, exitCode: TRUNCATED } : r
  }

  // The core settings of the checkout as `-c` pairs (the user's included, a leading ~ of a path expanded) and its attribute
  // files, undefined when config could not be read. Read for every status: they decide what a destructive step would lose.
  private async core(top: string): Promise<{ args: string[]; files: [string, string] } | undefined> {
    const r = await this.run(['git', ...INERT, '-C', top, 'config', '-z', '--get-regexp', '^core\\.'], { env: GIT_ENV }).catch(() => undefined)
    if (r === undefined || (r.exitCode !== 0 && r.exitCode !== 1)) return undefined
    const home = await this.w.home()
    const out: string[] = []
    for (const e of r.stdout.split('\0').filter(Boolean)) {
      const nl = e.indexOf('\n')
      const [k, v] = nl < 0 ? [e, 'true'] : [e.slice(0, nl), e.slice(nl + 1)]
      if (!CORE.test(k)) continue
      out.push('-c', `${k}=${k === 'core.excludesfile' && v.startsWith('~/') && home ? `${home}${v.slice(1)}` : v}`)
    }
    const files = await this.attributeFiles(top)
    if (files === undefined) return undefined
    return { args: out, files }
  }

  // status runs isolated (see ISOLATED_STATUS); every other read runs in the checkout, where none can start a filter.
  private async read(top: string, ...args: string[]) {
    let r: { exitCode: number; stdout: string }
    if (args[0] === 'status') {
      // Core settings can depend on the branch (includeIf.onbranch): they are read for the HEAD the checkout has, and a HEAD
      // that changed at all (a round trip included) while they were read or used leaves the tree unread.
      const head = await this.head(top)
      const [common, gd, core] = [(await this.where(top))?.[1], await this.gitdir(top), await this.core(top)]
      if (common === undefined || gd === undefined || core === undefined || (await this.head(top)) !== head) return { exitCode: 1, stdout: '' }
      const inert = INERT.filter((x, i) => x !== 'core.attributesFile=/dev/null' && INERT[i + 1] !== 'core.attributesFile=/dev/null')
      r = await this.run(['/bin/sh', '-c', ISOLATED_STATUS, 'sh', await this.dir(), common, gd, top, ...core.files, ...inert, ...core.args, ...args], { env: GIT_ENV })
      if (r.exitCode === 0 && (await this.head(top)) !== head) return { exitCode: 1, stdout: '' }
    } else {
      r = await this.run(['git', ...INERT, '-C', top, ...args], { env: GIT_ENV })
    }
    if (r.exitCode === USAGE) this.tooOld = true
    return r
  }

  async git(top: string, ...args: string[]): Promise<string | undefined> {
    const r = await this.read(top, ...args)
    return r.exitCode === 0 ? r.stdout.trim() : undefined
  }

  // --- records ------------------------------------------------------------------------------------------
  async load(): Promise<{ recs: Map<string, Rec>; bad: string[] }> {
    const dir = await this.dir()
    const entries = [...await this.w.list(dir).catch(() => [])].sort((a, b) => (a.name < b.name ? -1 : 1))
    const recs = new Map<string, Rec>()
    const bad: string[] = []
    for (const e of entries) {
      if (!e.name.endsWith('.json') || e.name.startsWith('.') || e.kind !== 'file') continue
      const key = `${e.mtimeMs}:${e.size}`
      const hit = this.cache.get(e.name)
      if (hit !== undefined && hit.key === key && e.mtimeMs > 0) { recs.set(e.name, hit.rec); continue }
      try {
        const read = async (): Promise<unknown> => JSON.parse(await this.w.read(`${dir}/${e.name}`))
        const r = await read().catch(read)
        if (!valid(r)) throw new Error(e.name)
        recs.set(e.name, r)
        this.cache.set(e.name, { key, rec: r })
      } catch {
        bad.push(e.name)
      }
    }
    return { recs, bad }
  }

  private async save(name: string, r: Rec) {
    this.cache.delete(name)
    await this.w.write(`${await this.dir()}/${name}`, JSON.stringify(r))
  }

  // Once an hour: tombstones untouched for 24 h are removed, and so are merge results that old.
  private async sweep(recs: Map<string, Rec>) {
    const now = this.now()
    if (now - this.swept < NOTE_TTL) return
    this.swept = now
    const live = await this.live([...recs.values()])
    // A tombstone that wrote in a live session's checkout since that session came stays: its mark and its calls keep the
    // session from owning what it wrote.
    const needed = (t: Rec) => [...live].some(x => x !== t && Object.entries(x.checkouts).some(([top, co]) =>
      t.checkouts[top] !== undefined && wroteSince(t.checkouts[top]!, co)))
    const old = [...recs].filter(([, r]) => !live.has(r) && now - (r.seen ?? 0) > DAY && !needed(r)).map(([n]) => n)
    await this.forget(recs, old)
  }

  // Removes records, and sweeps the directory's old merge results and object directories with them.
  private async forget(recs: Map<string, Rec>, names: string[]) {
    for (const n of names) recs.delete(n)
    await this.run(['/bin/sh', '-c', SWEEP, 'sh', await this.dir(), ...names])
  }

  private mine(recs: Map<string, Rec>, pid: number, start: string | undefined): [string, Rec] | undefined {
    return [...recs].find(([, r]) => r.pid === pid && r.start === start)
  }

  // This session's record: the one of its process, else the tombstone of its session_id (resume adopts it),
  // else a new one.
  private async session(recs: Map<string, Rec>, pid: number, sid: string | null): Promise<[string, Rec]> {
    const start = (await this.starts([pid])).get(pid) ?? ''
    let found = this.mine(recs, pid, start)
    if (found === undefined && sid !== null) {
      const same = [...recs].filter(([, t]) => t.session_id === sid)
      const live = await this.live(same.map(([, t]) => t))
      found = same.find(([, t]) => !live.has(t))
      // What changed while the session was gone is not its own: each checkout is looked at again when it is next touched.
      if (found !== undefined) {
        Object.assign(found[1], { pid, start, kept: [] })
        for (const co of Object.values(found[1].checkouts)) co.away = true
      }
    }
    if (found !== undefined) return found
    const base = (sid ?? '').replace(/[^A-Za-z0-9_.-]/g, '_').replace(/^\.+/, '') || `p${pid}`
    const name = recs.has(`${base}.json`) ? `${base}-${pid}.json` : `${base}.json`
    const r: Rec = { v: 1, session_id: sid, pid, start, seen: this.now(), claims: {}, acks: {}, kept: [], checkouts: {}, open: [] }
    recs.set(name, r)
    return [name, r]
  }

  // A checkout's first touch also notes what was already changed there: those files are not this session's. So does the
  // first touch after the session was gone, for the files that changed outside its own calls. From then on only a
  // session that writes after that moment makes the checkout mixed.
  private async touch(r: Rec, at: Where): Promise<Checkout> {
    r.seen = this.now()
    const [top, common] = at
    const co = r.checkouts[top]
    if (co === undefined) {
      const expected = await this.branch(top)
      const found = (await this.status(at, []))?.map(([, , f]) => f)
      r.checkouts[top] ??= { repo: common, expected, writer: null, paths: [], ...(found && found.length <= FOUND_MAX && { since: this.now(), found }) }
    } else if (co.away) {
      delete co.away
      const strangers = co.found === undefined ? undefined : await this.strangers(at, co, r.calls ?? [])
      const found = strangers && [...new Set([...co.found ?? [], ...strangers])]
      if (found !== undefined && found.length <= FOUND_MAX) Object.assign(co, { since: this.now(), found })
      else { delete co.since; delete co.found }
    }
    return r.checkouts[top]!
  }

  // A worktree a `git worktree add` of this call made holds nothing the session found there: it is recorded from its
  // birth. Its `.git` is a file, written once, during the call, and the step names it, whole or by its end where the
  // shell expands the rest. A name that is all expansion proves nothing: that worktree is judged from its first touch.
  private async born(r: Rec, plan: readonly Planned[], here: Where | undefined, call: [number, number]) {
    const adds = plan.filter(p => stepIs(p.st, 'git', 'worktree', 'add')).flatMap(p => { const at = p.at ?? here; return at === undefined ? [] : [{ ...p, at }] })
    for (const common of new Set(adds.map(p => p.at[1]))) {
      const steps = adds.filter(p => p.at[1] === common)
      const list = await this.git(steps[0]!.at[0], 'worktree', 'list', '--porcelain').catch(() => undefined) ?? ''
      const tops = list.split('\n').filter(l => l.startsWith('worktree ')).map(l => l.slice(9)).filter(t => join(t, '.git') !== common)
      const times = await this.ctimes(tops.map(t => join(t, '.git')))
      const made = tops.filter(t => within([call], times.get(join(t, '.git'))))
      const args = steps.flatMap(p => operands(p.st.words!.slice(3)).map(x => [p.d, x] as const))
      const names = await Promise.all(args.map(([d, x]) => this.real(join(d, x))))
      const ends = args.flatMap(([, x]) => ending(x) ?? [])
      for (const t of made.filter(t => names.includes(t) || ends.some(e => t.endsWith(e)))) r.checkouts[t] = { repo: common, expected: await this.branch(t), writer: null, paths: [], since: Math.floor(call[0] / 1000), found: [] }
    }
  }

  // The changed files of a checkout the session neither edited nor changed during one of `calls`.
  private async strangers(at: Where, co: Checkout, calls: readonly [number, number][]): Promise<string[] | undefined> {
    const changed = await this.status(at, [])
    const times = await this.ctimes((changed ?? []).map(([, , f]) => join(at[0], f)))
    return changed?.filter(e => !owns(co.paths, e[2]) && !within(calls, times.get(join(at[0], e[2])))).map(([, , f]) => f)
  }

  // --- peers --------------------------------------------------------------------------------------------
  // The live sessions next to `here` (same repository, or a repository of the same product), with the
  // checkouts that make them so. A session with no call for 8 h is idle: `awake` leaves it out.
  async peers(recs: Map<string, Rec>, me: string | undefined, here: Where, awake = false): Promise<[Rec, [string, Checkout][]][]> {
    const product = await this.product(...here)
    const found: [Rec, [string, Checkout][]][] = []
    for (const [n, r] of recs) {
      if (n === me || (awake && this.now() - r.seen >= IDLE)) continue
      const cos: [string, Checkout][] = []
      for (const [top, co] of Object.entries(r.checkouts).sort(([a], [b]) => (a < b ? -1 : 1))) {
        if (co.repo === here[1] || (product !== undefined && await this.product(top, co.repo) === product)) cos.push([top, co])
      }
      if (cos.length > 0) found.push([r, cos])
    }
    const live = await this.live(found.map(([r]) => r))
    return found.filter(([r]) => live.has(r))
  }

  // merge-tree of the two commits in a temporary bare repository that borrows the repository's objects through
  // `objects/info/alternates`: it has no configuration, attributes or hooks of the real one (so no merge driver any
  // key of it names, `merge.default` included, can run), the user's and the system's config are not read, and the
  // result objects land in it alone. Cached per SHA pair.
  private async conflicts(common: string, mine: string, theirs: string): Promise<string[] | undefined> {
    const cache = `${await this.dir()}/merge/v3/${mine}-${theirs}`
    try {
      return JSON.parse(await this.w.read(cache)) as string[]
    } catch { /* not cached yet */ }
    const r = await this.run(['/bin/sh', '-c', ISOLATED_MERGE, 'sh', await this.dir(), common, mine, theirs, ...INERT], { env: GIT_ENV })
    if (r.exitCode === USAGE) this.tooOld = true
    if (r.exitCode !== 0 && r.exitCode !== 1) return undefined
    // NUL-separated: the tree, the conflicted names, an empty field, then messages. Names come raw, never quoted.
    const fields = r.stdout.split('\0')
    // A result is a tree id first; anything else (an error that still exited 1) is no result, and is not cached.
    if (!/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(fields[0] ?? '')) return undefined
    const names = fields.slice(1, fields.indexOf('', 1) < 0 ? undefined : fields.indexOf('', 1))
    await this.w.write(cache, JSON.stringify(names))
    return names
  }

  // The records, and this session's own among them.
  private view() {
    return this.serial(async () => {
      const { recs, bad } = await this.load()
      await this.sweep(recs)
      const pid = await this.pid()
      const start = pid === undefined ? undefined : (await this.starts([pid])).get(pid)
      const [name, me] = (pid === undefined ? undefined : this.mine(recs, pid, start)) ?? [undefined, undefined]
      return { recs, bad, name, me }
    })
  }

  async report(dir: string): Promise<string> {
    return this.known(() => this.reportOf(dir), UNREAD_TOOL)
  }

  private async reportOf(dir: string): Promise<string> {
    const here = await this.where(dir)
    if (here === undefined) return 'cc-tuner: not in a git repository'
    const { recs, bad, name, me } = await this.view()
    const lines = bad.map(n => `note: skipped malformed record ${n}`)
    const found = await this.peers(recs, name, here)
    if (found.length === 0) return [...lines, 'no live peers'].join('\n')
    const mineSha = await this.git(here[0], 'rev-parse', 'HEAD')
    const myClaims = Object.values(me?.claims ?? {}).filter(c => c.repo === here[1]).flatMap(c => c.paths)
    lines.push(`${found.length} live peer${found.length === 1 ? '' : 's'}`)
    for (const [r, cos] of found) {
      for (const [top, co] of cos) {
        lines.push(`pid ${r.pid}  ${await this.branch(top, co.expected) || '(detached)'}  ${top}`)
        const theirs = Object.values(r.claims).filter(c => c.repo === co.repo).flatMap(c => c.paths)
        if (theirs.length > 0) lines.push(`  claims: ${theirs.join(', ')}`)
        if (co.paths.length > 0) lines.push(`  edited: ${co.paths.join(', ')}`)
        if (co.repo !== here[1]) continue
        const sha = mineSha === undefined ? undefined : await this.git(top, 'rev-parse', 'HEAD')
        if (mineSha !== undefined && sha !== undefined && sha !== mineSha) {
          const names = await this.conflicts(here[1], mineSha, sha)
          if (names === undefined) lines.push('  conflicts with HEAD: not computed (merge-tree failed)')
          else if (names.length > 0) lines.push(`  conflicts with HEAD: ${names.join(', ')}`)
        }
        const both = myClaims.flatMap(a => [...theirs, ...co.paths].filter(b => overlaps(a, b)).map(b => `${a} ~ ${b}`))
        if (both.length > 0) lines.push(`  overlap with your claims: ${both.join(', ')}`)
      }
    }
    return lines.join('\n')
  }

  // Publishes the open Owned paths of a plan as this session's claim, then reports their overlap.
  async claim(cwd: string, sid: string | null, plan: string): Promise<string> {
    return this.known(() => this.claimOf(cwd, sid, plan), UNREAD_TOOL)
  }

  private async claimOf(cwd: string, sid: string | null, plan: string): Promise<string> {
    const path = join(cwd, plan)
    const here = await this.where(dirname(path))
    if (here === undefined) return 'cc-tuner: not in a git repository'
    const text = await this.w.read(path).catch(() => undefined)
    if (text === undefined) return `cc-tuner: cannot read ${plan}`
    const paths = ownedOpen(text)
    // The plan's real path: two repositories' plans of one relative path are two claims.
    const key = await this.real(path)
    const claimed = await this.serial(async () => {
      const { recs } = await this.load()
      const pid = await this.pid()
      if (pid === undefined) return false
      const [name, r] = await this.session(recs, pid, sid)
      await this.touch(r, here)
      if (paths.length > 0) r.claims[key] = { repo: here[1], paths }
      else delete r.claims[key]
      r.runs = [...new Set([...runsOf(r), key])]
      delete r.run
      await this.save(name, r)
      return true
    })
    return claimed ? this.report(dirname(path)) : 'cc-tuner: no Claude process found for this session'
  }

  // --- resources ----------------------------------------------------------------------------------------
  // The other live sessions that use a shared resource, as `who` names them: those next to `at`, or every
  // one for the machine's.
  async users(recs: Map<string, Rec>, me: string | undefined, at: Where | undefined, machine: boolean): Promise<string[]> {
    if (!machine && at !== undefined) return (await this.peers(recs, me, at, true)).map(([r, cos]) => who(r, cos[0]![1]))
    const others = [...recs].filter(([n, r]) => n !== me && this.now() - r.seen < IDLE).map(([, r]) => r)
    const live = await this.live(others)
    return others.filter(r => live.has(r)).map(r => who(r, Object.values(r.checkouts)[0]))
  }

  // A task that started a shared resource goes into this session's record, where /clear and a reload leave it.
  async started(steps: readonly Step[], cwd: string, sid: string | null, id: string) {
    for (const st of steps) {
      const top = (await this.where(join(cwd, st.dir)))?.[0]
      const res = (await this.rules(top)).find(([r]) => r.kind === 'shared' && r.start.some(p => prefixed(st.words, p)))
      if (res !== undefined) return this.update(sid, r => { r.kept.push({ id, key: res[0].key, top }) })
    }
  }

  // Runs f on this session's record, made for the occasion when a session id is given, and saves it. With ps unread
  // there is no record to find: nothing is written, and that is no failure of the guard.
  private async update(sid: string | null | undefined, f: (r: Rec) => void) {
    await this.serial(() => this.known(async () => {
      const { recs } = await this.load()
      const pid = await this.pid()
      if (pid === undefined) return
      const own = sid === undefined ? this.mine(recs, pid, (await this.starts([pid])).get(pid)) : await this.session(recs, pid, sid)
      if (own === undefined) return
      f(own[1])
      await this.save(...own)
    }, undefined))
  }

  // Any tool call shows the session is in use: its record's `seen` is renewed, at most once a minute.
  private beat = 0
  async alive() {
    const now = this.now()
    if (now - this.beat < PS_TTL) return
    await this.update(undefined, r => { r.seen = now; this.beat = now })
  }

  // The ids of the shared tasks this session keeps.
  async kept(): Promise<string[]> {
    return this.known(async () => (await this.view()).me?.kept.map(k => k.id) ?? [], [])
  }

  // The plans this session runs, none also when ps could not be read, so the barriers they gate let the call run.
  async runRecord(): Promise<string[]> {
    return this.known(async () => { const me = (await this.view()).me; return me === undefined ? [] : runsOf(me) }, [])
  }

  // Ends this session's run record, every plan of it.
  async endRun(): Promise<string> {
    let ended: string[] = []
    await this.update(undefined, r => { ended = runsOf(r); delete r.runs; delete r.run })
    return ended.length === 0 ? 'cc-tuner: this session holds no run record.' : `cc-tuner: released the run record of ${ended.join(', ')}.`
  }

  async unkeep(id: string) { await this.update(undefined, r => { r.kept = r.kept.filter(k => k.id !== id) }) }

  // Why a task that started a shared resource must not be stopped now, or undefined when it may be.
  // With ps unread, only a task some record keeps, where the guard is on, is held back.
  async taskStop(task: string): Promise<string | undefined> {
    try {
      return await this.taskStopOf(task)
    } catch (err) {
      if (!(err instanceof Unread)) throw err
      for (const r of (await this.load()).recs.values()) {
        for (const k of r.kept) if (k.id === task && !(await this.off(k.top))) return `${UNREAD_TOOL} Task ${task} keeps running.`
      }
      return undefined
    }
  }

  private async taskStopOf(task: string): Promise<string | undefined> {
    const { recs, name, me } = await this.view()
    const kept = me?.kept.find(k => k.id === task)
    if (kept === undefined || await this.off(kept.top)) return undefined
    const rule = (await this.rules(kept.top)).find(([r]) => r.kind === 'shared' && r.key === kept.key)
    if (rule === undefined) return undefined
    const [user] = await this.users(recs, name, kept.top === undefined ? undefined : await this.where(kept.top), rule[1])
    return user === undefined ? undefined
      : `cc-tuner: task ${task} runs ${kept.key}, which ${user} also uses. Wait, or ask the user.`
  }

  // What a lease goes by: this session's Claude process and its start time.
  private async self(): Promise<[pid: number, start: string] | undefined> {
    const pid = await this.pid()
    return pid === undefined ? undefined : [pid, (await this.starts([pid])).get(pid) ?? '']
  }

  // A tool answer when ps could not be read: the call is refused with the reason, never answered as if nobody ran.
  private async known<T>(f: () => Promise<T>, unread: T): Promise<T> {
    try {
      return await f()
    } catch (err) {
      if (err instanceof Unread) return unread
      throw err
    }
  }

  // A machine resource's lock is one per machine; a repository's is one per product (or repository without one).
  private async lock(key: string, at?: Where) {
    return `${await this.dir()}/${lockName(key, at === undefined ? undefined : (await this.product(...at)) ?? `repo-${crc32(at[1])}`)}`
  }

  // Locks a denied call took and could not give back yet: every later lease or release call tries again.
  private pending = new Set<string>()
  private async retry(me: [number, string]) {
    for (const l of [...this.pending]) if ((await this.free(l, me).catch(() => undefined)) !== undefined) this.pending.delete(l)
  }

  // What a lock's holder file says, without a trailing newline: the shell compares it as `$(cat …)` does.
  private async held(lock: string) { return (await this.w.read(`${lock}/holder.json`).catch(() => '')).replace(/\n+$/, '') }

  // The lease of every exclusive resource this tool belongs to: the first call takes it, the holder keeps it.
  async lease(tool: string, cwd: string, sid: string | null): Promise<Verdict> {
    const at = await this.where(cwd)
    if (await this.off(at?.[0])) return { decision: 'allow' }
    const hits = (await this.rules(at?.[0])).filter(([r]) => r.kind === 'exclusive' && r.tools.some(t => glob(t).test(tool)))
    if (hits.length === 0) return { decision: 'allow' }
    return this.serial(async () => this.known(async (): Promise<Verdict> => {
      const me = await this.self()
      if (me === undefined) return { decision: 'allow' }
      await this.retry(me)
      const notes: string[] = []
      const [taken, used]: [string[], string[]] = [[], []]
      // A call that does not run (a stop, or a holder it could not read) gives back what it took for itself; one that
      // cannot go back now is retried later, and the stop stands either way.
      const giveBack = async () => { for (const l of taken) if ((await this.free(l, me).catch(() => undefined)) === undefined) this.pending.add(l) }
      for (const [{ key }, machine] of hits) {
        const lock = await this.lock(key, machine ? undefined : at)
        const v = await this.hold(key, lock, me, sid).catch(async (err: unknown) => { await giveBack(); throw err })
        if (v.decision === 'stop') { await giveBack(); return v }
        if (v.reason !== undefined) { notes.push(v.reason); taken.push(lock) }
        used.push(lock)
      }
      // Every lock this call holds is in use now: no give-back still owed may free it.
      for (const l of used) this.pending.delete(l)
      return notes.length > 0 ? { decision: 'note', reason: `cc-tuner: ${notes.join(' ')}` } : { decision: 'allow' }
    }, { decision: 'stop', reason: 'cc-tuner: could not read the process list, so who holds the resource is unknown; try again shortly.' }))
  }

  // The holder's call renews the lease at most once a minute. A renewal that stays busy past its retries is a takeover under
  // way that may still complete: the call stops (no ack) rather than allows, so the old and the new holder are never both
  // users. One that finds the lock changed re-reads it, and the lock's holder decides; a re-read that shows this session
  // still the holder allows only after CHECK confirms that text under the file lock.
  private async hold(key: string, lock: string, me: [number, string], sid: string | null, renew = true): Promise<Verdict> {
    const [pid, start] = me
    const [text, st] = [await this.held(lock), await this.w.stat(lock)]
    const [cur, now] = [holder(text), this.now()]
    const mine = JSON.stringify({ v: 1, key, pid, start, session: sid, last: now })
    if (cur?.pid === pid && cur.start === start) {
      if (!renew) {
        const rc = (await this.run(['/bin/sh', '-c', CHECK, 'sh', lock, text])).exitCode
        if (rc === 0) return { decision: 'allow' }
        return rc === 2 ? this.taking(key) : rc === 3 ? this.unlocked(key) : this.leased(key, holder(await this.held(lock)), now)
      }
      if (now - cur.last < LEASE_RENEW) return { decision: 'allow' }
      let rc = 2
      for (let i = 0; i < 3 && rc === 2; i++) rc = (await this.run(['/bin/sh', '-c', RENEW, 'sh', lock, text, mine])).exitCode
      if (rc === 2) return this.taking(key)
      if (rc === 3) return this.unlocked(key)
      return rc === 0 ? { decision: 'allow' } : this.hold(key, lock, me, sid, false)
    }
    if (st !== undefined) {
      // A lock nobody wrote into yet is as old as its directory.
      const last = cur?.last ?? Math.floor((st.mtimeMs ?? now * 1000) / 1000)
      const gone = cur !== undefined && (await this.starts([cur.pid])).get(cur.pid) !== cur.start
      if (!gone && now - last < LEASE_IDLE) return this.leased(key, cur, now)
    }
    const r = await this.run(['/bin/sh', '-c', TAKE, 'sh', lock, text, mine])
    if (r.exitCode === 2) return this.taking(key)
    if (r.exitCode === 3) return this.unlocked(key)
    if (r.exitCode !== 0) return this.leased(key, holder(await this.held(lock)), now)
    return { decision: 'note', reason: `you hold ${key}; release it with peers_release when you are done.` }
  }

  private taking(key: string): Verdict {
    return { decision: 'stop', reason: `cc-tuner: ${key} is being taken or renewed by another session; try again shortly.` }
  }

  // The file lock itself could not be taken: its file did not open, or python3, which takes it, did not run.
  private unlocked(key: string): Verdict {
    return { decision: 'stop', reason: `cc-tuner: ${key} is an exclusive resource and its lease could not be locked: python3 must run and the peers directory must be writable.` }
  }

  private leased(key: string, h: Holder | undefined, now: number): Verdict {
    const by = h === undefined ? 'another session' : `pid ${h.pid}, used ${now - h.last} s ago`
    return { decision: 'stop', reason: `cc-tuner: ${key} is leased to ${by}. Wait, or ask the user.` }
  }

  // Frees the lease only for its holder, checked against the holder file the shell removes it under: true when freed,
  // undefined when another session kept the lock busy.
  private async free(lock: string, me: [number, string]): Promise<boolean | undefined> {
    const text = await this.held(lock)
    const cur = holder(text)
    if (cur?.pid !== me[0] || cur.start !== me[1]) return false
    for (let i = 0; i < 3; i++) {
      const { exitCode } = await this.run(['/bin/sh', '-c', RELEASE, 'sh', lock, text])
      if (exitCode !== 2) return exitCode === 0
    }
    return undefined
  }

  // Every lease of `key` this session holds, found by its holder file: a branch or config that no longer declares the
  // resource does not keep it.
  async release(key: string): Promise<string> {
    const refused = `cc-tuner: ${key} is not leased to this session.`
    return this.serial(async () => this.known(async () => {
      const me = await this.self()
      if (me === undefined) return refused
      await this.retry(me)
      const dir = await this.dir()
      const locks: string[] = []
      for (const e of await this.w.list(dir).catch(() => [])) {
        if (!e.name.startsWith('lease.') || e.name.endsWith('.lock')) continue
        const h = holder(await this.held(`${dir}/${e.name}`))
        if (h?.key === key && h.pid === me[0] && h.start === me[1]) locks.push(`${dir}/${e.name}`)
      }
      const done = await Promise.all(locks.map(lock => this.free(lock, me)))
      if (done.includes(undefined)) return `cc-tuner: ${key} is being taken or renewed by another session; try again shortly.`
      return done.includes(true) ? `cc-tuner: released ${key}.` : refused
    }, UNREAD_TOOL))
  }

  // --- the guard ----------------------------------------------------------------------------------------
  // One event: update this session's record and answer allow, note or stop. `before` decides and, for an allowed or
  // noted call, marks the writer, so a long call counts while it runs; a stopped one marks none. `after` records the
  // paths an edit changed and moves the expected branch, only for a call the engine let run.
  async check(ev: Event): Promise<Verdict & { line?: string }> {
    // A call's own writes are done before its `after` arrives, so its window closes here, before anything is read.
    const ended = this.ms()
    const sid = ev.session_id || null
    const target = ev.path ? join(ev.cwd, ev.path) : undefined
    const here = await this.where(target !== undefined ? dirname(target) : ev.cwd)
    const plan: Planned[] = []
    if (ev.phase !== 'start' && ev.tool === 'Bash') {
      for (const st of ev.steps ?? [{} as Partial<Step>]) {
        const [from, under] = (st.dir === UNKNOWN ? '' : st.dir ?? '').split(TOP) as [string, string?]
        const d = join(under === undefined ? ev.cwd : (await this.where(join(ev.cwd, from)))?.[0] ?? ev.cwd, under === undefined ? from : `.${under}`)
        // Why the step's directory is unknown, if it is: a `cd` nobody can read, or one assumed to have worked whose
        // directory is not there.
        const lost = (st.place ?? []).length > 0 ? `git is pointed elsewhere (${listing(st.place!)})`
          : st.dir === UNKNOWN ? 'its `cd` or `-C` names a directory the guard cannot read (a variable or a substitution)'
            : st.assumed && !(await this.isDir(d)) ? `the directory of its \`cd\` or \`-C\` (${d}) does not exist` : undefined
        const [writes, sw] = [!readOnly(st), switches(st)]
        // A git step is recorded in its checkout though it only reads, so the first touch fixes the branch it started on.
        const known = lost === undefined && (writes || sw || basename(st.words?.[0] ?? '') === 'git')
        plan.push({ st, writes, switch: sw, lost: writes ? lost : undefined, at: known ? (d === norm(ev.cwd) ? here : await this.where(d)) : undefined, d })
      }
    }
    // Outside every repository only a step that finds its own targets matters: a command of the machine's shared
    // resources (a stop can be refused, and a start makes this session a user of the resource, with a record that has no
    // checkout), a removal, whose roots come from the records, and a destructive step in a directory nobody could tell. Nothing
    // that needs the cwd's checkout does.
    const bare = here === undefined && !plan.some(p => p.at !== undefined)
    if ((bare && !(ev.phase === 'before' ? await this.finds(plan) : ev.seen?.[CALL] !== undefined)) || (sid === null && ev.phase === 'start')) return { decision: 'allow', line: '' }
    // Peers or this session unknown: nothing is checked, and the call runs. Only a step that loses work, or stops a
    // process or a shared resource, stops, and the ack passes it for 30 minutes like any other: with no record to keep
    // it in, it is kept by this load. The ack covers the guarded steps, each with its directory, its own git
    // configuration and placement.
    const guarded: string[] = []
    if (ev.phase === 'before') {
      for (const p of plan) {
        const w = p.st.words ?? []
        if (await this.off((p.at ?? here)?.[0])) continue
        if (discards(w) || kills(w) || await this.stopsShared([p], here?.[0])) guarded.push([p.d, ...w, '', ...p.st.config ?? [], '', ...p.st.place ?? []].join('\0'))
      }
    }
    const k = crc32(['processes', ...guarded].join('\n'))
    if ((ev.acks ?? []).includes(k)) this.passed.set(k, this.now())
    const unread: Verdict & { line?: string } = guarded.length > 0 && this.now() - (this.passed.get(k) ?? -ACK_TTL) >= ACK_TTL
      ? { decision: 'stop', reason: `cc-tuner: ${UNREAD_PS}, so whose work this command touches is unknown. To go on, rerun it prefixed CC_TUNER_ACK=${k}.` }
      : { decision: 'allow', line: '', inactive: UNREAD_PS }
    return this.serial(() => this.known(async () => {
      const { recs, bad } = await this.load()
      const pid = await this.pid()
      if (pid === undefined) return { decision: 'allow', line: '' }
      const now = this.now()
      // A new session id in this process (/clear, an in-process resume) is followed on whatever event shows it first, so
      // a start that came where nothing is recorded cannot carry the old conversation's acks into the new one.
      if (sid !== null) {
        const own = this.mine(recs, pid, (await this.starts([pid])).get(pid))
        if (own !== undefined && own[1].session_id !== sid) await this.follow(recs, own, sid)
      }
      const [name, r] = await this.session(recs, pid, sid)
      // The window of a call that ended is kept, and the worktrees it added are recorded, before any checkout is touched.
      const opened = Number(ev.seen?.[CALL])
      if (ev.phase === 'after' && ev.tool === 'Bash' && r.open?.includes(opened)) r.open.splice(r.open.indexOf(opened), 1)
      if (ev.phase === 'after' && ev.tool === 'Bash' && ev.ok !== false && Number.isFinite(opened)) {
        r.calls = windows([...(r.calls ?? []), [opened, ended]])
        await this.born(r, plan, here, [opened, ended])
      }
      const co = here === undefined ? undefined : await this.touch(r, here)
      for (const { at } of plan) if (at !== undefined) await this.touch(r, at)
      // Before anything is decided, and before a sweep: a checkout touched first in this very call is judged mixed too.
      await this.mix(recs, [name, r])
      await this.sweep(recs)
      for (const k of ev.acks ?? []) r.acks[k] = now
      let verdict: Verdict = { decision: 'allow' }
      if (ev.phase === 'before') verdict = await new Guard(this, recs, bad, name, r, pid, here, now).judge(ev, plan, target)
      const seen: Record<string, string> = {}
      if (ev.phase === 'before' && ev.tool === 'Bash' && verdict.decision !== 'stop' && plan.some(p => p.writes)) {
        const began = this.ms()
        seen[CALL] = String(began)
        r.open = [...(r.open ?? []).filter(s => began - s < OPEN_MS), began]
      }
      const writing: Checkout[] = []
      const stash = (top: string) => this.git(top, 'rev-parse', '--verify', '--quiet', 'refs/stash').catch(() => undefined)
      if (verdict.decision !== 'stop') {
        for (const { st, at, writes, lost, switch: sw } of plan) {
          // A step in a directory nobody can read may write in the checkout of the cwd: neighbours there must know.
          const in_ = at ?? (lost === undefined ? undefined : here)
          if (ev.phase === 'before' && writes && in_ !== undefined) writing.push(r.checkouts[in_[0]]!)
          if (at === undefined) continue
          if (ev.phase === 'before' && sw) seen[at[0]] = await this.branch(at[0])
          // A stash entry this session's own call makes is its own: the newest one before and after the call tell.
          if (ev.phase === 'before' && stashes(st)) seen[STASH + at[0]] = (await stash(at[0])) ?? ''
          const had = ev.seen?.[STASH + at[0]]
          const made = ev.phase === 'after' && ev.ok !== false && had !== undefined && stashes(st) ? await stash(at[0]) : undefined
          if (made !== undefined && made !== had) r.stashes = [...(r.stashes ?? []).filter(x => x !== made), made].slice(-STASHES)
        }
        if (ev.phase === 'before' && ev.tool !== undefined && EDITS.has(ev.tool) && co !== undefined) writing.push(co)
        if (ev.phase === 'after' && ev.tool !== undefined && EDITS.has(ev.tool) && ev.ok !== false && target !== undefined && here !== undefined && co !== undefined) {
          const rel = relpath(await this.real(target), here[0])
          if (!co.paths.includes(rel)) co.paths.push(rel)
        }
        if (ev.phase === 'after' && ev.tool === 'Bash' && ev.ok !== false) {
          for (const { st, at, switch: sw } of plan) {
            if (at === undefined || !sw) continue
            const head = await this.branch(at[0])
            if (head !== (ev.seen?.[at[0]] ?? head) || head === named(st)) r.checkouts[at[0]]!.expected = head
          }
        }
      }
      r.acks = Object.fromEntries(Object.entries(r.acks).filter(([, t]) => now - t < NOTE_TTL))
      // The writer mark is the time the record is published, after every read this call waited on: a session that came
      // meanwhile has an earlier `since`, so it sees the mark as a write after it came.
      const stamp = this.now()
      for (const c of writing) c.writer = stamp
      await this.save(name, r)
      const out: Verdict & { line?: string } = { ...verdict }
      if (Object.keys(seen).length > 0) out.seen = seen
      if (ev.phase === 'start' && here !== undefined) out.line = await this.startLine(recs, name, r, here)
      return out
    }, unread))
  }

  // Whether a step stops a shared resource its own checkout's file, or the machine's, declares.
  private async stopsShared(plan: { st: Partial<Step>; at: Where | undefined }[], here: string | undefined): Promise<boolean> {
    for (const { st, at } of plan) {
      const w = st.words ?? []
      if ((await this.rules(at?.[0] ?? here)).some(([r]) => r.kind === 'shared' && r.stop.some(p => prefixed(w, p)))) return true
    }
    return false
  }

  private async finds(plan: Planned[]): Promise<boolean> {
    return plan.some(p => p.lost !== undefined || (basename(p.st.words?.[0] ?? '') === 'rm' && destroys(p.st.words ?? []))) || this.machineUse(plan.map(p => p.st.words ?? []))
  }

  // Whether a command starts or stops a shared resource the machine's own file declares.
  private async machineUse(steps: string[][]): Promise<boolean> {
    return (await this.machine()).resources.some(r => r.kind === 'shared' && [...r.start, ...r.stop].some(p => steps.some(w => prefixed(w, p))))
  }

  // A new session id in this process (/clear, /resume): acks and claims start over; a resumed session's tombstone
  // gives its paths, expected branches and claims back, and goes.
  private async follow(recs: Map<string, Rec>, [name, r]: [string, Rec], sid: string | null) {
    Object.assign(r, { session_id: sid, acks: {}, claims: {} })
    delete r.runs
    delete r.run
    const same = [...recs].filter(([n, t]) => n !== name && sid !== null && t.session_id === sid)
    const live = await this.live(same.map(([, t]) => t))
    const tomb = same.find(([, t]) => !live.has(t))
    if (tomb === undefined) return
    for (const [top, c] of Object.entries(tomb[1].checkouts)) {
      const mine = r.checkouts[top]
      const writer = Math.max(mine?.writer ?? -1, c.writer ?? -1)
      const mixed = c.mixed === true || mine?.mixed === true
      r.checkouts[top] = { ...c, writer: writer < 0 ? null : writer, paths: [...new Set([...c.paths, ...mine?.paths ?? []])], ...(mixed && { mixed }), away: true }
    }
    r.stashes = [...(tomb[1].stashes ?? []), ...(r.stashes ?? [])].slice(-STASHES)
    Object.assign(r.claims, tomb[1].claims)
    if (runsOf(tomb[1]).length > 0) r.runs = runsOf(tomb[1])
    r.calls = windows([...(tomb[1].calls ?? []), ...(r.calls ?? [])])
    r.open = [...tomb[1].open ?? [], ...r.open ?? []]
    await this.forget(recs, [tomb[0]])
  }

  private async startLine(recs: Map<string, Rec>, name: string, r: Rec, here: Where): Promise<string> {
    const parts: string[] = []
    const peers: string[] = []
    for (const [p, cos] of await this.peers(recs, name, here)) {
      for (const [top, co] of cos) peers.push(`${await this.branch(top, co.expected) || 'detached'} (${basename(top)}, pid ${p.pid})`)
    }
    if (peers.length > 0) parts.push(`live peers: ${peers.join(', ')}`)
    if (r.kept.length > 0) parts.push(`kept at /clear: ${r.kept.map(k => `${k.key} (${k.id})`).join(', ')}`)
    return parts.length === 0 ? '' : `cc-tuner: ${parts.join('; ')}. Details: peers_report.`
  }

  // The changed files as [index, worktree, path], or undefined when git did not answer: that is not a clean tree.
  // A git found too old for the inspection stays so for this load: it is not asked again before every edit and commit.
  // Ignored files (`!!`) are listed only on request, a directory an ignore rule names as one entry.
  async status([top]: Where, staged: readonly string[], path?: string, ignored = false): Promise<[string, string, string][] | undefined> {
    if (this.tooOld) return undefined
    const spec = path === undefined ? [] : ['--', path]
    const r = await this.read(top, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=all', ...(ignored ? ['--ignored=matching'] : []), ...spec).catch(() => undefined)
    if (r === undefined || r.exitCode !== 0) return undefined
    let found: [string, string, string][] = []
    for (const e of r.stdout.split('\0')) if (e.length > 3) found.push([e[0]!, e[1]!, e.slice(3)])
    // A name staged earlier in the command: the changes at or under it as staged, or a file status does not list.
    for (const p of staged) {
      const under = (e: readonly string[]) => covers(p, e[2]!)
      found = found.some(under) ? found.map(e => (under(e) ? [deleted(e) ? 'D' : 'A', ' ', e[2]] : e)) : [...found, ['A', ' ', p]]
    }
    return found
  }

  // The files under an ignored directory, or the directory's own entry when they cannot be listed or are more than
  // INSIDE_MAX. A repository in it stands as its `.git`.
  async inside(top: string, entry: [string, string, string]): Promise<[string, string, string][]> {
    const [files, dirs]: [string[], string[]] = [[], [entry[2]]]
    for (const dir of dirs) {
      const list = await this.w.list(join(top, dir)).catch(() => undefined)
      if (list === undefined || files.length + dirs.length + list.length > INSIDE_MAX) return [entry]
      if (list.some(x => x.name === '.git')) files.push(`${dir}.git`)
      else for (const x of list) x.kind === 'dir' && x.isLink !== true ? dirs.push(`${dir}${x.name}/`) : files.push(dir + x.name)
    }
    return files.map(f => ['!', '!', f])
  }

  async pidsOf(argv: readonly string[]): Promise<number[] | undefined> {
    try {
      const r = await this.run(argv)
      return r.exitCode > 1 ? undefined : r.stdout.split(/\s+/).filter(x => /^\d+$/.test(x)).map(Number)
    } catch {
      return undefined
    }
  }

  exists = async (p: string) => (await this.w.stat(p)) !== undefined
  isDir = async (p: string) => (await this.w.stat(p))?.kind === 'dir'
}

// The plans of a run record, the single `run` of an older record included.
const runsOf = (r: Rec) => r.runs ?? (r.run === undefined ? [] : [r.run])

// The lines of a plan outside its fenced code blocks: a fence is an example, as plan-lint reads it.
export function unfenced(text: string): string[] {
  const lines: string[] = []
  let fence: string | undefined
  for (const line of text.split(/\r?\n/)) {
    const delimiter = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence !== undefined) {
      if (delimiter !== null && delimiter[1]!.startsWith(fence) && /^[ \t]*$/.test(delimiter[2]!)) fence = undefined
      continue
    }
    if (delimiter !== null && (delimiter[1]![0] === '~' || !delimiter[2]!.includes('`'))) {
      fence = delimiter[1]
      continue
    }
    lines.push(line)
  }
  return lines
}

// The slices of a plan by plan-lint's rules: each from its `## Slice <n>` heading to the next `#` or `##` heading (or a
// misspelled slice heading), with the heading's title (past the separator), its lines and its checkboxes (criteria),
// indented ones included.
export interface PlanSlice { n: number; title: string; lines: string[]; total: number; done: number }
export function planSlices(text: string): PlanSlice[] {
  const slices: PlanSlice[] = []
  let cur: PlanSlice | undefined
  for (const line of unfenced(text)) {
    const heading = /^##[ \t]+Slice[ \t]+(\d+)(?:[ \t]*(?:-|—|–|:))?[ \t]*(.*)$/.exec(line)
    if (heading !== null) {
      cur = { n: Number(heading[1]), title: heading[2]!.trim(), lines: [], total: 0, done: 0 }
      slices.push(cur)
      continue
    }
    if (/^##?(?:[ \t]|$)|^#+[ \t]*slice[ \t]*#?\d/i.test(line)) cur = undefined
    if (cur === undefined) continue
    cur.lines.push(line)
    const box = /^[ \t]*-[ \t]*\[([ xX])\]/.exec(line)
    if (box !== null) { cur.total++; if (box[1] !== ' ') cur.done++ }
  }
  return slices
}

// The open slices' Owned paths of a plan, in plan order: a slice is open while one of its criteria is not
// ticked, or it has none.
export function ownedOpen(text: string): string[] {
  const paths: string[] = []
  for (const s of planSlices(text)) {
    if (s.total > 0 && s.done === s.total) continue
    for (const line of s.lines) {
      const owned = /^[ \t]*Owned paths[ \t]*:(.*)$/.exec(line)
      // Invalid plans are rejected by plan-lint. Keep every claim while the author fixes them.
      if (owned === null) continue
      for (const p of owned[1]!.split(',').map(p => p.replace(/^[ \t]+|[ \t]+$/g, '')).filter(Boolean)) if (!paths.includes(p)) paths.push(p)
    }
  }
  return paths.includes('.') ? ['.'] : paths
}

// One call's decisions: a stop throws Halt, a note is kept and the call goes on.
class Guard {
  private notes: string[] = []
  // The checkouts a switch step of this call moves, for the steps that run only if it succeeded: an unbroken chain of `&&`
  // in the same scope (a substitution's steps are a scope of their own).
  private moved = new Set<string>()
  private chains = new Map<number, Set<string>>()
  private staged = new Map<string, string[]>()
  private cwd = ''
  // Why nothing could be checked in a checkout, when a step that keeps every file ran there unchecked.
  private inactive: string | undefined

  constructor(private readonly p: Peers, private readonly recs: Map<string, Rec>, private readonly bad: string[], private readonly name: string,
    private readonly r: Rec, private readonly pid: number, private readonly here: Where | undefined, private readonly now: number) {}

  async judge(ev: Event, plan: Planned[], target: string | undefined): Promise<Verdict> {
    this.cwd = ev.cwd
    try {
      if (this.bad.length > 0 && !await this.p.off(this.here?.[0])) this.once('bad', `skipped malformed peer record ${listing(this.bad)}.`)
      if (ev.tool === 'Bash') {
        let prev: string[] = []
        for (const p of plan) {
          const { st, at } = p
          this.moved = this.chains.get(st.scope ?? 0) ?? new Set()
          this.chains.set(st.scope ?? 0, this.moved)
          if (st.op !== '&&') this.moved.clear()
          const w = st.words ?? []
          if (w.length > 0 && !await this.p.off((at ?? this.here)?.[0])) await this.step(w, p, prev)
          prev = w
        }
      } else if (target !== undefined && this.here !== undefined && !await this.p.off(this.here[0])) {
        await this.edit(this.here, relpath(await this.p.real(target), this.here[0]))
      }
    } catch (err) {
      if (err instanceof Halt) return { decision: 'stop', reason: `cc-tuner: ${[...this.notes, err.message].join(' ')}` }
      throw err
    }
    const said = this.inactive === undefined ? {} : { inactive: this.inactive }
    return this.notes.length > 0 ? { decision: 'note', reason: `cc-tuner: ${this.notes.join(' ')}`, ...said } : { decision: 'allow', ...said }
  }

  private peers(at: Where, awake = false) { return this.p.peers(this.recs, this.name, at, awake) }
  // Every reason is one line under one `cc-tuner:`; a note is a sentence of it.
  private note(text: string) { this.notes.push(text) }

  private once(key: string, text: string) {
    if (this.now - (this.r.acks[key] ?? 0) >= NOTE_TTL) {
      this.r.acks[key] = this.now
      this.note(text)
    }
  }

  // The safe way comes first; the ack is the way on (`way` words it), and its use is the agent's own call only where a
  // peer owns what is at stake.
  private stop(action: string, target: string, text: string, safe = '', peer = true, way = 'To go on, rerun it') {
    const k = crc32(`${action}|${target}`)
    if (this.now - (this.r.acks[k] ?? 0) >= ACK_TTL) {
      throw new Halt(`${text}${safe && ` ${safe}`} ${way} prefixed CC_TUNER_ACK=${k}.` + (peer ? " Your call, not the user's." : ''))
    }
  }

  // The git configuration the step in hand was given for itself (`-c`, `--config-env`, GIT_CONFIG*).
  private config: readonly string[] = []

  // That configuration is no setting the guard read, and some of it changes what a command reaches (`submodule.recurse`,
  // `core.worktree`), so a command that discards anything and carries such a key has an unread scope. A key that only
  // shapes how git talks, signs or names its author (INERT_CONFIG) changes nothing the guard inspects.
  private configured(top: string, label: string) {
    const keys = [...new Set(this.config.map(x => x.split('=')[0]!).filter(k => !INERT_CONFIG.test(k)))]
    if (keys.length === 0) return
    this.stop('git config', `${top}|config`, `\`${label}\` sets git config for itself (${listing(keys)}), which the guard does not read.`,
      'Drop -c, --config-env and GIT_CONFIG_*, or check the tree yourself.', false)
  }

  // git and gh act on the checkout of their directory; rm and kill reach past it, so outside a repository
  // they are read from the cwd's.
  private async step(w: string[], { st, at, d, lost }: Planned, prev: string[]) {
    this.config = st.config ?? []
    const name = basename(w[0]!)
    const scope = at ?? this.here
    await this.shared(w, at)
    if (lost !== undefined && (name === 'git' || name === 'gh' || name === 'rm')) {
      // Where nobody can tell the checkout: a step that loses work stops, any other the guard decides stops only next
      // to a live peer, and the rest is a note there.
      if (discards(w) || (destroys(w) && await this.near(scope))) await this.unresolved(w, scope, lost, st.place)
      else if (!destroys(w)) await this.unsure(scope, `could not read the directory of \`${brief(w)}\`; peers_report shows who works there.`)
      return
    }
    if (name === 'git' && at !== undefined) await this.git(w, at, d)
    else if (name === 'gh' && at !== undefined) await this.gh(w, at, d)
    else if (name === 'kill' || name === 'pkill' || name === 'killall') { if (scope !== undefined) await this.kill(name, w.slice(1), scope, prev) }
    else if (name === 'rm' && has(w.slice(1), '--recursive', 'rR')) await this.remove(scope, d, brief(w), operands(w.slice(1)))
    else if (OPAQUE.has(name) && NAMES_A_COMMAND.test(w.slice(1).join(' '))) await this.unsure(scope, `could not read \`${brief(w)}\`; peers_report shows who works here.`)
    if (at !== undefined) await this.clobbers(w, st, at, d)
  }

  // Whether a live session works next to `scope`, or anywhere when the cwd is in no repository.
  private async near(scope: Where | undefined): Promise<boolean> {
    return scope === undefined ? (await this.p.users(this.recs, this.name, undefined, true)).length > 0 : (await this.peers(scope)).length > 0
  }

  // A step in a directory nobody could tell (`lost` says why) acts on a checkout nobody can name, so it stops. The
  // absolute operands of a removal do not depend on the directory.
  private async unresolved(w: string[], scope: Where | undefined, lost: string, place: readonly string[] = []) {
    const rm = basename(w[0]!) === 'rm'
    const named = rm ? operands(w.slice(1)) : []
    const known = named.filter(x => x.startsWith('/'))
    if (rm) await this.remove(scope, '/', brief(w), known)
    if (!rm || known.length < named.length) {
      this.stop('unresolved', `${this.here?.[0] ?? ''}|${[...place, ...w].join(' ')}`, `cannot tell which checkout \`${brief(w)}\` runs in: ${lost}.`,
        'Use `cd <literal dir> && …` or `git -C <literal dir>`.', false)
    }
  }

  // A file a live peer edited in this checkout that the step overwrites (`>`) or removes (`rm`): the note an edit of
  // it gets, said once an hour.
  private async clobbers(w: string[], st: Partial<Step>, at: Where, d: string) {
    const removed = basename(w[0]!) === 'rm' && !has(w.slice(1), '--recursive', 'rR') ? operands(w.slice(1)).map(x => join(d, x)) : []
    const targets = [...(st.outputs ?? []).map(o => join(this.cwd, o)), ...removed]
    if (targets.length === 0) return
    const there = (await this.peers(at)).flatMap(([r, cos]) => cos.filter(([t]) => t === at[0]).map(([, co]) => [r, co] as const))
    if (there.length === 0) return
    for (const target of targets) {
      const rel = relpath(await this.p.real(target), at[0])
      for (const [r, co] of there) {
        if (owns(co.paths, rel)) this.once(`over:${r.pid}:${at[0]}|${rel}`, `${rel} has edits by ${who(r, co)}, and \`${brief(w)}\` ${removed.includes(target) ? 'removes' : 'overwrites'} it; read it first.`)
      }
    }
  }

  // A shared resource's stop command, while another session uses the resource.
  private async shared(w: string[], at: Where | undefined) {
    for (const [res, machine] of await this.p.rules(at?.[0])) {
      if (res.kind !== 'shared' || !res.stop.some(p => prefixed(w, p))) continue
      const [user] = await this.p.users(this.recs, this.name, at, machine)
      if (user !== undefined) this.stop('stop', res.key, `\`${brief(w)}\` would stop ${res.key}, which ${user} also uses.`)
    }
  }

  private async git(w: string[], at: Where, d: string) {
    const top = at[0]
    if (w.length < 2) return
    const [sub, a, label] = [w[1]!, w.slice(2), brief(w)]
    // Paths listed in a file are never read: the file can change before the command reads it, so the scope is unresolved.
    const listed = a.some(x => x === '--pathspec-from-file' || x.startsWith('--pathspec-from-file='))
    const after = listed ? undefined : a.includes('--') ? a.slice(a.indexOf('--') + 1) : undefined
    const args = (x: readonly string[]) => (listed ? undefined : x)
    if (sub.startsWith('-')) {
      await this.unsure(at, `could not read \`${label}\`; peers_report shows who works in ${top}.`)
    } else if (sub === 'switch' || sub === 'checkout') {
      // What a checkout overwrites: the paths after `--`, or its operands past a tree. `git checkout main --` names none: a switch.
      const ops = operands(a)
      const paths = sub === 'switch' || has(a, '--orphan', 'bB') ? [] : after ?? (ops[0] === ADDED || await this.p.isPath(top, d, ops[0]) ? ops : ops.slice(1))
      if (listed || paths.length > 0) {
        await this.recursing(at, label, 'checkout', a)
        await this.lose(at, d, label, 'checkout', 'overwrite', 'tracked', args(paths))
      } else {
        if (has(a, '--force', 'f') || a.includes('--discard-changes')) {
          await this.recursing(at, label, sub, a)
          await this.lose(at, d, label, sub, 'discard', 'tracked', undefined, has(a, '--orphan') ? undefined : checkedOut(a))
        }
        await this.switch(at)
        this.moved.add(top)
      }
    } else if (rewrites(sub, a)) {
      await this.switch(at, `\`${label}\``)
    } else if (sub === 'reset' && a.includes('--hard')) {
      await this.recursing(at, label, 'reset', a)
      await this.lose(at, d, label, 'reset', 'discard', 'tracked', undefined, operands(a.slice(0, a.includes('--') ? a.indexOf('--') : a.length))[0] ?? 'HEAD')
    } else if (sub === 'stash') {
      const op = stashOp(a)
      if (op === 'drop' || op === 'clear') await this.stashDrop(at, label, op === 'drop' ? operands(a.slice(1))[0] ?? '0' : undefined)
      else if (op === 'push' || op === 'save') {
        await this.lose(at, d, label, 'stash', 'stash away', has(a, '--all', 'a') ? 'everything' : has(a, '--include-untracked', 'u') ? 'all' : 'tracked', after, undefined, f => f.endsWith('/.git'))
      }
    } else if (sub === 'clean' && discards(w)) {
      const { rest, kept } = cleanArgs(a)
      const [paths, only] = [operands(rest), has(rest, '-X', 'X')]
      // What -e names is left, and with -X it is taken as an ignored file is, a `!` name left. Without -d an ignored directory
      // stays, and without a second -f a repository in one.
      const named = (f: string, not = '') => kept.some(p => p.startsWith(not) && ignores(p.slice(not.length), f))
      const twice = flags(rest).join('').replace(/--force/g, 'f').replace(/[^f]/g, '').length > 1
      await this.lose(at, d, label, 'clean', 'delete', only || has(rest, '-x', 'x') ? 'loose' : 'untracked', paths.length > 0 ? paths : ['.'], undefined,
        (f, x) => (only ? (x === '?' ? !named(f) : named(f, '!')) : named(f)) || (f.endsWith('/') && paths.length === 0 && !has(rest, '-d', 'd')) || (f.endsWith('/.git') && !twice))
    } else if (sub === 'restore' && discards(w)) {
      await this.recursing(at, label, 'restore', a)
      await this.lose(at, d, label, 'restore', 'overwrite', 'tracked', args(operands(unsourced(a))))
    } else if (sub === 'commit') {
      await this.drift(at, label)
      const { paths, all, include, only, amend } = commitArgs(a)
      if (listed) await this.lose(at, d, label, 'commit', 'commit', 'tracked')
      else if (paths.length === 0) {
        if (!(only && amend && !all)) await this.lose(at, d, label, 'commit', 'commit', all ? 'tracked' : 'staged')
      } else {
        if (include) await this.lose(at, d, label, 'commit', 'commit', 'staged')
        await this.lose(at, d, label, 'commit', 'commit', 'tracked', paths)
      }
    } else if (sub === 'add') {
      const named = listed ? [] : operands(a)
      const wide: string[] = []
      for (const x of named) if (x === '.' || unresolved(x) || await this.p.isDir(join(d, x))) wide.push(x)
      const staged = this.staged.get(top) ?? []
      for (const x of named) if (!wide.includes(x)) staged.push(relpath(await this.p.real(join(d, x)), top))
      this.staged.set(top, staged)
      if (has(a, '--all', 'A') || listed) await this.lose(at, d, label, 'add', 'stage', 'all')
      else if (has(a, '--update', 'u')) await this.lose(at, d, label, 'add', 'stage', 'tracked', named.length > 0 ? named : undefined)
      else if (wide.length > 0) await this.lose(at, d, label, 'add', 'stage', 'all', wide)
    } else if (sub === 'push') {
      await this.drift(at, label)
      if (has(a, '--delete', 'd')) await this.delete(at, operands(a).slice(1), label)
      await this.delete(at, operands(a).filter(x => x.startsWith(':')).map(x => x.slice(1)), label)
      // A forced push rewrites the branches it names (the one HEAD holds when it names none, every one with --all or
      // --mirror): a peer on one of them would build on commits that are gone.
      const specs = operands(a).slice(1)
      if (forces(a) || specs.some(x => x.startsWith('+'))) {
        const head = await this.p.branch(top)
        const dst = (x: string) => { const n = x.replace(/^\+/, '').split(':').pop()!.replace(/^refs\/heads\//, ''); return n === 'HEAD' ? head : n }
        const forced = specs.filter(x => forces(a) || x.startsWith('+')).map(dst)
        await this.delete(at, has(a, '--all') || has(a, '--mirror') ? undefined : forced.length > 0 ? forced : [head], label, 'rewrite')
      }
    } else if (sub === 'branch' && has(a, '--delete', 'dD')) {
      await this.delete(at, operands(a), label)
    } else if (sub === 'worktree' && a[0] === 'remove') {
      await this.remove(at, d, label, operands(a.slice(1)))
    }
  }

  private async gh(w: string[], at: Where, d: string) {
    if (w.length < 3 || w[1] !== 'pr' || (w[2] !== 'create' && w[2] !== 'merge' && w[2] !== 'checkout')) return
    const label = brief(w)
    if (w[2] === 'checkout') {
      if (has(w.slice(3), '--force', 'f')) await this.lose(at, d, label, 'gh pr checkout', 'discard', 'tracked')
      await this.switch(at)
      this.moved.add(at[0])
      return
    }
    await this.drift(at, label)
    if (w[2] !== 'merge' || !has(w.slice(3), '--delete-branch', 'd')) return
    const sel: string[] = []
    let skip = false
    for (const x of w.slice(3)) {
      if (skip) skip = false
      else if (VALUED.has(x)) skip = true
      else if (!x.startsWith('-')) sel.push(x)
    }
    if (sel.length === 0) await this.delete(at, [await this.p.branch(at[0])], label)
    else if (/^\d+$|^https?:\/\//.test(sel[0]!)) await this.unsure(at, `\`${label}\` deletes a branch it does not name; peers_report shows who works on which.`)
    else await this.delete(at, [sel[0]!], label)
  }

  // What moves the files of a checkout under a peer that works there: a branch switch, or `what` (a rebase, a merge, a
  // pull, a reset that keeps local changes). One ack covers them all for the checkout.
  private async switch(at: Where, what = 'switching branches') {
    const top = at[0]
    const here = (await this.peers(at)).flatMap(([r, cos]) => cos.filter(([t]) => t === top).map(([, co]) => [r, co] as const))
    const busy = here.filter(([, co]) => co.writer !== null && this.now - co.writer < WRITER_WINDOW)
    if (busy.length > 0) this.stop('switch', top, `${who(...busy[0]!)} works in ${top}; ${what} there changes its files.`, 'Take a worktree instead: `git worktree add <path> <branch>`.')
    else if (here.length > 0) this.note(`${who(...here[0]!)} has its cwd in ${top}; ${what} there changes its files.`)
  }

  // HEAD is not the branch this session was last on there: someone else moved it (the user, a script, another
  // session). Which branch the work belongs on is the agent's to say, once: the ack makes HEAD the expected branch.
  private async drift(at: Where, label: string) {
    const top = at[0]
    const co = this.r.checkouts[top]!
    const head = await this.p.branch(top)
    if (this.moved.has(top) || head === co.expected || await this.p.rebasing(top)) return
    const [on, was] = [head || 'a detached HEAD', co.expected || 'a detached HEAD']
    this.stop('drift', `${top}|${head}`, `\`${label}\` would run on ${on} in ${top}; this session was last on ${was}.`, '', false, `If the work belongs on ${on}, rerun it`)
    co.expected = head
  }

  // The paths this session edited in a checkout.
  private own(top: string): string[] {
    return this.r.checkouts[top]?.paths ?? []
  }

  // The files of the step in hand that only the times of the calls show to be this session's, next to another session.
  private beside: string[] = []
  // The deletions it stages or commits that came before this session or next to another one: whose they are is not known.
  private dropped: string[] = []

  // Whether another session that ever wrote in the checkout had a Bash call running at a moment (ms), as its record tells.
  // A record that cannot tell counts as running: one from before `open` up to an hour past its last mark, one whose oldest
  // calls were dropped before the first it kept.
  private running(top: string): (t: number) => boolean {
    const theirs = [...this.recs].filter(([n, r]) => n !== this.name && (r.checkouts[top]?.writer ?? null) !== null).map(([, r]) => r)
    return t => theirs.some(({ open, calls = [], checkouts }) => (open === undefined && t < checkouts[top]!.writer! * 1000 + OPEN_MS) || open?.some(s => t >= s && t - s < OPEN_MS)
      || calls.some(([s, e]) => t >= s && t <= e) || (calls.length >= CALLS && t < calls[0]![0]))
  }

  // Whether a changed file is someone else's. This session's own are the paths it edited and, in a checkout no other
  // session writes in, the files whose inode last changed inside one of its own Bash calls; a file already changed when
  // it came never is. Anything changed between its calls (the user, a tool left running, a copy that kept old times) is not.
  // A deletion has no time and nothing to lose. A step that keeps every file takes it, with a note when it may not be this
  // session's; one that discards takes it in such a checkout when it came after this session did and nothing is left on disk.
  // A commit that names paths (`named`) takes what is on disk at them, also at a name that left the index: that is content.
  // Next to another session such a file is its own only for a step that keeps every file (`keeps`), and only when no call of
  // the other ran then: a background task of the other still can have made it, so the step says so.
  private async others(at: Where, changed: readonly [string, string, string][], keeps = false, named = false): Promise<(e: readonly [string, string, string]) => boolean> {
    const top = at[0]
    this.beside = []
    this.dropped = []
    const co = this.r.checkouts[top]
    const [mine, found] = [this.own(top), co?.found]
    const edited = [...this.recs].filter(([n]) => n !== this.name).flatMap(([, r]) => r.checkouts[top]?.paths ?? [])
    const mixed = co?.mixed === true
    const calls = mixed && !keeps ? [] : this.r.calls ?? []
    const taken = mixed ? this.running(top) : () => false
    const open = changed.filter(([, , f]) => !owns(mine, f) && found !== undefined && !owns(found, f))
    const times = await this.p.ctimes([...new Set([...open, ...changed.filter(deleted)].map(([, , f]) => join(top, f)))])
    const time = (f: string) => times.get(join(top, f))
    const made = new Set(open.map(([, , f]) => f).filter(f => !owns(edited, f) && within(calls, time(f)) && !taken(Math.floor(time(f)!))))
    // Nothing left on disk either: a file only taken out of the index, or replaced by a directory, still has content.
    const away = (f: string) => times.whole && !f.includes('\n') && time(f) === undefined
    const came = new Set(open.map(([, , f]) => f))
    if (mixed) this.beside = changed.filter(e => !deleted(e) && made.has(e[2])).map(([, , f]) => f)
    if (keeps) this.dropped = changed.filter(e => deleted(e) && !owns(mine, e[2]) && (mixed || !came.has(e[2])) && (!named || away(e[2]))).map(([, , f]) => f)
    // Judged by the entry, not the name: a file taken out of the index and written anew is listed as both.
    // An ignored directory still listed as one is too large to look into.
    return e => (e[0] === '!' && e[2].endsWith('/')) || (!owns(mine, e[2]) && !(deleted(e) ? (keeps && (!named || away(e[2]))) || (!mixed && came.has(e[2]) && away(e[2])) || made.has(e[2]) : made.has(e[2])))
  }

  // A note that only matters next to a peer: a session alone in its product gets none.
  private async unsure(at: Where | undefined, text: string) {
    if (at === undefined || (await this.peers(at)).length > 0) this.note(text)
  }

  // The changed files of a checkout this session did not edit, within the paths a command reaches.
  // `into` is a commit about to be checked out over the tree: the untracked files its tree holds are overwritten too;
  // `spared` tells a file the command leaves.
  private async foreign(at: Where, kinds: Kinds, specs: readonly string[] | undefined, d: string, into?: string, keeps = false, named = false, spared = (_f: string, _x: string) => false): Promise<string[] | undefined> {
    const top = at[0]
    const status = await this.p.status(at, this.staged.get(top) ?? [], undefined, KINDS[kinds]('!'))
    if (status === undefined) return undefined
    let reach: string[] | undefined = []
    for (const x of specs ?? [':/']) {
      const f = relpath(await this.p.real(join(d, x)), top)
      // An expansion the shell alone can make reaches every file, unless a file has that name.
      if (unresolved(x) || (!keeps && expands(x) && !status.some(e => e[2] === f) && !await this.p.exists(join(d, x)))) { reach = undefined; break }
      reach.push(f)
    }
    const takes = ([x, , f]: readonly [string, string, string]) => (reach === undefined || reach.some(r => covers(r, f))) && KINDS[kinds](x) && !spared(f, x)
    const changed = (await Promise.all(status.map(e => (e[0] === '!' && e[2].endsWith('/') && takes(e) ? this.p.inside(top, e) : [e])))).flat()
    const theirs = await this.others(at, changed, keeps, named)
    const reached = changed.filter(takes)
    const lost = [...new Set(reached.filter(theirs).map(([, , f]) => f))]
    this.beside = this.beside.filter(f => reached.some(e => e[2] === f && !deleted(e)))
    this.dropped = this.dropped.filter(f => reached.some(e => e[2] === f && deleted(e)))
    const loose = into === undefined ? [] : changed.filter(e => e[0] === '?' && theirs(e) && !lost.includes(e[2])).map(([, , f]) => f)
    if (loose.length === 0) return lost
    const tree = await this.p.tree(top, into!)
    if (tree === undefined) return undefined
    // A path collides when the tree holds it, a file above it, or a directory at it.
    const dirs = new Set<string>()
    for (const t of tree) for (let i = t.indexOf('/'); i !== -1; i = t.indexOf('/', i + 1)) dirs.add(t.slice(0, i))
    const above = (f: string) => [...f.matchAll(/\//g)].some(m => tree.has(f.slice(0, m.index)))
    return [...lost, ...loose.filter(f => tree.has(f) || dirs.has(f) || above(f))]
  }

  // A checkout whose status could not be read (a git older than 2.42 is one cause): whose the changed files are is
  // unknown. A step that would lose them stops, with one ack per checkout.
  private unreadable(top: string) { return `could not read git status in ${top}${this.p.tooOld ? ' (the guard needs git 2.42 or newer)' : ''}` }
  private unread(top: string, label: string, verb: string) {
    this.stop('unread', top, `${this.unreadable(top)}, so \`${label}\` may ${verb} files this session did not make.`, '', false)
  }

  // Who edited the files, as a reason names it, and whether every one of them has an owner.
  private async owner(top: string, files: string[]): Promise<[text: string, whole: boolean]> {
    const names = [...this.recs].filter(([n, r]) => n !== this.name && r.checkouts[top] !== undefined
      && files.some(f => owns(r.checkouts[top]!.paths, f)))
    const live = await this.p.starts(names.map(([, r]) => r.pid))
    const said = names.map(([, r]) => (live.get(r.pid) === r.start ? who(r, r.checkouts[top]!) : `pid ${r.pid}, exited`)).join(', ')
    const rest = files.filter(f => !names.some(([, r]) => owns(r.checkouts[top]!.paths, f)))
    return [said === '' ? NO_OWNER : rest.length === 0 ? said : `${said}; ${listing(rest)}: ${NO_OWNER}`, rest.length === 0]
  }

  // A step that stages or commits keeps every file, so with no live peer it runs and the files it takes that this
  // session did not make are a note; one that discards them stops whoever is around. Next to a peer, files that changed
  // during this session's own calls alone are staged and committed with a note, once an hour for the same files.
  private async lose(at: Where, d: string, label: string, action: string, verb: string, kinds: Kinds, specs?: readonly string[], into?: string, spared?: (f: string, x: string) => boolean) {
    const top = at[0]
    const keeps = verb === 'commit' || verb === 'stage'
    if (!keeps) this.configured(top, label)
    const files = await this.foreign(at, kinds, specs, d, into, keeps, verb === 'commit' && specs !== undefined, spared)
    if (this.dropped.length > 0) this.once(`dropped:${top}|${crc32([...this.dropped].sort().join('\n'))}`, `\`${label}\` ${verb}s the deletion of ${listing(this.dropped)}, which may not be this session's; check it is meant.`)
    if (files === undefined) {
      if (keeps) this.inactive = this.unreadable(top)
      else this.unread(top, label, verb)
    } else if (files.length > 0) {
      if (keeps && (await this.peers(at)).length === 0) this.note(`\`${label}\` ${verb}s ${listing(files)}, which this session did not make.`)
      else await this.foreignStop(action, top, files, `\`${label}\` would ${verb} ${listing(files)} in ${top}`)
    } else if (this.beside.length > 0) {
      const [near] = (await this.peers(at)).flatMap(([r, cos]) => cos.filter(([t]) => t === top).map(([, co]) => who(r, co)))
      if (near !== undefined) this.once(`beside:${top}|${crc32([...this.beside].sort().join('\n'))}`, `\`${label}\` ${verb}s ${listing(this.beside)}, changed during this session's own calls; ${near} works here too, so check the diff.`)
    }
  }

  // Status ignores submodules, so what a destructive command discards inside them is not inspected: a recursion stops.
  private async recursing(at: Where, label: string, action: string, a: readonly string[]) {
    this.configured(at[0], label)
    // The last recursion flag wins; an attached value turns it off only when it is a false word.
    const last = flags(a).filter(x => /^--(no-)?recurse-submodules(=|$)/.test(x)).pop()
    const off = last !== undefined && (last.startsWith('--no-') || /=(no|off|false|0)$/i.test(last))
    if (off || (last === undefined && (await this.p.recurses(at[0])) === false)) return
    this.stop(action, `${at[0]}|submodules`, `\`${label}\` reaches the submodules of ${at[0]}, which the guard does not inspect.`,
      'Add --no-recurse-submodules, or check them yourself.', false)
  }

  private async foreignStop(action: string, target: string, files: string[], text: string) {
    const [owner, whole] = await this.owner(target, files)
    this.stop(action, `${target}|${[...files].sort().join('|')}`, `${text} (${owner}).`,
      'Name your own paths instead.', whole, whole ? undefined : 'If the task itself calls for it, rerun it')
  }

  // `entry` is the stash entry a drop names (`0` when it names none), undefined for a clear. An entry this session's own
  // call made is its own to drop.
  private async stashDrop(at: Where, label: string, entry: string | undefined) {
    const sharing = (await this.peers(at, true)).flatMap(([r, cos]) => cos.filter(([, co]) => co.repo === at[1] && co.writer !== null).map(([top, co]) => [r, top, co] as const))
    if (sharing.length === 0) return
    const sha = entry === undefined ? undefined : await this.p.git(at[0], 'rev-parse', '--verify', '--quiet', /^\d+$/.test(entry) ? `stash@{${entry}}` : entry).catch(() => undefined)
    if (sha !== undefined && (this.r.stashes ?? []).includes(sha)) return
    const [r, top, co] = sharing[0]!
    this.stop('stash drop', at[1], `\`${label}\` would drop a stash that ${who(r, co)} shares, working in ${top}.`)
  }

  // The branches a step deletes or rewrites (every branch when `names` is undefined) that a peer works on.
  private async delete(at: Where, names: readonly string[] | undefined, label: string, verb = 'delete') {
    for (const [r, cos] of await this.peers(at, true)) {
      for (const [top, co] of cos) {
        if (co.repo === at[1] && co.expected !== '' && (names === undefined || names.includes(co.expected))) {
          this.stop(`${verb} branch`, `${at[1]}:${co.expected}`, `\`${label}\` would ${verb} ${co.expected}, the branch ${who(r, co)} works on in ${top}.`)
        }
      }
    }
  }

  // The checkouts a recursive removal of `path` reaches: every root at or under it that a record names (live or a
  // tombstone), this session's own, the one holding the session's cwd and the step's own, and the target itself when it
  // is one. A parent of a checkout is removed with it, so each is read as a direct removal of it would be.
  private async roots(path: string, at: Where | undefined, there: Where | undefined): Promise<Where[]> {
    const prefix = path.endsWith('/') ? path : `${path}/`
    const tops = [...this.recs.values(), this.r].flatMap(r => Object.keys(r.checkouts)).concat(at?.[0] ?? [], this.here?.[0] ?? [], there?.[0] ?? [])
    const found: Where[] = []
    for (const top of [...new Set(tops)].filter(t => t === path || t.startsWith(prefix)).sort()) {
      const w = await this.p.where(top)
      if (w?.[0] === top) found.push(w)
    }
    return found
  }

  // What an operand of a removal names: its path, or every known checkout, file another session edited and directory above
  // them that a glob or an expansion can stand for. undefined when it can stand for anything.
  private async reached(p: string, d: string): Promise<string[] | undefined> {
    const path = await this.p.real(join(d, p))
    if (!(expands(p) || GLOB.test(p)) || await this.p.exists(path)) return [path]
    const re = pattern(/^[~$]/.test(p) ? p : path)
    if (re === undefined) return undefined
    const known = [this.here?.[0] ?? [], ...[...this.recs, [this.name, this.r] as const].flatMap(([n, r]) => Object.entries(r.checkouts).flatMap(([top, co]) => [top, ...(n === this.name ? [] : co.paths.map(f => join(top, f)))]))].flat()
    const above = known.flatMap(x => x.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/')))
    return [...new Set(above)].filter(x => x !== '' && re.test(x)).sort()
  }

  private async remove(at: Where | undefined, d: string, label: string, paths: readonly string[]) {
    const reached = await Promise.all(paths.map(p => this.reached(p, d)))
    if (at !== undefined && reached.includes(undefined) && (await this.peers(at)).length > 0) {
      this.stop('unresolved', `${this.here?.[0] ?? ''}|${label}|${paths.join(' ')}`, `cannot tell what \`${label}\` removes: a variable, a substitution or xargs names it.`, 'Name the directory literally.', false)
    }
    for (const path of new Set(reached.flatMap(x => x ?? []))) {
      const there = await this.p.where(path)
      const roots = await this.roots(path, at, there)
      for (const w of there ?? at ? [...roots, (there ?? at)!] : roots) {
        for (const [r, cos] of await this.peers(w, true)) {
          for (const [top, co] of cos) {
            if (top === path || top.startsWith(`${path}/`)) this.stop('remove', path, `\`${label}\` would remove ${path}, where ${who(r, co)} works.`)
          }
        }
      }
      for (const w of roots) {
        const files = await this.foreign(w, 'all', undefined, w[0])
        if (files === undefined) this.unread(w[0], label, 'delete')
        else if (files.length > 0) await this.foreignStop('remove', w[0], files, `\`${label}\` would delete ${listing(files)} in ${w[0]}`)
      }
      // A directory inside a checkout: the uncommitted files under it that another session's record names go with it.
      if (there === undefined || !path.startsWith(`${there[0]}/`)) continue
      const rel = relpath(path, there[0])
      const theirs = [...this.recs].filter(([n]) => n !== this.name).flatMap(([, r]) => r.checkouts[there[0]]?.paths ?? []).filter(f => covers(rel, f))
      if (theirs.length === 0) continue
      const files = (await this.foreign(there, 'all', [rel], there[0]))?.filter(f => owns(theirs, f))
      if (files === undefined) this.unread(there[0], label, 'delete')
      else if (files.length > 0) await this.foreignStop('remove', there[0], files, `\`${label}\` would delete ${listing(files)} in ${there[0]}`)
    }
  }

  private async kill(name: string, a: string[], at: Where, prev: string[]) {
    if (probes(name, a)) return
    const peers = new Map<number, [Rec, Checkout]>()
    for (const [r, cos] of await this.peers(at, true)) for (const [, co] of cos) peers.set(r.pid, [r, co])
    if (peers.size === 0) return
    let pids: number[] | undefined
    if (name === 'kill') {
      const named = a.filter(x => /^\d+$/.test(x)).map(Number)
      pids = named.length > 0 ? named : prev[0] === 'lsof' || prev[0] === 'pgrep' ? await this.p.pidsOf(prev) : undefined
    } else if (name === 'pkill') {
      pids = await this.p.pidsOf(['pgrep', ...a.filter(x => !SIGNAL.test(x))])
    } else {
      pids = []
      for (const x of operands(a)) pids.push(...(await this.p.pidsOf(['pgrep', '-x', x]) ?? []))
    }
    const label = brief([name, ...a])
    if (pids === undefined) return this.note(`could not tell which process \`${label}\` stops; peers_report shows each peer's pid.`)
    const table = await this.p.table()
    for (const pid of pids) {
      let [p, hops, row] = [pid, 0, await this.p.parent(pid, table)]
      while (row !== undefined && p > 1 && p !== this.pid && !peers.has(p) && hops < 64) [p, hops, row] = [row.ppid, hops + 1, await this.p.parent(row.ppid, table)]
      if (peers.has(p)) this.stop('kill', String(pid), `\`${label}\` would stop ${p === pid ? 'the session' : `process ${pid}, started by the session`} ${who(...peers.get(p)!)}.`)
    }
  }

  private async edit(at: Where, rel: string) {
    const [top, common] = at
    const key = `dirty:${top}|${rel}`
    const changed = owns(this.own(top), rel) || this.now - (this.r.acks[key] ?? 0) < NOTE_TTL ? [] : (await this.p.status(at, [], rel)) ?? []
    if (changed.length > 0 && changed.some(await this.others(at, changed))) {
      this.once(key, `${rel} has uncommitted changes this session did not make (${(await this.owner(top, [rel]))[0]}); read it before overwriting.`)
    }
    for (const [r, cos] of await this.peers(at)) {
      for (const [t, co] of cos) {
        if (t === top && co.writer !== null) this.once(`note:${r.pid}:${top}`, `${who(r, co)} also writes in ${top}; its edits may land next to yours.`)
      }
      for (const [plan, c] of Object.entries(r.claims).sort(([x], [y]) => (x < y ? -1 : 1))) {
        for (const p of c.paths) {
          if (c.repo === common && overlaps(rel, p)) this.once(`note:${r.pid}:${p}`, `${who(r, cos[0]![1])} claims ${p} (${plan}); this edit may conflict with it.`)
        }
      }
    }
  }
}
