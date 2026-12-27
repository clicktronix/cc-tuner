import type { EngineInterface } from 'claude-code'

// Sessions of one product see each other: who is live next to this session, on which branch, claiming and
// editing which paths, and what the guard decides for a call (allow, a note, or a stop with its reason).
//
// One JSON record per Claude session in the record directory (CC_TUNER_PEERS_DIR, default
// ~/.cache/cc-tuner/sessions). A session writes only its own record, one write at a time in this
// process; other records are only read, and one that does not parse or has the wrong shape or version is skipped and
// noted. A session is its Claude process, pid plus start time; a nested `claude -p` is a session of its own, a peer of the
// process that started it. A record whose process is gone, or is another process now, is a tombstone: no
// longer a peer. It is removed after 24 h; a resumed session with the same session_id adopts it, also in a running process
// (`/resume`). `/clear` drops acks, claims and the run record.
//
//   {v: 1, session_id, pid, start, seen, claims: {<plan>: {repo, paths}}, acks: {<key>: <epoch>}, kept: [{id, key, top}],
//    checkouts: {<toplevel>: {repo, expected, writer, paths, before}}, runs: [<plan>]}
//
// kept: the shared-resource tasks this process started, which /clear and a reload of the module leave running.
// repo: the git common directory, so worktrees of one repository share it.
// expected: the branch at the first touch, moved when HEAD changed during this session's own call (next to another writer only
// when the call held a switch-like step) or a step named the branch HEAD holds.
// writer: the epoch of the last call the guard let through that could write, marked before it runs.
// paths: what Edit/Write changed and no commit took yet. before: the files already changed at the first touch, only ever shrunk.
// acks: also the hourly notes. seen: the epoch of the session's last call of any tool, renewed at most once a minute; after 8 h
// the session is idle and blocks nothing. Fields of an older or a newer version are ignored.
//
// Git does not record who changed a file, and the guard does not guess: what a step loses is saved first, under
// refs/cc-tuner/saved, and the note names the ref and the way back. A file its filters call clean is clean; submodules are ignored.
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

// A step's directory when a `cd` could not be read: the checkout it acts on is not known.
export const UNKNOWN = '\0'
// The arguments xargs adds to a command, as a word of the step.
export const ADDED = '$@'
export const GLOB = /[*?[{]/
// op joins a step to the one before it: `&&`, `||`, `;` or `|`, empty for the first.
// place: what points its git at another repository or index.
// assumed: `dir` holds only if a `cd` the step does not wait on succeeded; heavy: heavy.sh starts it, in one of the machine's slots.
export interface Step {
  words: string[]; dir: string; op: string; writes: boolean; scope?: number; place?: string[]
  assumed?: boolean; heavy?: boolean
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
// `before`: the files already changed when the session first touched the checkout.
interface Checkout { repo: string; expected: string; writer: number | null; paths: string[]; before?: string[] }
export interface Rec {
  v: 1; session_id: string | null; pid: number; start: string; seen: number
  claims: Record<string, { repo: string; paths: string[] }>; acks: Record<string, number>; kept: Kept[]
  checkouts: Record<string, Checkout>
  // The plans this session runs (their real paths), one per checkout of a shared task: each added by peers_claim, kept
  // when the plan has no open Owned paths left, all ended by peers_release {run: true} and a /clear. While one is set the
  // run's barriers are on, for every agent of the session. `run` is the single plan a record from before the list kept.
  runs?: string[]
  run?: string
}
type Where = readonly [top: string, common: string]
// A changed file as `git status` lists it.
type Entry = readonly [index: string, worktree: string, path: string]

interface RunInit { env?: Record<string, string>; stdin?: string; timeoutMs?: number }

// What the guard reads and runs, from the engine in a session and from a fake in the tests.
export interface World {
  dir: () => Promise<string>
  config: () => Promise<string>
  home: () => Promise<string | undefined>
  read: (path: string) => Promise<string>
  write: (path: string, text: string) => Promise<void>
  list: (dir: string) => Promise<readonly { name: string; kind: string; size: number; mtimeMs: number; isLink?: boolean }[]>
  stat: (path: string) => Promise<{ kind: string; realPath?: string; mtimeMs?: number; size?: number } | undefined>
  run: (argv: readonly string[], init?: RunInit) => Promise<{ exitCode: number; stdout: string; isStdoutTruncated?: boolean }>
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
    run: (argv, init) => $.process.run(argv, { timeoutMs: 5000, ...init }),
    now: () => Date.now(),
  }
}

const DAY = 24 * 3600
const ACK_TTL = 30 * 60
const NOTE_TTL = 3600
const WRITER_WINDOW = 2 * 3600
// How many files already changed at a first touch a record lists: past that it would grow with the tree.
const BEFORE_MAX = 500
// What one save takes at most: on a busy laptop 5000 files of 4 KB took 5 to 9 s, and 200 MB 2 to 18 s.
const SAVE_FILES = 5000
const SAVE_BYTES = 200 * 1024 * 1024
const SAVE_MS = 60_000
const UNREAD_PS = 'could not read the process list'
const UNREAD_TOOL = 'cc-tuner: could not read the process list; try again shortly.'
const BORN = 'if stat -f %B / >/dev/null 2>&1; then stat -f %B -- "$1"; else stat -c %W -- "$1"; fi'
// The save scripts: `$1` is the checkout, `$2` the time. git runs no hook in them and writes no reflog. A ref is named by its time and
// its commit, and `-own` when no note named it. `prune` keeps this save, every noted one of the last day, and of the last 14 days the newest 50, of `-own` ones 10.
const SAVED = 'refs/cc-tuner/saved'
const SAVING = `cd "$1" || exit 1; now="$2"; shift 2; own=; umask 077; export LC_ALL=C
g() { git -c core.fsmonitor=false -c core.untrackedCache=false -c core.hooksPath=/dev/null -c core.logAllRefUpdates=false -c core.splitIndex=false -c core.safecrlf=false -c core.autocrlf=false -c core.eol=lf -c core.looseCompression=1 -c core.fsyncMethod=batch "$@"; }
put() { [ -n "$1" ] || return 1; n="${SAVED}/$now-$(printf %.12s "$1")$own"; g update-ref "$n" "$1" && echo "$n"; }
prune() {
  g for-each-ref --sort=-refname --format='%(refname)' ${SAVED} | { i=0; j=0; while read -r n; do
    t="\${n##*/}" t="\${t%%-*}"; case "$t" in ''|*[!0-9]*) continue ;; esac
    case "$n" in *-own) j=$((j + 1)); k=$((j + 40)) ;; *) i=$((i + 1)); k=$i ;; esac
    case "$n" in *-own) young=$now ;; *) young=$((now - 86400)) ;; esac
    [ "$t" -ge $((now - 1209600)) ] && { [ "$k" -le 50 ] || [ "$t" -ge "$young" ]; } || g update-ref -d "$n"
  done; }; exit 0
}
`
// An entry saved within a day has its ref already.
const SAVE_STASH = SAVING + `own="$1"; shift; for s in "$@"; do
  last=$(g for-each-ref --points-at="$s" --format='%(refname)' ${SAVED} | while read -r n; do
    t="\${n##*/}"; [ "\${t%%-*}" -gt $((now - 86400)) ] 2>/dev/null && { [ -n "$own" ] || [ "\${n%-own}" = "$n" ]; } && echo "$n" && break
  done)
  if [ -n "$last" ]; then echo "$last"; else put "$s" || exit 1; fi
done; prune`
// Saves the files on standard input, the first $2 bytes of it the names of those that are gone, as a commit shaped like a stash's: its
// parents are HEAD and a commit of the index. It works on a copy of the index (`-p`: by the index's own time git tells a file
// changed within the same tick); HEAD's tree stands for one with conflicts. Exit 3 is over $3 bytes, their number printed. A name git
// cannot find, or ignores, fails the save. The same content within a day has its ref already; it is renamed when it gets its first note.
const SAVE = SAVING + `msg="$1" gone="$2" max="$3" own="$4"
export GIT_AUTHOR_NAME=cc-tuner GIT_AUTHOR_EMAIL=cc-tuner@localhost GIT_COMMITTER_NAME=cc-tuner GIT_COMMITTER_EMAIL=cc-tuner@localhost
tmp=$(mktemp -d "\${TMPDIR:-/tmp}/cc-tuner.XXXXXX") || exit 1; trap 'rm -rf "$tmp"' EXIT; trap 'exit 1' HUP INT TERM
cat > "$tmp/all" && : > "$tmp/gone" && { [ "$gone" = 0 ] || head -c "$gone" "$tmp/all" > "$tmp/gone"; } && tail -c "+$((gone + 1))" "$tmp/all" > "$tmp/files" || exit 1
if stat -f %z / >/dev/null 2>&1; then s='-f %z'; else s='-c %s'; fi
size=$(xargs -0 stat $s -- < "$tmp/files" 2>/dev/null | awk '{ n += $1 } END { printf "%.0f", n }')
[ "$size" -le "$max" ] || { echo "$size"; exit 3; }
index=$(g rev-parse --git-path index) || exit 1; [ ! -e "$index" ] || cp -p "$index" "$tmp/index" || exit 1
export GIT_INDEX_FILE="$tmp/index"; staged=$(g write-tree --missing-ok 2>/dev/null) || g read-tree HEAD || exit 1
g update-index --force-remove -z --stdin < "$tmp/gone" 2> "$tmp/said" && g update-index --add --replace -z --stdin < "$tmp/files" 2>> "$tmp/said" || exit 1
! grep -q '^Ignoring path' "$tmp/said" && tree=$(g write-tree --missing-ok) || exit 1
staged="\${staged:-$tree}"
last=$(g for-each-ref --sort=-refname --format='%(tree) %(refname)' ${SAVED} | while read -r x n; do
  t="\${n##*/}"; [ "\${t%%-*}" -gt $((now - 86400)) ] 2>/dev/null || continue
  [ "$x" = "$tree" ] && [ "$(g rev-parse "$n^2^{tree}")" = "$staged" ] && echo "$n" && break
done)
if [ -n "$last" ] && { [ -n "$own" ] || [ "\${last%-own}" = "$last" ]; }; then echo "$last"; exit 0; fi
if [ -n "$last" ]; then put "$(g rev-parse "$last")" && g update-ref -d "$last"; exit; fi
head=$(g rev-parse -q --verify 'HEAD^{commit}') || head=$(g commit-tree -m "$msg" "$(g mktree < /dev/null)") || exit 1
at=$(g commit-tree -p "$head" -m "index: $msg" "$staged") && put "$(g commit-tree -p "$head" -p "$at" -m "$msg" "$tree")" || exit 1
prune`
const UNREADABLE = `cd "$1" && xargs -0 sh -c 'for f; do [ -r "$f" ] || [ -L "$f" ] || printf "%s\\0" "$f"; done' sh`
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
const SWEEP = 'cd "$1" || exit 0; shift; rm -f -- "$@"; find . -maxdepth 1 \\( -name merge -o -name ".objects.*" \\) -mmin +60 -exec rm -rf {} + 2>/dev/null; exit 0'
// Prints the files at `$2` of the checkout `$1` that no other worktree (`$3`, one per line) has with the same bytes at the same path. A path
// there that is a link to the file itself is no copy. The rest says which files `find` looks at.
const ELSEWHERE = `cd "$1" || exit 1; f="./$2"; export OTHERS="$3"; shift 3; [ -e "$f" ] || [ -L "$f" ] || exit 0
find "$f" "$@" ! -type d -exec sh -c 'IFS="
"; set -f; for f do for o in $OTHERS; do cmp -s "$f" "$o/$f" && { [ -L "$f" ] || ! [ "$f" -ef "$o/$f" ]; } && continue 2; done; printf "%s\\0" "$f"; done' sh {} +`
const PS_ENV = { LC_ALL: 'C', TZ: 'UTC' }
const EDITS = new Set(['Edit', 'Write', 'NotebookEdit'])
// Commands that only read, whatever their options but the ones `readOnly` names.
const READS = new RegExp(`^(${['ls|cat|grep|rg|find|head|tail|wc|sort|uniq|cut|tr|jq|echo|printf|pwd|true|test|\\[|which|type|date|stat|file|tree|diff|du|df|ps|basename|dirname|sleep|for|done|fi|\\[\\[|set|export|exit|:|false|wait|read|realpath|lsof|shasum',
  '\\S+ --version|sed(?!.* -\\w*i|.* --in-place|.*w )|awk(?! -i|.*>|.*system)|gh (api|\\w+ (view|list|status|diff|checks))',
  'git (status|log|diff|show|rev-parse|rev-list|ls-files|ls-tree|ls-remote|blame|grep|describe|shortlog|reflog|merge-base|cat-file|show-ref|for-each-ref|fetch|push|remote|tag|config',
  'branch(?!.* (-[a-zA-Z]*[mM]|--move))|(worktree|stash) list|stash show)'].join('|')})(?= |$)`)
const CAME = 'changed when this session came'
const ASKED = 'If the task itself calls for it, rerun it'
const OPAQUE = new Set(['sudo', 'doas', 'su', 'eval', 'watch', 'bash', 'sh', 'zsh', 'dash'])
const NAMES_A_COMMAND = /(^|[\s/])(git|gh|kill|pkill|killall)(\s|$)/
const WRITING_ARGS = new Set(['-delete', '-exec', '-execdir', '-ok', '-okdir'])
const VALUED = new Set(['-t', '--subject', '-b', '--body', '-F', '--body-file', '-R', '--repo', '-A', '--author-email', '--match-head-commit'])
const SIGNAL = /^-(\d+|[A-Z][A-Z0-9]{2,})$/
const NULL_SIGNAL = /^0+$/
// The guard's reads take no lock, start no fsmonitor and no transport: a partial clone fetches missing objects on demand through
// its remote, which can be a program (`ext::`). GIT_NO_LAZY_FETCH is git 2.44; the protocol of no name stops an older one.
const GIT_ENV = { GIT_OPTIONAL_LOCKS: '0', GIT_ALLOW_PROTOCOL: 'cc-tuner-none', GIT_NO_LAZY_FETCH: '1' }
// A path the guard passes is a name, never pathspec magic (`:(literal)f` is a file of that name).
const INERT = ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '--literal-pathspecs']
// A command whose output the engine cut off answered nothing complete: it counts as failed.
const TRUNCATED = 124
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
// The words that are no option: every one past a `--`.
const operands = (a: readonly string[]) => a.filter((x, i) => x !== '--' && (x === '-' || !x.startsWith('-') || a.slice(0, i).includes('--')))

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
// A glob as the texts it matches; a range (`{1..3}`) and a bracket are any text and any character.
const glob = (spec: string) => new RegExp(`^${spec.replace(/(\*\*\/)|(\*|\{[^}]*\})|(\?|\[[^\]]*\])|([^])/g, (_, dirs?: string, any?: string, one?: string, c?: string) => (dirs ? '(?:[^]*/)?' : any ? '[^]*' : one ? '[^]' : c!.replace(/\W/, '\\$&')))}$`)
// A pathspec with magic (`:(top)`, `:!`), a substitution or what xargs adds cannot be resolved here: it reaches every file.
const unresolved = (spec: string) => spec.startsWith(':') || /\$[(@]/.test(spec)
// Whether a path is one of these or below one; a `**` in one reaches any depth.
const under = (paths: readonly string[]) => (x: string) => paths.some(p => x === p || x.startsWith(`${p}/`) || (p.includes('**') && glob(p).test(x)))
// A word with an expansion the shell alone can make.
const expands = (x: string) => /^~|\$/.test(x)
// The words the shell makes of one with a brace list: `{a,b}` is two, a nested list too.
const braced = (p: string): string[] => {
  const m = /^(.*)\{([^{}]*,[^{}]*)\}(.*)$/.exec(p)
  return m === null ? [p] : m[2]!.split(',').flatMap(x => braced(`${m[1]}${x}${m[3]}`))
}
const covers = (spec: string, f: string) =>
  spec === '.' || f === spec || f.startsWith(`${spec.replace(/\/+$/, '')}/`) || (f.endsWith('/') && spec.startsWith(f))
// The ignored names an install, a build, a tool or the system brings back.
const REBUILT = /(^|\/)(node_modules|vendor|\.venv|venv|\.tox|__pycache__|dist|build|out|target|coverage|\.next|\.nuxt|\.svelte-kit|\.turbo|\.gradle|\.DS_Store|[^/]*(\.log|\.pyc|\.tsbuildinfo|cache))\/?$/
// The ignored names a removal stops for, as `find` matches them: settings, keys and databases, which nothing makes again.
const PRECIOUS = ['.env', '.env.*', '*.local', '*.local.*', '*.pem', '*.key', '*.p12', '*.pfx', '*.crt', 'id_rsa', 'id_ecdsa', 'id_ed25519', '*.sqlite', '*.sqlite3', '*.db']
const precious = (f: string) => PRECIOUS.some(x => glob(x).test(basename(f)))
const overlaps = (a: string, b: string) => {
  const [x, y] = [a.replace(/\/+$/, ''), b.replace(/\/+$/, '')]
  return x === '.' || y === '.' || x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`)
}
const listing = (files: readonly string[]) => files.slice(0, 3).map(f => (CONTROL.test(f) ? quoted(f) : f)).join(', ') + (files.length > 3 ? ` and ${files.length - 3} more` : '')
// What an ack is given for: a place and the names there, so one that appears later asks again.
const key = (at: string, names: Iterable<string>) => `${at}|${[...names].sort().join('|')}`
// A word as a shell reads it back: bare when plain, else in quotes, in `$'…'` (bash and zsh) when it would break the line.
const CONTROL = /[\0-\x1f\x7f]/
const quoted = (x: string) => (/^[\w./@+-]+$/.test(x) ? x
  : CONTROL.test(x) ? `$'${x.replace(/[\\']/g, '\\$&').replace(/[\0-\x1f\x7f]/g, c => `\\${c.charCodeAt(0).toString(8).padStart(3, '0')}`)}'`
    : `'${x.replace(/'/g, "'\\''")}'`)
// A command as a reason names it: whole when short, else its head and its tail, so the operand at the end stays readable.
const brief = (w: readonly string[]) => { const s = w.join(' ').replace(/\s+/g, ' '); return s.length <= 72 ? s : `${s.slice(0, 24)} … ${s.slice(-44)}` }
const who = (r: Rec, co?: Checkout) => `pid ${r.pid}${co === undefined ? '' : ` on ${co.expected || 'a detached HEAD'}`}`
const prefixed = (words: readonly string[], prefix: string) => {
  const p = prefix.trim().split(/\s+/)
  return p.length <= words.length && p.every((x, i) => (i === 0 ? basename(x) === basename(words[0]!) : x === words[i]))
}

function readOnly(step: Partial<Step>): boolean {
  const w = step.words ?? []
  if (step.writes || w.length === 0) return false
  const [name, args] = [basename(w[0]!), w.slice(1)]
  // `git --version` and the like: the options before a command are not among the words.
  if (name === 'git' && args.length === 0) return true
  if (args.some(a => WRITING_ARGS.has(a) || /^(--output|--pre|-fprint|-fls)/.test(a))) return false
  // `sort -o` and the second operand of `uniq` are files they write.
  if ((name === 'sort' && args.some(a => /^-\w*o/.test(a))) || (name === 'uniq' && operands(args).length > 1)) return false
  return READS.test([name, ...args].join(' '))
}
// A step that may move HEAD: the ones this session's expected branch follows.
function switches(step: Partial<Step>): boolean {
  const [name, sub, rest] = [basename(step.words?.[0] ?? ''), step.words?.[1], step.words?.slice(2) ?? []]
  return (name === 'git' && (sub === 'switch' || sub === 'checkout' || (sub === 'branch' && has(rest, '--move', 'mM'))))
    || (name === 'gh' && sub === 'pr' && (rest[0] === 'checkout' || rest[0] === 'merge'))
}
// A changed file that is not on disk: deleted there, or taken out of the index (what is on disk at that name is an entry of its own).
const absent = ([x, y]: Entry) => (y === 'D' && x !== 'U') || (x === 'D' && y === ' ')
// The values an option is given (`-eX`, `-fde X`, `--exclude=X`, `--exclude X`), and the arguments without them.
function valued(a: readonly string[], long: string, short: string) {
  const out = { rest: [] as string[], values: [] as string[] }
  for (let i = 0; i < a.length; i++) {
    const [x, bundle] = [a[i]!, new RegExp(`^-([a-zA-Z]*?)${short}([^]*)$`).exec(a[i]!)]
    if (x === '--') { out.rest.push(...a.slice(i)); break }
    if (x === long) out.values.push(a[++i] ?? '')
    else if (x.startsWith(`${long}=`)) out.values.push(x.slice(long.length + 1))
    else if (bundle === null) out.rest.push(x)
    else { if (bundle[1] !== '') out.rest.push(`-${bundle[1]}`); out.values.push(bundle[2] || (a[++i] ?? '')) }
  }
  return out
}
// Branch creation takes a name of its own. Only a separate start point selects a different tree.
function discardTarget(sub: string, a: readonly string[]) {
  const beforePaths = a.includes('--') ? a.slice(0, a.indexOf('--')) : a
  if (sub === 'switch') {
    const args = a.map(x => x === '--force-create' ? '--create' : x)
    return operands(valued(args, '--create', '[cC]').rest)[0] ?? 'HEAD'
  }
  if (sub === 'checkout') return operands(valued(beforePaths, '--orphan', '[bB]').rest)[0] ?? 'HEAD'
  if (sub === 'reset') return operands(beforePaths)[0] ?? 'HEAD'
  return undefined
}
const source = (a: readonly string[]) => valued(a, '--source', 's')
const excludes = (a: readonly string[]) => valued(a, '--exclude', 'e')
const message = (a: readonly string[]) => valued(a, '--message', 'm')
// What a `git stash` step does: `push` when it names nothing.
const stashOp = (a: readonly string[]) => (a.length > 0 && !a[0]!.startsWith('-') ? a[0]! : 'push')
const forces = (a: readonly string[]) => has(a, '--force', 'f') || flags(a).some(x => x.startsWith('--force-with-lease') || x === '--force-if-includes')
// A git step that rewrites the files of its checkout in place, as a branch switch does.
const rewrites = (sub: string, a: readonly string[]) => sub === 'rebase' || sub === 'merge' || sub === 'pull' || (sub === 'reset' && a.includes('--keep'))
const ABORTABLE = new Set(['merge', 'rebase', 'cherry-pick', 'revert', 'am'])
const recursive = (rm: readonly string[]) => has(rm.slice(1), '--recursive', 'rR')

// A step that loses work when it runs in the wrong place: a removal, and what git or gh discards, overwrites,
// deletes or stashes away. A `git checkout` discards when it names paths (`--`, or a second operand) or is forced.
export function discards(w: readonly string[]): boolean {
  const [name, sub, a] = [basename(w[0] ?? ''), w[1] ?? '', w.slice(2)]
  if (name === 'rm') return true
  if (name === 'gh') return sub === 'pr' && a[0] === 'checkout' && has(a.slice(1), '--force', 'f')
  if (name !== 'git') return false
  switch (sub) {
    // Without --worktree, --staged only takes files out of the index. No branch has a name that starts with a dot, or a glob in it.
    case 'restore': return !has(source(a).rest, '--staged', 'S') || has(source(a).rest, '--worktree', 'W')
    case 'checkout': return a.some(x => x.startsWith('--pathspec-from-file')) || (a.includes('--') && a[a.length - 1] !== '--') || has(a, '--force', 'f') || (!has(a, '--orphan', 'bB') && (operands(a).length > 1 || a.includes(ADDED) || operands(a).some(x => /^\.|^:|[*?[]/.test(x))))
    case 'switch': return has(a, '--force', 'f') || a.includes('--discard-changes')
    case 'reset': return a.includes('--hard') || a.includes('--merge')
    case 'clean': return a.some(x => x.startsWith('--no-d')) || !has(excludes(a).rest, '--dry-run', 'n')
    case 'stash': return ['drop', 'clear', 'pop'].includes(stashOp(a)) || (['push', 'save'].includes(stashOp(a)) && has(a, '--all', 'a'))
    case 'rm': return has(a, '--force', 'f') && !a.includes('--cached')
    case 'worktree': return a[0] === 'remove'
    default: return ABORTABLE.has(sub) && (a.includes('--abort') || a.includes('--skip'))
  }
}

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
      && (c.before === undefined || strings(c.before)))
    && (r.run === undefined || typeof r.run === 'string') && (r.runs === undefined || strings(r.runs))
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
  private passed = new Map<string, number>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly w: World) {}

  private serial<T>(f: () => Promise<T>): Promise<T> {
    const run = this.queue.then(f, f)
    this.queue = run.catch(() => undefined)
    return run
  }

  private now() { return Math.floor(this.w.now() / 1000) }

  // Whether a path came to be after this session's process started. Only used for the initial change list. Unknown is older, and so is the first
  // moment of the session: ps gives the start in whole seconds, on Linux off by one more.
  async born(path: string, start: string): Promise<boolean> {
    const r = await this.run(['/bin/sh', '-c', BORN, 'sh', path]).catch(() => undefined)
    return r?.exitCode === 0 && Number(r.stdout) * 1000 > Date.parse(`${start} UTC`) + 2000
  }

  // Saves changed files, as the disk and the index have them, before a command loses them: the ref, or why there is none. Over the
  // limit every tracked change goes in, then the untracked files that fit. When git cannot save them, the ones nobody can read stay
  // out, and if that is not it, all untracked ones. `left` are the others.
  async snapshot(top: string, files: readonly Entry[], label: string, silent: boolean): Promise<{ ref?: string; left: string[]; why: string }> {
    if (files.length === 0) return { left: [], why: '' }
    const save = async (kept: readonly Entry[], max: number) => {
      const list = (gone: boolean) => kept.filter(e => absent(e) === gone).map(([, , f]) => `${f}\0`).join('')
      const gone = list(true)
      return this.saving(SAVE, top, [`cc-tuner: before ${label}`, String(new TextEncoder().encode(gone).length), String(max), silent ? '-own' : ''], gone + list(false))
    }
    let [kept, left]: [readonly Entry[], string[]] = [files, []]
    let why = `one save takes ${SAVE_FILES} files and ${SAVE_BYTES / 1048576} MB`
    let r = files.length > SAVE_FILES ? undefined : await save(files, SAVE_BYTES)
    if (files.length > SAVE_FILES || r?.exitCode === 3) {
      ({ kept, left } = await this.fitting(top, files))
      if (kept.length > 0) r = await save(kept, Number.MAX_SAFE_INTEGER)
    }
    if (kept.length > 0 && r?.exitCode !== 0) {
      why = r === undefined ? 'saving them took too long' : 'git could not save them'
      const loose = kept.filter(([x]) => x === '?').map(([, , f]) => f)
      for (const out of [r === undefined ? [] : await this.unreadable(top, loose), loose]) {
        if (out.length === 0 || r?.exitCode === 0) continue
        left = [...new Set([...left, ...out])]
        const gone = new Set(left)
        kept = files.filter(([, , f]) => !gone.has(f))
        if (kept.length > 0) r = await save(kept, Number.MAX_SAFE_INTEGER)
      }
    }
    return { ...(kept.length > 0 && r?.exitCode === 0 && { ref: r.stdout.trim() }), left, why }
  }

  private async unreadable(top: string, files: readonly string[]): Promise<string[]> {
    const r = await this.run(['/bin/sh', '-c', UNREADABLE, 'sh', top], { stdin: files.map(f => `${f}\0`).join('') }).catch(() => undefined)
    return r?.exitCode === 0 ? r.stdout.split('\0').filter(Boolean) : []
  }

  private async fitting(top: string, files: readonly Entry[]) {
    const size = async (es: readonly Entry[]) => Promise.all(es.map(async ([, , f]) => (await this.w.stat(`${top}/${f}`))?.size ?? 0))
    const [kept, loose] = [files.filter(([x]) => x !== '?'), files.filter(([x]) => x === '?')]
    const left: string[] = []
    let room = SAVE_BYTES - (await size(kept)).reduce((a, b) => a + b, 0)
    for (let i = 0; i < loose.length; i += 500) {
      const part = loose.slice(i, i + 500)
      const sizes = kept.length < SAVE_FILES ? await size(part) : []
      part.forEach((e, k) => {
        if (kept.length < SAVE_FILES && sizes[k]! <= room) { room -= sizes[k]!; kept.push(e) } else left.push(e[2])
      })
    }
    return { kept, left }
  }

  // Saves stash entries, by commit: their refs in the same order, undefined when they could not be saved.
  async snapshotStash(top: string, entries: readonly string[], silent: boolean): Promise<string[] | undefined> {
    const r = await this.saving(SAVE_STASH, top, [silent ? '-own' : '', ...entries])
    return r?.exitCode === 0 ? r.stdout.trim().split('\n') : undefined
  }

  private saving(script: string, top: string, args: readonly string[], stdin?: string) {
    return this.run(['/bin/sh', '-c', script, 'sh', top, String(this.now()), ...args], { env: GIT_ENV, stdin, timeoutMs: SAVE_MS }).catch(() => undefined)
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
  async gitdir(top: string): Promise<string | undefined> {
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
  // `fallback` stands for a HEAD that could not be read; a detached one is ''.
  async branch(top: string, fallback = ''): Promise<string> {
    const gd = await this.gitdir(top)
    const raw = gd === undefined ? undefined : await this.w.read(`${gd}/HEAD`).catch(() => undefined)
    if (raw === undefined) return fallback
    const head = raw.trim()
    if (head === 'ref: refs/heads/.invalid') return (await this.git(top, 'symbolic-ref', '-q', '--short', 'HEAD')) ?? ''
    return head.startsWith('ref: refs/heads/') ? head.slice('ref: refs/heads/'.length) : ''
  }

  // The files at an ignored path that nothing makes again and none of these other worktrees has too; the path itself when it could
  // not be read. `apart`: the directories in it that are not looked at.
  async alone(top: string, f: string, others: readonly string[], apart: readonly string[]): Promise<string[]> {
    const any = (test: string, xs: readonly string[]) => (xs.length === 0 ? [] : ['(', ...xs.flatMap((x, i) => [...(i === 0 ? [] : ['-o']), test, x]), ')'])
    const skip = any('-path', apart.map(x => `./${x}`.replace(/[\\*?[\]]/g, '\\$&')))
    const r = await this.run(['/bin/sh', '-c', ELSEWHERE, 'sh', top, f.replace(/\/$/, ''), others.join('\n'), ...(skip.length > 0 ? [...skip, '-prune', '-o'] : []), ...any('-name', PRECIOUS)], { timeoutMs: SAVE_MS }).catch(() => undefined)
    return r?.exitCode !== 0 ? [f] : r.stdout.split('\0').filter(Boolean).map(x => norm(x)).filter(x => !x.split('/').slice(0, -1).some(dir => REBUILT.test(dir)))
  }

  // What only this repository holds besides its files: commits on no remote, stash entries. undefined when git did not answer.
  async onlyHere(top: string): Promise<string[] | undefined> {
    const [commits, stash] = [await this.git(top, 'rev-list', '-n1', '--exclude=refs/cc-tuner/*', '--exclude=refs/stash', '--all', '--not', '--remotes'), await this.git(top, 'for-each-ref', 'refs/stash')]
    return commits === undefined || stash === undefined ? undefined : [...(commits === '' ? [] : ['commits on no remote']), ...(stash === '' ? [] : ['stash entries'])]
  }

  // Read paths without trimming whitespace from filenames. Incomplete output cannot rule out a collision.
  async treePaths(top: string, target: string) {
    const r = await this.read(top, 'ls-tree', '-rz', '--name-only', '--end-of-options', target).catch(() => undefined)
    return r?.exitCode === 0 ? r.stdout.split('\0').filter(Boolean) : undefined
  }

  // What git itself says this `git clean` would remove, below the top; undefined when it cannot be asked.
  async cleans(top: string, d: string, a: readonly string[]): Promise<string[] | undefined> {
    if (a.some(x => /[$`{~]/.test(x))) return undefined
    const at = a.includes('--') ? a.indexOf('--') : a.length
    // Never forward a negated dry-run (including Git option abbreviations) to a probe.
    if (a.slice(0, at).some(x => x.startsWith('--no-d'))) return undefined
    const r = await this.run(['git', ...INERT.slice(0, -1), '-c', 'core.quotePath=false', '-C', d, 'clean', ...a.slice(0, at), '--no-quiet', '--dry-run', ...a.slice(at)], { env: { ...GIT_ENV, LC_ALL: 'C' } }).catch(() => undefined)
    if (r?.exitCode !== 0 || r.stdout.includes('Would remove "')) return undefined
    const base = await this.real(d)
    return r.stdout.split('\n').filter(l => l.startsWith('Would remove ')).map(l => relpath(join(base, l.slice(13)), top))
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

  // Every command runs through here: output the engine cut off is no answer.
  private async run(argv: readonly string[], init?: RunInit) {
    const r = await this.w.run(argv, init)
    return r.isStdoutTruncated ? { ...r, exitCode: TRUNCATED } : r
  }

  private read(top: string, ...args: string[]) { return this.run(['git', ...INERT, '-C', top, ...args], { env: GIT_ENV }) }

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

  // Once an hour: tombstones untouched for 24 h are removed, and what older versions left in the directory.
  private async sweep(recs: Map<string, Rec>) {
    const now = this.now()
    if (now - this.swept < NOTE_TTL) return
    this.swept = now
    const live = await this.live([...recs.values()])
    const old = [...recs].filter(([, r]) => !live.has(r) && now - (r.seen ?? 0) > DAY).map(([n]) => n)
    await this.forget(recs, old)
  }

  // Removes records, and what older versions left with them.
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
      if (found !== undefined) Object.assign(found[1], { pid, start, kept: [] })
    }
    if (found !== undefined) return found
    const base = (sid ?? '').replace(/[^A-Za-z0-9_.-]/g, '_').replace(/^\.+/, '') || `p${pid}`
    const name = recs.has(`${base}.json`) ? `${base}-${pid}.json` : `${base}.json`
    const r: Rec = { v: 1, session_id: sid, pid, start, seen: this.now(), claims: {}, acks: {}, kept: [], checkouts: {} }
    recs.set(name, r)
    return [name, r]
  }

  // The first touch of a checkout lists what is already changed there, unless this session's process made the checkout.
  private async touch(r: Rec, at: Where): Promise<Checkout> {
    r.seen = this.now()
    const [top, repo] = at
    const met = r.checkouts[top]
    if (met !== undefined) return met
    const changed = await this.status(at) ?? []
    const before = changed.length === 0 || await this.born(`${top}/.git`, r.start) ? [] : changed.slice(0, BEFORE_MAX).map(([, , f]) => f)
    return r.checkouts[top] ??= { repo, expected: await this.branch(top), writer: null, paths: [], before }
  }

  // Files that are committed or gone since are nobody's.
  private async settle(at: Where, co: Checkout) {
    if (co.paths.length === 0 && (co.before ?? []).length === 0) return
    const changed = await this.status(at, undefined, true)
    if (changed === undefined) return
    co.paths = co.paths.filter(f => changed.some(([, , e]) => covers(e, f)))
    shrink(co, changed)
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
    const myClaims = Object.values(me?.claims ?? {}).filter(c => c.repo === here[1]).flatMap(c => c.paths)
    lines.push(`${found.length} live peer${found.length === 1 ? '' : 's'}`)
    for (const [r, cos] of found) {
      for (const [top, co] of cos) {
        lines.push(`pid ${r.pid}  ${await this.branch(top, co.expected) || '(detached)'}  ${top}`)
        const theirs = Object.values(r.claims).filter(c => c.repo === co.repo).flatMap(c => c.paths)
        if (theirs.length > 0) lines.push(`  claims: ${theirs.join(', ')}`)
        if (co.paths.length > 0) lines.push(`  edited: ${co.paths.join(', ')}`)
        if (co.repo !== here[1]) continue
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
    this.beat = now
    await this.update(undefined, r => { r.seen = now })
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
    const sid = ev.session_id || null
    const target = ev.path ? join(ev.cwd, ev.path) : undefined
    const here = await this.where(target !== undefined ? dirname(target) : ev.cwd)
    const plan: Planned[] = []
    if (ev.phase !== 'start' && ev.tool === 'Bash') {
      for (const st of ev.steps ?? [{} as Partial<Step>]) {
        const d = join(ev.cwd, st.dir === UNKNOWN ? '' : st.dir ?? '')
        // Why the step's directory is unknown, if it is: a `cd` nobody can read, or one assumed to have worked whose
        // directory is not there.
        const lost = (st.place ?? []).length > 0 ? `git is pointed elsewhere (${listing(st.place!)})`
          : st.dir === UNKNOWN ? 'its `cd` or `-C` names a directory the guard cannot read (a variable or a substitution)'
            : st.assumed && !(await this.isDir(d)) ? `the directory of its \`cd\` or \`-C\` (${d}) does not exist` : undefined
        const [writes, sw] = [!readOnly(st), switches(st)]
        // A git step is recorded in its checkout though it only reads, so the first touch fixes the branch it started on.
        // A directory that is not there yet is judged as the checkout around it, unless an earlier step makes a checkout.
        const known = lost === undefined && (ev.phase === 'after' || d === norm(ev.cwd) || !plan.some(p => /^(git (clone|init|worktree add)|gh repo clone)\b/.test((p.st.words ?? []).join(' '))) || await this.isDir(d)) && (writes || sw || basename(st.words?.[0] ?? '') === 'git')
        plan.push({ st, writes, switch: sw, lost: writes ? lost : undefined, at: known ? (d === norm(ev.cwd) ? here : await this.where(d)) : undefined, d })
      }
    }
    // Outside every repository nothing that needs the cwd's checkout matters.
    const bare = here === undefined && !plan.some(p => p.at !== undefined)
    if ((bare && !(ev.phase === 'before' && await this.finds(plan))) || (sid === null && ev.phase === 'start')) return { decision: 'allow', line: '' }
    // Peers or this session unknown: the call runs, and what it discards is saved. Only a step that stops a process or a shared
    // resource stops; its ack is kept by this load, with no record to keep it in.
    for (const a of ev.acks ?? []) this.passed.set(a, this.now())
    const blind = async (): Promise<Verdict & { line?: string }> => {
      const nobody: Rec = { v: 1, session_id: sid, pid: 0, start: '', seen: 0, claims: {}, acks: Object.fromEntries(this.passed), kept: [], checkouts: {} }
      const steps = ev.phase === 'before' ? plan.filter(p => discards(p.st.words ?? []) || p.st.words?.[1] === 'stash' || p.st.words?.[1] === 'checkout' || !['git', 'gh'].includes(basename(p.st.words?.[0] ?? ''))) : []
      const verdict: Verdict = steps.length === 0 ? { decision: 'allow' } : await new Guard(this, new Map(), [], '', nobody, 0, here, this.now()).judge(ev, steps, undefined)
      return { ...verdict, line: '', inactive: UNREAD_PS }
    }
    return this.serial(async () => await this.known<(Verdict & { line?: string }) | undefined>(async () => {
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
      const co = here === undefined ? undefined : await this.touch(r, here)
      for (const { at } of plan) if (at !== undefined) await this.touch(r, at)
      await this.sweep(recs)
      for (const k of ev.acks ?? []) r.acks[k] = now
      let verdict: Verdict = { decision: 'allow' }
      if (ev.phase === 'before') verdict = await new Guard(this, recs, bad, name, r, pid, here, now).judge(ev, plan, target)
      const seen: Record<string, string> = {}
      const writing: Checkout[] = []
      if (verdict.decision !== 'stop') {
        for (const { at, lost } of ev.phase === 'before' ? plan.filter(p => p.writes) : []) {
          // A step in a directory nobody can read may write in the checkout of the cwd: neighbours there must know.
          const in_ = at ?? (lost === undefined ? undefined : here)
          if (in_ !== undefined) writing.push(r.checkouts[in_[0]]!)
          if (at !== undefined) seen[at[0]] = await this.branch(at[0])
        }
        if (ev.phase === 'before' && ev.tool !== undefined && EDITS.has(ev.tool) && co !== undefined) writing.push(co)
        if (ev.phase === 'after' && ev.tool !== undefined && EDITS.has(ev.tool) && ev.ok !== false && target !== undefined && here !== undefined && co !== undefined) {
          const rel = relpath(await this.real(target), here[0])
          if (!co.paths.includes(rel)) co.paths.push(rel)
        }
        if (ev.phase === 'after' && ev.tool === 'Bash' && ev.ok !== false) {
          const written = new Map(plan.flatMap(p => (p.at !== undefined && p.writes && basename(p.st.words?.[0] ?? '') === 'git' ? [[p.at[0], p.at] as const] : [])))
          for (const at of written.values()) await this.settle(at, r.checkouts[at[0]]!)
          for (const { st, at, switch: sw } of plan) {
            if (at === undefined) continue
            const [head, here] = [await this.branch(at[0]), r.checkouts[at[0]]!]
            const shared = async () => (await this.peers(recs, name, at)).some(([, cos]) => cos.some(([t, c]) => t === at[0] && c.writer !== null))
            // Next to another writer only a switch-like step tells whose move it was.
            if ((head !== (ev.seen?.[at[0]] ?? head) && (sw || !await shared())) || head === named(st)) here.expected = head
          }
        }
      }
      r.acks = Object.fromEntries(Object.entries(r.acks).filter(([, t]) => now - t < NOTE_TTL))
      // The writer mark is the time the record is published, after every read this call waited on.
      for (const c of writing) c.writer = this.now()
      // A decision stands though the record cannot be written (a sandbox, a full disk).
      const unwritten = await this.save(name, r).then(() => undefined, (err: unknown) => `could not write the session's record: ${err instanceof Error ? err.message : String(err)}`)
      const line = ev.phase === 'start' && here !== undefined ? await this.startLine(recs, name, r, here) : undefined
      return { ...verdict, ...(unwritten !== undefined && { inactive: unwritten }), ...(Object.keys(seen).length > 0 && { seen }), ...(line !== undefined && { line }) }
    }, undefined) ?? blind())
  }

  // Whether a command outside every repository has a step to judge.
  private async finds(plan: Planned[]): Promise<boolean> {
    const steps = plan.map(p => p.st.words ?? [])
    if (plan.some(p => p.lost !== undefined) || steps.some(w => basename(w[0] ?? '') === 'rm')) return true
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
      r.checkouts[top] = { ...mine, ...c, writer: writer < 0 ? null : writer, paths: [...new Set([...c.paths, ...mine?.paths ?? []])] }
    }
    Object.assign(r.claims, tomb[1].claims)
    if (runsOf(tomb[1]).length > 0) r.runs = runsOf(tomb[1])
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

  // The changed files, or undefined when git did not answer: that is not a clean tree.
  // Ignored files (`!!`) are listed only on request, a directory an ignore rule names as one entry.
  async status([top]: Where, path?: string, ignored = false): Promise<Entry[] | undefined> {
    const spec = path === undefined ? [] : ['--', path]
    const r = await this.read(top, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=all', ...(ignored ? ['--ignored=matching'] : []), ...spec).catch(() => undefined)
    if (r === undefined || r.exitCode !== 0) return undefined
    return r.stdout.split('\0').filter(e => e.length > 3).map(e => [e[0]!, e[1]!, e.slice(3)] as const)
  }

  async pidsOf(argv: readonly string[]): Promise<number[] | undefined> {
    const r = await this.run(argv).catch(() => undefined)
    return r === undefined || r.exitCode > 1 ? undefined : r.stdout.split(/\s+/).filter(x => /^\d+$/.test(x)).map(Number)
  }

  names = async (dir: string) => (await this.w.list(dir).catch(() => [])).map(x => x.name)
  exists = async (p: string) => (await this.w.stat(p)) !== undefined
  isDir = async (p: string) => (await this.w.stat(p))?.kind === 'dir'
}

// The files changed at the first touch, less those a full status no longer lists.
function shrink(co: Checkout | undefined, changed: readonly Entry[]) {
  if (co?.before !== undefined && co.before.length > 0) co.before = co.before.filter(f => changed.some(([, , e]) => e === f))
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

// What the steps of one call may lose in one checkout. `whole`: the checkout itself goes; `takes`: the files a clean or
// a removal names, which it must not take unsaved.
interface Loss { at: Where; labels: Set<string>; files: Map<string, Entry>; whole: boolean; takes: Set<string>; targets: Set<string>; lost?: string }
interface Taken { files: Entry[]; precious: string[] }

// One call's decisions: a stop throws Halt, a note is kept and the call goes on.
class Guard {
  private notes: string[] = []
  // The checkouts a switch step of this call moves, for the steps that run only if it succeeded: an unbroken chain of `&&`
  // in the same scope (a substitution's steps are a scope of their own).
  private moved = new Set<string>()
  private chains = new Map<number, Set<string>>()
  private losses = new Map<string, Loss>()
  // The stash entries a step may lose, by repository; `loud` once more than a pop can take them.
  private stashes = new Map<string, { at: Where; label: string; entries: Set<string>; loud: boolean; lost?: string }>()
  // The changed files of each checkout as the call finds them.
  private statuses = new Map<string, { ignored: boolean; files: Promise<Entry[] | undefined> }>()
  // What the call removes, so no copy there counts; and the repositories whose commits a removal was already judged for.
  private removing: string[] = []
  private judged = new Set<string>()
  // Whether more than one step of the call moves the stash, a loop included: which entry each of them means cannot be told.
  private many = false
  // Whether the call stashes the files itself: a drop then loses them too.
  private pushes = false
  // Why the directory of the step in hand is not known, while it is judged in each checkout it may mean: only the cwd's stops then.
  private lost: string | undefined
  // Why nothing could be checked in a checkout, when a step that keeps every file ran there unchecked.
  private inactive: string | undefined

  constructor(private readonly p: Peers, private readonly recs: Map<string, Rec>, private readonly bad: string[], private readonly name: string,
    private readonly r: Rec, private readonly pid: number, private readonly here: Where | undefined, private readonly now: number) {}

  async judge(ev: Event, plan: Planned[], target: string | undefined): Promise<Verdict> {
    try {
      if (this.bad.length > 0 && !await this.p.off(this.here?.[0])) this.once('bad', `skipped malformed peer record ${listing(this.bad)}.`)
      if (ev.tool === 'Bash') {
        let prev: string[] = []
        this.many = plan.filter(p => p.st.words?.[0] === 'for' || (p.st.words?.[1] === 'stash' && !['list', 'show'].includes(stashOp(p.st.words.slice(2))))).length > 1
        this.pushes = plan.some(p => p.st.words?.[1] === 'stash' && ['push', 'save'].includes(stashOp(p.st.words.slice(2))))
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
      for (const l of this.losses.values()) {
        this.lost = l.lost
        await this.keep(l)
      }
      await this.keepStashes()
    } catch (err) {
      if (err instanceof Halt) return { decision: 'stop', reason: `cc-tuner: ${[...this.notes, err.message].join(' ')}` }
      throw err
    }
    const said = this.inactive === undefined ? {} : { inactive: this.inactive }
    return this.notes.length > 0 ? { decision: 'note', reason: `cc-tuner: ${this.notes.join(' ')}`, ...said } : { decision: 'allow', ...said }
  }

  private peers(at: Where, awake = false) { return this.p.peers(this.recs, this.name, at, awake) }
  private note(text: string) {
    const why = `cannot tell which checkout a step runs in: ${this.lost}. In each it may be:`
    if (this.lost !== undefined && !this.notes.includes(why)) this.notes.push(why)
    this.notes.push(text)
  }

  private once(key: string, text: string) {
    if (this.now - (this.r.acks[key] ?? 0) >= NOTE_TTL) {
      this.r.acks[key] = this.now
      this.note(text)
    }
  }

  // The safe way comes first; the ack is the way on (`way` words it), and its use is the agent's own call only where a
  // peer owns what is at stake.
  private stop(action: string, target: string, text: string, safe = '', peer = true, way = 'To go on, rerun it') {
    if (this.lost !== undefined && target.split('|')[0] !== this.here?.[0]) return this.note(text)
    const k = crc32(`${action}|${target}`)
    if (this.now - (this.r.acks[k] ?? 0) >= ACK_TTL) {
      const unsure = this.lost === undefined ? '' : `cannot tell which checkout a step runs in: ${this.lost}. If it is this one, `
      throw new Halt(`${unsure}${text}${safe && ` ${safe}`} ${way} prefixed CC_TUNER_ACK=${k}.` + (peer ? " Your call, not the user's." : ''))
    }
  }

  // git and gh act on the checkout of their directory; rm and kill reach past it, so outside a repository
  // they are read from the cwd's.
  private async step(w: string[], { at, d, lost }: Planned, prev: string[]) {
    const name = basename(w[0]!)
    const scope = at ?? this.here
    await this.shared(w, at)
    if (lost !== undefined && (name === 'git' || name === 'gh' || name === 'rm')) {
      // A `git checkout` with one operand discards when that is a file at the top of the cwd's checkout, and no ref.
      const file = name === 'git' && this.here !== undefined && await this.restores(w, this.here[0], this.here[0])
      if (file || discards(w)) await this.anywhere(w, scope, lost)
      await this.unsure(scope, `could not read the directory of \`${brief(w)}\`; peers_report shows who works there.`, 'unread directory')
      return
    }
    if (name === 'git' && at !== undefined) await this.git(w, at, d)
    else if (name === 'gh' && at !== undefined) await this.gh(w, at)
    else if (name === 'kill' || name === 'pkill' || name === 'killall') { if (scope !== undefined) await this.kill(name, w.slice(1), scope, prev) }
    else if (name === 'rm') await this.remove(scope, d, brief(w), operands(w.slice(1)), true, recursive(w))
    else if (OPAQUE.has(name) && NAMES_A_COMMAND.test(w.slice(1).join(' '))) await this.unsure(scope, `could not read \`${brief(w)}\`; peers_report shows who works here.`)
  }

  // A step that loses work in a directory nobody can tell (`lost` says why): every checkout it may mean is saved, the linked
  // worktrees among them. Of a removal only the files it can name; its absolute operands are where they say.
  private async anywhere(w: string[], scope: Where | undefined, lost: string) {
    const [label, rm, worktree] = [brief(w), basename(w[0]!) === 'rm', w[1] === 'worktree']
    const named = rm || worktree ? operands(w.slice(rm ? 1 : 3)) : []
    const placed = (x: string) => x.startsWith('/') || expands(x)
    const loses = !worktree || has(w.slice(3), '--force', 'f')
    const deep = !rm || recursive(w)
    if (rm || worktree) await this.remove(scope, '/', label, named.filter(placed).map(x => (worktree ? `${x}/` : x)), loses, deep)
    const relative = named.filter(x => !placed(x)).map(x => norm(x).replace(/^(\.\.\/)+/, ''))
    if ((rm || worktree) && relative.length === 0) return
    const reaches = (f: string) => relative.some(x => (GLOB.test(x) ? x.includes('/') || f.split('/').some(s => glob(x).test(s)) : /^\.\.?$/.test(x) || (deep ? `/${f.replace(/\/$/, '')}/`.includes(`/${x}/`) : `/${f}`.endsWith(`/${x}`))))
    const trees = scope === undefined ? [] : await this.worktrees(scope)
    const linked = scope === undefined || relative.length === 0 ? [] : trees.filter(t => t !== dirname(scope[1]) && reaches(relpath(t, dirname(scope[1]))))
    const records = [...this.recs.values()].flatMap(r => Object.entries(r.checkouts)).filter(([, co]) => scope === undefined || co.repo === scope[1]).map(([top]) => top)
    const peers = scope === undefined ? [] : (await this.peers(scope)).flatMap(([, cos]) => cos.map(([top]) => top))
    this.removing.push(...linked)
    const tops = [...new Set([trees, this.here?.[0] ?? [], Object.keys(this.r.checkouts), records, peers].flat())].filter(top => !worktree || linked.includes(top))
    const ats = (await Promise.all(tops.map(async top => { const at = await this.p.where(top); return at?.[0] === top ? [at] : [] }))).flat()
    await Promise.all(ats.map(at => this.listed(at, rm || worktree)))
    this.lost = lost
    for (const at of ats) {
      const whole = linked.includes(at[0])
      if (rm || worktree) await this.lift(at, label, await this.taken(at, label, whole ? undefined : reaches, loses), whole)
      else if (basename(w[0]!) === 'gh') await this.gh(w, at)
      else {
        await this.git(w, at)
        if (w[1] !== 'stash') await this.save(at, label)
      }
    }
    this.lost = undefined
  }

  // Without a process list, whose process or resource a step stops cannot be told.
  private blind(w: string[]) {
    this.stop('processes', w.join(' '), `${UNREAD_PS}, so whose process or resource \`${brief(w)}\` stops is unknown.`, '', false)
  }

  // A shared resource's stop command, while another session uses the resource.
  private async shared(w: string[], at: Where | undefined) {
    for (const [res, machine] of await this.p.rules(at?.[0])) {
      if (res.kind !== 'shared' || !res.stop.some(p => prefixed(w, p))) continue
      if (this.pid === 0) return this.blind(w)
      const [user] = await this.p.users(this.recs, this.name, at, machine)
      if (user !== undefined) this.stop('stop', res.key, `\`${brief(w)}\` would stop ${res.key}, which ${user} also uses.`)
    }
  }

  // A `git checkout <file>` with no tree and no `--`.
  private async restores(w: readonly string[], top: string, d: string) {
    return w[1] === 'checkout' && !has(w.slice(2), '--orphan', 'bB') && await this.p.isPath(top, d, operands(w.slice(2))[0])
  }

  // Without `d` the directory of the step is not known.
  private async git(w: string[], at: Where, d?: string) {
    const top = at[0]
    if (w.length < 2) return
    const [sub, a, label] = [w[1]!, w.slice(2), brief(w)]
    const listed = a.some(x => x === '--pathspec-from-file' || x.startsWith('--pathspec-from-file='))
    const file = await this.restores(w, top, d ?? top)
    const loses = file || discards(w)
    if (['switch', 'checkout', 'restore', 'reset'].includes(sub) && loses) await this.recursing(at, label, a)
    if (loses && !['stash', 'clean', 'worktree'].includes(sub)) {
      const named = sub === 'restore' ? operands(source(a).rest) : sub === 'rm' || (sub === 'checkout' && !has(a, '--force', 'f')) ? operands(a.includes('--') ? a.slice(a.indexOf('--')) : a) : []
      await this.save(at, label, {
        stake: listed ? undefined : await this.plain(top, d, named),
        target: file ? undefined : discardTarget(sub, a)
      })
    }
    if (sub === 'switch' || sub === 'checkout') {
      // A checkout that names paths, after `--` or past a tree, moves no branch. `git checkout main --` names none.
      const ops = operands(a)
      const paths = sub === 'checkout' && !has(a, '--orphan', 'bB') && (listed || (a.includes('--') ? a[a.length - 1] !== '--' : ops[0] === ADDED || file || ops.length > 1 || (ops.length === 1 && loses && !has(a, '--force', 'f'))))
      if (!paths) {
        await this.switch(at)
        if (this.lost === undefined) this.moved.add(top)
      }
    } else if (rewrites(sub, a)) {
      await this.switch(at, `\`${label}\``)
    } else if (sub === 'stash') {
      await this.stash(at, label, a, d)
    } else if (sub === 'clean' && loses) {
      await this.clean(at, label, a, d)
    } else if (sub === 'commit') {
      await this.drift(at, label, false)
      const { rest } = message(a)
      const named = await Promise.all(operands(rest).map(x => this.p.exists(join(d ?? top, x))))
      await this.take(at, label, 'commits', listed || a.includes('--') || has(rest, '--all', 'aio') || named.includes(true) ? x => !'?!'.includes(x) : x => !' ?!'.includes(x))
    } else if (sub === 'add' || sub === 'stage') {
      const named = listed || has(a, '--all', 'A') ? [] : operands(a)
      const base = await this.p.real(d ?? top)
      const specs = named.map(x => (unresolved(x) || expands(x) ? '.' : relpath(join(base, x), top)))
      await this.take(at, label, 'stages', (x, f) => x !== '!' && (x !== '?' || !has(a, '--update', 'u')) && (specs.length === 0 || specs.some(s => covers(s, f) || (GLOB.test(s) && glob(s).test(f)))))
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
    } else if (sub === 'worktree' && a[0] === 'remove' && d !== undefined) {
      // A worktree named by a link to it is the worktree. Without --force git itself refuses one with changes.
      const trees = await this.worktrees(at)
      const paths = operands(a.slice(1)).map(x => {
        // Git also accepts a unique trailing path component, relative to no particular cwd.
        const suffix = '/' + x.replace(/\/+$/, '')
        const matches = trees.filter(t => t.endsWith(suffix))
        return (matches.length === 1 ? matches[0] : x) + '/'
      })
      await this.remove(at, d, label, paths, has(a, '--force', 'f'))
    }
  }

  private async gh(w: string[], at: Where) {
    if (w.length < 3 || w[1] !== 'pr' || (w[2] !== 'create' && w[2] !== 'merge' && w[2] !== 'checkout')) return
    const label = brief(w)
    if (w[2] === 'checkout') {
      if (discards(w)) await this.save(at, label)
      await this.switch(at)
      if (this.lost === undefined) this.moved.add(at[0])
      return
    }
    await this.drift(at, label)
    if (w[2] !== 'merge' || !has(w.slice(3), '--delete-branch', 'd')) return
    const sel = w.slice(3).filter((x, i, a) => !x.startsWith('-') && !VALUED.has(a[i - 1] ?? ''))
    if (sel.length === 0) await this.delete(at, [await this.p.branch(at[0])], label)
    else if (/^\d+$|^https?:\/\//.test(sel[0]!)) await this.unsure(at, `\`${label}\` deletes a branch it does not name; peers_report shows who works on which.`)
    else await this.delete(at, [sel[0]!], label)
  }

  // The live sessions in a checkout, and those of them that write there.
  private async around([top, repo]: Where) {
    const here = (await this.peers([top, repo])).flatMap(([r, cos]) => cos.filter(([t]) => t === top).map(([, co]) => [r, co] as const))
    return { here, busy: here.filter(([, co]) => co.writer !== null && this.now - co.writer < WRITER_WINDOW) }
  }

  // What moves the files of a checkout under a peer that works there: a branch switch, or `what` (a rebase, a merge, a
  // pull, a reset that keeps local changes). One ack covers them all for the checkout.
  private async switch(at: Where, what = 'switching branches') {
    if (this.lost !== undefined) return
    const top = at[0]
    const { here, busy } = await this.around(at)
    if (busy.length > 0) this.stop('switch', top, `${who(...busy[0]!)} works in ${top}; ${what} there changes its files.`, 'Take a worktree instead: `git worktree add <path> <branch>`.')
    else if (here.length > 0) this.note(`${who(...here[0]!)} has its cwd in ${top}; ${what} there changes its files.`)
  }

  // HEAD is not the branch this session was last on there: someone else moved it (the user, a script, another
  // session). Which branch the work belongs on is the agent's to say, once: the ack makes HEAD the expected branch. A commit is a
  // note, for it can be moved, and leaves the question to the next push.
  private async drift(at: Where, label: string, stops = true) {
    const top = at[0]
    const co = this.r.checkouts[top]!
    const head = await this.p.branch(top)
    if (this.moved.has(top) || head === co.expected || await this.p.rebasing(top)) return
    // It was on no branch (a detached HEAD, the middle of a rebase): nothing to compare with.
    if (co.expected === '') { co.expected = head; return }
    const [on, was] = [head || 'a detached HEAD', co.expected]
    if (!stops) return this.once(`drift:${top}|${head}`, `\`${label}\` runs on ${on} in ${top}; this session was last on ${was}.`)
    this.stop('drift', `${top}|${head}`, `\`${label}\` would run on ${on} in ${top}; this session was last on ${was}.`, '', false, `If the work belongs on ${on}, rerun it`)
    co.expected = head
  }

  // The files of a checkout another live session edited, or that were changed when this one came, and which it is.
  private async theirs(top: string): Promise<Map<string, string>> {
    const found = new Map<string, string>((this.r.checkouts[top]?.before ?? []).map(f => [f, CAME]))
    const others = [...this.recs].filter(([n, r]) => n !== this.name && (r.checkouts[top]?.paths.length ?? 0) > 0).map(([, r]) => r)
    const live = await this.p.starts(others.map(r => r.pid))
    for (const r of others.filter(r => live.get(r.pid) === r.start)) {
      for (const f of r.checkouts[top]!.paths) found.set(f, `edited by ${who(r, r.checkouts[top]!)}`)
    }
    return found
  }

  // A note that only matters next to a peer, once an hour for each `key`: a session alone in its product gets none.
  private async unsure(at: Where | undefined, text: string, key = text) {
    if (at === undefined || (await this.peers(at)).length > 0) this.once(key, text)
  }

  // The changed files of a checkout, read once a call: undefined when git did not answer.
  private async listed(at: Where, ignored = false): Promise<Entry[] | undefined> {
    let s = this.statuses.get(at[0])
    if (s === undefined || (ignored && !s.ignored)) this.statuses.set(at[0], s = { ignored, files: this.p.status(at, undefined, ignored) })
    const files = await s.files
    if (files !== undefined) shrink(this.r.checkouts[at[0]], files)
    return ignored ? files : files?.filter(([x]) => x !== '!')
  }

  // Without a status nothing can be saved: a step that loses files stops, with one ack per checkout.
  private unread(top: string, label: string, what = 'git status') {
    this.stop('unread', top, `could not read ${what} in ${top}, so what \`${label}\` loses there could not be saved first.`, '', false)
  }

  // A step that may lose uncommitted files. Which of them a git command reaches is not worked out: every changed and untracked file
  // of the checkout is saved, once no step of the call stopped (`keep`). A removal names its own.
  // Next to a live writer only the `stake`, where the command names plain paths, can stop it; `takes`: what must be saved to go.
  private async save(at: Where, label: string, { given, whole = false, stake, takes, target }: {
    given?: readonly Entry[]; whole?: boolean; stake?: string[]; takes?: string[]; target?: string
  } = {}) {
    const top = at[0]
    // Git reports an untracked repository as one directory. Keep it for collision checks only.
    const files = (given ?? await this.listed(at))?.filter(([x, , f]) => x !== '!' && (!f.endsWith('/') || (target !== undefined && x === '?')))
    if (files === undefined) return this.unread(top, label)
    // What an earlier pop brought back goes too.
    if (given === undefined || files.length > 0) for (const s of this.stashes.values()) s.loud = true
    if (files.length === 0) return
    if (!whole) await this.beside(at, label, files, stake)
    const l = this.losses.get(top) ?? { at, labels: new Set<string>(), files: new Map<string, Entry>(), whole: false, takes: new Set<string>(), targets: new Set<string>(), lost: this.lost }
    if (target !== undefined) l.targets.add(target)
    l.labels.add(label)
    l.whole ||= whole
    for (const f of takes ?? given?.map(([, , f]) => f) ?? []) l.takes.add(f)
    for (const e of files) l.files.set(`${absent(e)}${e[2]}`, e)
    this.losses.set(top, l)
  }

  // Stops for the files a live writer in the checkout edited, all of them without a `stake`.
  private async beside(at: Where, label: string, files: readonly Entry[], stake?: readonly string[]) {
    for (const [r, co] of this.lost !== undefined ? [] : (await this.around(at)).busy) {
      const hit = files.map(([, , f]) => f).filter(f => co.paths.includes(f) && (stake === undefined || stake.some(s => covers(s, f))))
      if (hit.length > 0) this.stop('discard', key(at[0], hit), `${who(r, co)} works in ${at[0]} and edited ${listing(hit)}, which \`${label}\` may take.`)
    }
  }

  // The paths a command names, below the top; undefined when it names none, or one that is a pattern or the shell's to expand.
  private async plain(top: string, d: string | undefined, named: readonly string[]): Promise<string[] | undefined> {
    if (d === undefined || named.length === 0 || named.some(x => GLOB.test(x) || unresolved(x) || expands(x))) return undefined
    const base = await this.p.real(d)
    return named.map(x => relpath(join(base, x), top))
  }

  // The files among these this session did not edit with Edit or Write, or that hold someone else's change too.
  private async others(top: string, files: readonly Entry[]) {
    const theirs = await this.theirs(top)
    return [...new Set(files.map(([, , f]) => f))].filter(f => theirs.has(f) || this.r.checkouts[top]?.paths.includes(f) !== true)
  }

  // Saves what the call may lose, and says once an hour for each saved state what is in it that this session did not edit.
  private async keep({ at: [top, common], labels, files, whole, takes, targets }: Loss) {
    const [first] = labels
    const label = `\`${first}\`${labels.size > 1 ? ` and ${labels.size - 1} more` : ''}`
    const entries = [...files.values()]
    const nested = entries.filter(([, , f]) => f.endsWith('/')).map(([, , f]) => f.slice(0, -1))
    const all = entries.filter(([, , f]) => !f.endsWith('/'))
    const others = await this.others(top, all)
    const saved = await this.p.snapshot(top, all, first!, others.length === 0)
    const names = all.map(([, , f]) => f)
    const { ref, left, why } = saved
    if (ref === undefined && left.length < names.length) return this.stop('unsaved', key(top, names), `what ${label} may take in ${top} could not be saved first: ${why} (${listing(names)}).`, '', false, ASKED)
    const unprotected = [...left, ...nested]
    if (unprotected.length > 0 && targets.size > 0) {
      const fold = await this.p.exists(top + '/.GIT')
      const keyOf = (f: string) => fold ? f.normalize().toLowerCase() : f
      for (const target of targets) {
        // An unreadable or truncated tree cannot establish that the omitted files are safe.
        const paths = await this.p.treePaths(top, target)
        if (paths === undefined) {
          for (const f of unprotected) takes.add(f)
          break
        }
        // Include file/directory replacements in both directions without scanning the tree per file.
        const incoming = new Set(paths.map(keyOf))
        const folders = new Set<string>()
        for (const path of incoming) {
          for (let dir = dirname(path); dir !== '.' && !folders.has(dir); dir = dirname(dir)) folders.add(dir)
        }
        for (const f of unprotected) {
          const name = keyOf(f)
          if (folders.has(name)) takes.add(f)
          for (let path = name; path !== '.'; path = dirname(path)) if (incoming.has(path)) takes.add(f)
        }
      }
    }
    const repos = nested.filter(f => takes.has(f))
    if (repos.length > 0) this.stop('unsaved', key(top, repos), `${label} may overwrite files in a nested repository (${listing(repos)}) that ${top} cannot save.`, 'Move the nested checkout first.', false, ASKED)
    const lost = left.filter(f => takes.has(f))
    if (lost.length > 0) this.stop('unsaved', key(top, lost), `${label} may take ${listing(lost)} in ${top}, not saved: ${why}.`, 'Move them, or name fewer paths.', false, ASKED)
    const shown = others.filter(f => !left.includes(f))
    const text: string[] = []
    if (ref !== undefined && shown.length > 0) {
      // Staged as new and gone from the disk: only the commit of the index has it.
      const staged = all.some(e => e[2] === shown[0] && e[0] === 'A' && absent(e))
      const main = basename(common) === '.git' ? dirname(common) : common
      // A submodule's own git directory is its repository's.
      const gd = whole ? await this.p.gitdir(top) : undefined
      const over = gd !== undefined && await this.p.real(gd) === common ? (await this.p.where(dirname(top)))?.[0] : undefined
      const back = over !== undefined ? `git -C ${quoted(over)} submodule update --init ${quoted(relpath(top, over))} && git -C ${quoted(top)} restore --source=${ref} -- .` : whole ? `git -C ${quoted(main)} worktree add -f --detach ${quoted(top)} ${ref}`
        : `git ${shown.some(f => /[*?[\\]|^:/.test(f)) ? '--literal-pathspecs ' : ''}-C ${quoted(top)} restore --source=${staged ? quoted(`${ref}^2`) : ref} -- ${quoted(shown[0]!)}`
      text.push(`saved before ${label} as ${ref}: ${listing(shown)}; if it discarded one and that was not asked for, bring it back: \`${back}\`.`)
    }
    if (left.length > 0) text.push(`Not saved in ${top}: ${listing(left)} (${why}).`)
    // A file left out is named each time: any of the calls may be the one that takes it.
    if (left.length > 0) this.note(text.join(' '))
    else if (text.length > 0) this.once(`saved:${ref}${whole ? '|whole' : ''}`, text.join(' '))
  }

  // A clean takes untracked files, none with a bare -X. What it takes of the ignored ones, and of repositories inside, is what git says.
  private async clean(at: Where, label: string, a: readonly string[], d: string | undefined) {
    const [{ rest, values }, top] = [excludes(a), at[0]]
    const paths = await this.plain(top, d, operands(rest))
    const loose = (await this.listed(at) ?? []).filter(([x, , f]) => x === '?' && (paths === undefined || paths.some(p => covers(p, f)))).map(([, , f]) => f)
    if (!has(rest, '-X', 'X') || values.length > 0) await this.save(at, label, { stake: loose, takes: loose })
    const [only, twice] = [has(rest, '-X', 'X'), flags(rest).join('').replace(/--force/g, 'f').replace(/[^f]/g, '').length > 1]
    if (!only && !twice && !has(rest, '-x', 'x')) return
    const found = (await this.listed(at, true))?.filter(([x, , f]) => (x === '!' && !REBUILT.test(f)) || (x === '?' && twice && f.endsWith('/')))
    if (found === undefined) return this.unread(top, label)
    if (found.length === 0) return
    const gone = d === undefined ? undefined : await this.p.cleans(top, d, a)
    const hit = found.filter(([, , f]) => gone === undefined || gone.some(g => overlaps(g, f)))
    const ignored = only || has(rest, '-x', 'x') ? hit.filter(([x]) => x === '!').map(([, , f]) => f) : []
    if (ignored.length > 0) this.ignored(top, label, ignored, `Keep them with ${ignored.slice(0, 3).map(f => `\`-e ${quoted(`${only ? '!' : ''}${f.replace(/\/$/, '')}`)}\``).join(' ')}.`)
    for (const [x, , f] of hit) if (x === '?') await this.nested(top, label, f)
  }

  private ignored(top: string, label: string, files: readonly string[], safe = '') {
    this.stop(label, key(top, files), `\`${label}\` would take ignored files of ${top}, which are not saved: ${listing(files)}.`, safe, false, ASKED)
  }

  // An untracked directory that is a repository of its own is judged as one.
  private async nested(top: string, label: string, f: string) {
    const own = await this.p.where(join(top, f))
    if (own !== undefined && own[0] !== top) await this.takes(own, label, [own[0]])
  }

  private async stash(at: Where, label: string, a: readonly string[], d: string | undefined) {
    const op = stashOp(a)
    if (op === 'push' || op === 'save') {
      // The files are safe in the entry, but gone from under a peer that works on them.
      const files = (await this.listed(at))?.filter(([x]) => x !== '?' || has(a, '--include-untracked', 'u') || has(a, '--all', 'a')) ?? []
      await this.beside(at, label, files, op === 'push' && !a.some(x => x.startsWith('--pathspec-from-file')) ? await this.plain(at[0], d, operands(a[0] === 'push' ? message(a.slice(1)).rest : [])) : undefined)
      if (!has(a, '--all', 'a')) return
      const ignored = (await this.listed(at, true))?.filter(([x, , f]) => x === '!' && !REBUILT.test(f)).map(([, , f]) => f) ?? []
      if (ignored.length > 0) this.ignored(at[0], label, ignored, 'Use `-u`, which leaves them.')
    } else if (op === 'drop' || op === 'clear' || op === 'pop') {
      const list = (await this.p.git(at[0], 'stash', 'list', '--format=%H').catch(() => undefined))?.split('\n').filter(Boolean)
      if (list === undefined) return this.unread(at[0], label, 'its stash')
      // The entry it names, or every one where that cannot be told.
      const n = op === 'clear' || this.many ? undefined : /^(?:stash@\{)?(\d+)\}?$/.exec(operands(a.slice(1))[0] ?? '0')?.[1]
      const s = this.stashes.get(at[1]) ?? { at, label, entries: new Set<string>(), loud: false, lost: this.lost }
      if (op !== 'pop') s.loud = true
      if (op !== 'pop' && this.pushes) await this.save(at, label)
      for (const x of n === undefined ? list : list.slice(Number(n), Number(n) + 1)) s.entries.add(x)
      this.stashes.set(at[1], s)
    }
  }

  // Keeps the stash entries the call may drop. One only popped is in the files again: it is kept without a word.
  private async keepStashes() {
    for (const { at: [top], label, entries, loud, lost } of this.stashes.values()) {
      if (entries.size === 0) continue
      this.lost = lost
      const [refs, what] = [await this.p.snapshotStash(top, [...entries], !loud), `${entries.size} stash ${entries.size === 1 ? 'entry' : 'entries'}`]
      if (refs === undefined) this.stop('unsaved', key(top, entries), `\`${label}\` may lose ${what}, which could not be saved first.`, '', false, ASKED)
      else if (loud) this.once(`saved:${crc32(refs.join())}`, `saved before \`${label}\` as ${listing(refs)}: ${what}; if it discarded one and that was not asked for, bring it back: \`git -C ${quoted(top)} stash apply ${refs[0]}\`.`)
    }
  }

  // A step that stages or commits keeps every file: what it takes that is not this session's alone is a note, once an hour for
  // the same files.
  private async take(at: Where, label: string, verb: string, takes: (x: string, f: string) => boolean) {
    const theirs = await this.theirs(at[0])
    if (theirs.size === 0) return
    const found = await this.listed(at)
    if (found === undefined) { this.inactive = `could not read git status in ${at[0]}`; return }
    const files = [...new Set(found.filter(([x, , f]) => takes(x, f)).map(([, , f]) => f))].filter(f => theirs.has(f))
    if (files.length > 0) this.once(`take:${crc32(key(at[0], files))}`, `\`${label}\` ${verb} ${listing(files.map(f => `${f} (${theirs.get(f)})`))}; check they belong with your work.`)
  }

  // Status ignores submodules, so what a destructive command discards inside them is not inspected: a recursion stops.
  private async recursing(at: Where, label: string, a: readonly string[]) {
    // The last recursion flag wins; an attached value turns it off only when it is a false word.
    const last = flags(a).filter(x => /^--(no-)?recurse-submodules(=|$)/.test(x)).pop()
    const off = last !== undefined && (last.startsWith('--no-') || /=(no|off|false|0)$/i.test(last))
    if (!await this.p.exists(`${at[0]}/.gitmodules`)) return
    if (off || (last === undefined && (await this.p.recurses(at[0])) === false)) return
    this.stop(label, `${at[0]}|submodules`, `\`${label}\` reaches the submodules of ${at[0]}, which the guard does not inspect.`,
      'Add --no-recurse-submodules, or check them yourself.', false)
  }

  // The remote branches a step deletes or rewrites (every branch when `names` is undefined) that a peer is on. Git itself
  // keeps a local branch a worktree has checked out.
  private async delete(at: Where, names: readonly string[] | undefined, label: string, verb = 'delete') {
    for (const [r, cos] of await this.peers(at, true)) {
      for (const [top, co] of cos) {
        const on = co.repo === at[1] ? await this.p.branch(top, co.expected) : ''
        if (on !== '' && (names === undefined || names.includes(on) || names.includes(`refs/heads/${on}`))) {
          this.stop(`${verb} branch`, `${at[1]}:${on}`, `\`${label}\` would ${verb} ${on}, the branch ${who(r, co)} works on in ${top}.`)
        }
      }
    }
  }

  // The paths an operand of a removal names, a glob read from the disk; undefined when a variable, a substitution or xargs
  // names them.
  private async reached(p: string, d: string): Promise<string[] | undefined> {
    const literal = await this.p.exists(join(d, p))
    if (!literal && expands(p)) return undefined
    // The last name is the one removed, a link too, unless a slash follows it.
    const real = async (x: string) => {
      if (p.endsWith('/')) return this.p.real(x)
      const dir = await this.p.real(dirname(x))
      const name = basename(x)
      // Use the directory entry's spelling on case-insensitive volumes, without following a final link.
      if (await this.p.exists(x)) {
        const names = await this.p.names(dir)
        if (!names.includes(name)) {
          const alias = names.find(n => n.normalize().toLowerCase() === name.normalize().toLowerCase())
          if (alias !== undefined) return join(dir, alias)
        }
      }
      return join(dir, name)
    }
    const found = await Promise.all((literal ? [p] : braced(p)).map(async x => {
      if (!GLOB.test(x) || await this.p.exists(join(d, x))) return [await real(join(d, x))]
      let tops = ['']
      for (const s of join(d, x).split('/').slice(1)) {
        tops = !GLOB.test(s) ? tops.map(t => `${t}/${s}`)
          : (await Promise.all(tops.map(async t => (await this.p.names(t || '/')).filter(n => n === s || (glob(s).test(n) && (s.startsWith('.') || !n.startsWith('.')))).map(n => `${t}/${n}`)))).flat()
      }
      // A `**` reaches any depth: the glob itself is judged too, against the files below the directory before it.
      return Promise.all([...tops, ...(x.includes('**') ? [join(d, x)] : [])].map(real))
    }))
    return found.flat()
  }

  // The files a removal takes in a checkout, all of them without `reach`: changed ones, and ignored ones that nothing makes again and no
  // other worktree has too. `loses`: whether git goes through with a checkout that has changes; one without them it removes, ignored
  // files and all.
  private async taken(at: Where, label: string, reach?: (f: string) => boolean, loses = true, inside: (f: string) => string[] = () => []): Promise<Taken | undefined> {
    const [top] = at
    const all = await this.listed(at, true)
    if (all === undefined || (!loses && all.some(([x]) => x !== '!'))) return all && { files: [], precious: [] }
    const files = all.filter(e => e[0] !== '!' && (reach === undefined || (reach(e[2]) && !absent(e))))
    for (const [x, , f] of files) if (x === '?' && f.endsWith('/')) await this.nested(top, label, f)
    // An ignored directory is one entry: a removal in it takes only the paths it names there.
    const ignored = all.filter(([x, , f]) => x === '!' && !REBUILT.test(f)).flatMap(([, , f]) => (reach?.(f) === false ? inside(f) : f.endsWith('/') || precious(f) ? [f] : []))
    const trees = ignored.length > 0 ? (await this.worktrees(at)).filter(t => t !== top) : []
    const only: string[] = []
    for (const f of ignored) {
      const path = join(top, f)
      const own = await this.p.where(path)
      // A repository of its own is judged as one.
      if (own !== undefined && own[0] !== top) { if (own[0] === path) await this.takes(own, label, [path]); continue }
      const others = trees.filter(t => !this.removing.some(p => overlaps(p, `${t}/${f}`)))
      only.push(...await this.p.alone(top, f, others, trees.filter(t => t.startsWith(`${path}/`)).map(t => relpath(t, top))))
    }
    return { files, precious: only }
  }

  // What a removal of `paths` takes in a checkout, or of all of it. When its repository goes too, nothing there can be saved: what
  // only it holds stops that. A creation timestamp cannot establish who made the repository.
  private async takes([top, common]: Where, label: string, paths: readonly string[], loses = true) {
    const gone = under(paths)
    const [whole, goes] = [gone(top), gone(common)]
    if (!whole && !paths.some(p => p.startsWith(`${top}/`))) return
    const inside = (f: string) => (f.endsWith('/') ? paths.filter(p => p.startsWith(`${top}/${f}`)).map(p => relpath(p, top)) : [])
    if (!goes) return this.lift([top, common], label, await this.taken([top, common], label, whole ? undefined : f => gone(`${top}/${f}`), loses, inside), whole)
    // Without its .git the files of a checkout stay, and are no longer changes of anything.
    const found = whole ? await this.taken([top, common], label) : { files: await this.listed([top, common]), precious: [] }
    if (found?.files === undefined) return this.unread(top, label)
    const held = this.judged.has(common) ? [] : await this.p.onlyHere(top)
    this.judged.add(common)
    if (held === undefined) return this.unread(top, label, 'the commits')
    const files = [...found.files.map(([, , f]) => f), ...found.precious]
    const only = [...(files.length > 0 ? [`uncommitted files (${listing(files)})`] : []), ...held]
    if (only.length > 0) this.stop('remove', `${top}|files`, `\`${label}\` deletes the repository of ${top} with what only it holds, which cannot be saved: ${only.join(', ')}.`, '', false, ASKED)
  }

  private async lift(at: Where, label: string, found: Taken | undefined, whole: boolean) {
    if (found === undefined) return this.unread(at[0], label)
    if (found.precious.length > 0) this.ignored(at[0], label, found.precious)
    await this.save(at, label, { given: found.files, whole })
  }

  // The linked worktrees of a repository that are there.
  private async worktrees([top, common]: Where): Promise<string[]> {
    if (!await this.p.exists(`${common}/worktrees`)) return []
    const tops = (await this.p.git(top, 'worktree', 'list', '--porcelain').catch(() => undefined))?.split('\n').filter(l => l.startsWith('worktree ')).map(l => l.slice(9)) ?? []
    const there = await Promise.all(tops.map(t => this.p.exists(t)))
    return tops.filter((_, i) => there[i])
  }

  // A removal takes checkouts whole, or the files under its paths. `loses`: whether git goes through with one that has changes;
  // without `deep` it takes no directory.
  private async remove(at: Where | undefined, d: string, label: string, operands: readonly string[], loses = true, deep = true) {
    const reached = await Promise.all(operands.map(p => this.reached(p, d)))
    if (at !== undefined && reached.includes(undefined)) await this.unsure(at, `cannot tell what \`${label}\` removes: a variable, a substitution or xargs names it.`, 'unread operand')
    const all = [...new Set(reached.flatMap(x => x ?? []))]
    const paths = deep ? all : (await Promise.all(all.map(async p => (await this.p.isDir(p) && await this.p.real(p) === p ? [] : [p])))).flat()
    this.removing.push(...paths)
    const gone = under(paths)
    const named = [...this.recs.values(), this.r].flatMap(r => Object.keys(r.checkouts)).filter(gone)
    const around = await Promise.all(paths.map(async p => (await this.p.real(p) === p ? p : dirname(p))))
    const known = new Map<string, Where>()
    for (const w of [at, this.here, ...await Promise.all([...around, ...named].map(t => this.p.where(t)))]) {
      if (w === undefined || known.has(w[0])) continue
      known.set(w[0], w)
      for (const t of await this.worktrees(w)) if (gone(t)) known.set(t, [t, w[1]])
    }
    for (const w of known.values()) {
      for (const [r, cos] of await this.peers(w, true)) {
        for (const [top, co] of cos) if (gone(top)) this.stop('remove', top, `\`${label}\` would remove ${top}, where ${who(r, co)} works.`)
      }
    }
    for (const w of known.values()) await this.takes(w, label, paths, loses)
  }

  private async kill(name: string, a: string[], at: Where, prev: string[]) {
    if (probes(name, a)) return
    if (this.pid === 0) return this.blind([name, ...a])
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
    const co = this.r.checkouts[top]!
    const whose = co.paths.includes(rel) ? undefined : (await this.theirs(top)).get(rel)
    if (whose !== undefined && (await this.p.status(at, rel))?.length) this.once(key, `${rel} has uncommitted changes this session did not make (${whose}); read it before overwriting.`)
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
