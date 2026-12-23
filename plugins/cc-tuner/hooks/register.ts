import type { EngineInterface, Register, Timer } from 'claude-code'
import { HEAVY_LIST, closeDenial, heavyDenial, heavySteps, planOf, progressOf, runConfig, sliceOf, specOf } from './barriers'
import { ADDED, GLOB, Peers, TOP, UNKNOWN, join, world, type Event, type Verdict } from './peers'

// Claude Code stops a session's background tasks when the process exits, but
// a /clear ends the conversation and leaves them running under the next one.
// The agent that started them no longer knows they exist, so they are stopped
// here, except a shared resource's, which stays for the sessions using it and is
// named in the next start line. Ids are module state: a reload loses them, and
// exit still stops those. The shared ones are in the session's record, so a reload
// keeps them, and the agent may stop one only while no other session of the product uses it.
// An id leaves the set when the agent stops the task itself; a task that ends
// on its own is not observable from a hook, and stopping it later is harmless.
const started = new Set<string>()
// The session the start line was last offered to: a new session id in the running process (/clear, /resume)
// is a new conversation, and a fresh load of the module offers it again.
let announced: string | undefined

// The subagent panel shows an agent's type and its live activity, never its model, and a plugin
// cannot redraw that panel. The status line carries the models of the subagents still running. The
// cc-tuner status line is a separate script that runs per render, so it gets them through a file; a
// timer keeps that file current, since nothing reaches a hook when a background subagent ends.
const models = new Map<string, string>()
const ACTIVE = new Set(['pending', 'running', 'waiting'])
const ENDED = new Set(['completed', 'failed', 'killed'])
const REWRITE_MS = 5000
const family = (model: string) => /fable|mythos|opus|sonnet|haiku/.exec(model)?.[0] ?? model
let rewrites: Timer | undefined
let updating: Promise<void> = Promise.resolve()

// A path as setup quotes it for the shell that runs statusLine.command (jq's @sh).
const shellQuoted = (path: string) => `'${path.replace(/'/g, `'\\''`)}'`

// Where the installed cc-tuner status line reads the models and the plan's progress from, each undefined when the line in
// use is not one setup installed or its copy does not read that file. Only such a copy can be inspected: an older one
// cannot read the file (a copy from the release before progress reads the models but not the progress), and setup is what
// refreshes it. Setup writes the script under the active config dir; before that it wrote the home-relative spelling. A
// fork elsewhere keeps the status entry.
async function statusFiles($: EngineInterface): Promise<{ agents?: string; progress?: string }> {
  const line = await $.settings.read({ key: 'statusLine' }) as { command?: string } | undefined
  if (line?.command === undefined) return {}
  const home = await $.env.get('HOME')
  const config = await $.env.get('CLAUDE_CONFIG_DIR') ?? `${home}/.claude`
  const scripts = new Map([
    [`bash ${shellQuoted(`${config}/cc-tuner-statusline.sh`)}`, `${config}/cc-tuner-statusline.sh`],
    ['bash ~/.claude/cc-tuner-statusline.sh', `${home}/.claude/cc-tuner-statusline.sh`],
  ])
  const script = scripts.get(line.command)
  if (script === undefined) return {}
  const text = (await $.fs.read(script).catch(() => '')) ?? ''
  const file = (name: string) => (text.includes(`cc-tuner/${name}`) ? `${config}/cc-tuner/${name}` : undefined)
  return { agents: file('subagents'), progress: file('progress') }
}

// The plan's progress shares the status line with the models: each goes to its file when the cc-tuner line reads it, and
// what has no file goes to one status entry.
let agentsText = ''
let progressText = ''
const entry = (files: { agents?: string; progress?: string }) => [files.progress === undefined ? progressText : '',
  files.agents === undefined && agentsText !== '' ? `subagents: ${agentsText}` : ''].filter(Boolean).join(' | ') || undefined

// What the status entry shows now. The text of one owner is shown each time it changes while it has no file; once the line
// reads its file (setup refreshed the script mid-run), the entry is redrawn only to drop what it still showed of it.
let shown: string | undefined
function showEntry($: EngineInterface, files: { agents?: string; progress?: string }, owner: 'agents' | 'progress') {
  const text = entry(files)
  if (files[owner] !== undefined && text === shown) return
  shown = text
  $.ui.status(text)
}

async function publish($: EngineInterface, text: string) {
  agentsText = text
  const files = await statusFiles($)
  showEntry($, files, 'agents')
  if (files.agents !== undefined) await $.fs.write(`${files.agents}/${await $.session.id()}`, text)
}

// Rewritten when the progress can change: a claim after a tick, a task update, the run's release. One at a time, as the
// models are: a snapshot still being read must not publish over the release's empty one.
let progressing: Promise<void> = Promise.resolve()
function showProgress($: EngineInterface) {
  progressing = progressing.then(() => writeProgress($))
  return progressing
}

// Every plan of the run record as completion and progress both read it: a plan whose text or checkout cannot be read
// has no text, so neither consumer can match a task to it.
async function runPlans($: EngineInterface) {
  const plans = await peersOf($).runRecord()
  return Promise.all(plans.map(async plan => {
    const config = await planConfig($, plan)
    return { plan, config, text: config?.text, name: config === undefined ? await nameOf($, plan) : base(config.top) }
  }))
}

async function writeProgress($: EngineInterface) {
  try {
    const entries = await runPlans($)
    const tasks = entries.length === 0 ? undefined : await $.tool.call({ tool: 'TaskList' })
      .then(r => (r.deny === undefined && r.isError !== true ? r.result.tasks : undefined), () => undefined)
    progressText = progressOf(entries, tasks)
    const files = await statusFiles($)
    showEntry($, files, 'progress')
    if (files.progress !== undefined) await $.fs.write(`${files.progress}/${await $.session.id()}`, progressText)
  } catch (error) {
    $.ui.log(`cc-tuner: could not publish the plan's progress: ${String(error)}`, { to: 'debug' })
  }
}

async function update($: EngineInterface) {
  const agents = await $.agent.list()
  const counts = new Map<string, number>()
  for (const agent of agents) {
    const model = models.get(agent.id)
    if (model === undefined) continue
    if (ENDED.has(agent.status)) models.delete(agent.id)
    else if (ACTIVE.has(agent.status)) counts.set(model, (counts.get(model) ?? 0) + 1)
  }
  const text = [...counts].map(([m, n]) => `${n} ${m}`).join(' · ')
  await publish($, text).catch((error: unknown) => {
    $.ui.log(`cc-tuner: could not publish subagent models: ${String(error)}`, { to: 'debug' })
  })
  if (text === '') {
    rewrites?.cancel()
    rewrites = undefined
  } else {
    rewrites ??= $.clock.every(REWRITE_MS, () => void showModels($))
  }
}

// One at a time: an update still running holds an older snapshot, and publishing it after a newer
// spawn would blank the line and stop the timer.
function showModels($: EngineInterface) {
  updating = updating.then(() => update($)).catch((error: unknown) => {
    $.ui.log(`cc-tuner: could not read subagents: ${String(error)}`, { to: 'debug' })
  })
  return updating
}

// A printed secret is in the transcript for good, so the common accident is refused at the call rather
// than left to prose: `env`, `printenv`, `set`, `export`, `declare` or `typeset` with nothing to run
// or name dumps every variable with its value, and reading a `.env` file prints its values. Only what
// reaches the transcript counts: output sent to a file, or piped into a command that prints none of it
// (`wc`, `grep -c`, `grep -q`), is let through. A `bash -c` text is read as the commands it runs. Each
// refusal names commands that answer the same question and print no value even when one spans
// lines (a PEM key does; `cut -d= -f1` would print its body). Templates (`.env.example`), schemas and
// notes (`.env.schema`, `.env.md`) hold none. This is no boundary: `grep . .env` still prints the file.
const CHECK_SET = "printenv NAME | wc -c"
const LIST_NAMES = "awk 'BEGIN { for (k in ENVIRON) print k }'"
const CHECK_KEY = "grep -c '^NAME=' FILE"
const DUMPS = new Set(['env', 'printenv', 'set', 'export', 'declare', 'typeset'])
const READERS = new Set(['cat', 'head', 'tail', 'less', 'more', 'bat'])
const PREFIXES = new Set(['!', '{', '}', 'if', 'then', 'elif', 'else', 'while', 'until', 'do', 'time', 'command', 'builtin', 'exec'])
const WRAPPERS = new Set(['command', 'builtin', 'exec'])
const LOOKUP = /^-[pvV]*[vV][pvV]*$/
const ASSIGNMENT = /^[A-Za-z_]\w*=/
const ENV_FILE = /(^|\/)\.env([.*?[][\w.*?[\]-]*)?$/
const TEMPLATE = /\.(example|sample|template|dist|schema|md)$/

// The simple commands shell text would run, each as its words with quotes and escapes resolved and
// the files it reads on stdin (`< file`). One reader handles every place the shell expands text —
// words, double quotes, unquoted heredoc bodies, redirection targets — so a $( … ) or backquote is
// scanned as commands of its own wherever it sits, and an escaped one stays literal. A heredoc
// delimiter is read the same way but, as in the shell, only loses its quotes: a $( … ) in it is
// text. Comments, quoted heredoc bodies and other redirections drop out.
// Each command also keeps the directory it runs in (`dir`, relative to where the text starts or
// absolute) and the operator that joins it to the command before it (`op`: `&&`, `||`, `;` or `|`,
// empty for the first), the files its redirections write (`outputs`, read from where the text starts; `writes` when
// there is one) and whether its standard output goes to a file (`out`, /dev/null included). A `cd` moves the
// commands after it. Those joined to it by `&&` run only if it succeeded; any other (after `;`, a newline, `||`, or
// once the chain ended) is `assumed` to be there: the guard checks that the directory exists. A `cd` whose target
// cannot be read (a variable other than HOME, PWD and those in `vars`, a substitution, `-`, `~user`) leaves the directory unknown
// (UNKNOWN). A $( … ), backquote or ( … ) keeps its own `cd` to itself, and so does a pipeline stage. The commands
// of one $( … ) or backquote share a `scope` of their own: what they do gates nothing outside, since the substitution's
// failure does not fail the command around it.
interface Simple {
  words: string[]; inputs: string[]; dir: string; op: string; writes: boolean; scope: number
  assumed: boolean; out: boolean; outputs: string[]
}
let scopes = 0
const METACHARS = ' \t\n;&|()<>'
const OPERATORS = ['&&', '||', '|&', '|', ';', '&']
// What stands in a word for the text of a substitution.
const SUBSTITUTED = '$()'
// What `mktemp` in a variable makes stands as `/dev/null/~X`: a path in no checkout, whose start is an expansion.
const FRESH = '/dev/null/~'
// The substitutions whose text is known: the directory the shell is in, and the top of its checkout.
const known = (body: string) => (/^\s*pwd( -[LP])?\s*$/.test(body) ? '$PWD' : body.trim() === TOP.slice(2, -1) ? TOP : SUBSTITUTED)
const at = (dir: string, to: string) => to.startsWith('/') || dir === '' ? to : dir === UNKNOWN ? UNKNOWN : `${dir}/${to}`
// A path as the shell expands it where that can be read: `~`, `$HOME` and `$PWD` at its head (the directory the shell is
// in, so the rest is relative). undefined for any other expansion, `~user` and `-`.
function placed(to: string, home: string): string | undefined {
  const m = /^(~|\$HOME|\$\{HOME\}|\$PWD|\$\{PWD\})(\/.*)?$/.exec(to)
  const path = m === null ? to : m[1]!.includes('PWD') ? `.${m[2] ?? ''}` : home === '' ? undefined : `${home}${m[2] ?? ''}`
  return path === undefined || path === '-' || path.startsWith('~') || path.includes('$') ? undefined : path
}

// The target of a `cd` or a `-C`: a path, or one from the top of the checkout, which the guard finds.
const target = (to: string, home: string) => (to === TOP || (to.startsWith(`${TOP}/`) && !to.includes('$', 1)) ? to : placed(to, home))

function commands(text: string, base = '', first = '', top = 0, home = '', loosely = false): Simple[] {
  const found: Simple[] = []
  const heredocs: { end: string; tabs: boolean; quoted: boolean }[] = []
  let i = 0
  let quoted = false
  // The variables with a value that can be read: the text names X once outside `$X`, in an `X=value` that is a command of
  // its own and that nothing gates. `sure` is off from the first compound command, function or subshell on.
  const vars = new Map<string, string>()
  let sure = true
  let literal = false
  let dir = base
  // Whether `dir` came from a `cd` the steps so far depend on: the chain of `&&` that ends it ends it.
  let armed = false
  // Whether `dir` holds only if a `cd` the steps do not depend on succeeded.
  let loose = loosely
  let op = first
  let scope = top
  const fresh = (): Simple => ({ words: [], inputs: [], dir, op, writes: false, scope, assumed: loose, out: false, outputs: [] })

  // A command list from i; nested, it stops after the `)` that closes its $(.
  function list(nested: boolean) {
    let current = fresh()
    const parens: [string, boolean, boolean][] = []
    // Ends the command at an operator (`joined` is its text).
    const end = (joined?: string) => {
      let moves = false
      let to: string | undefined
      if (current.words.length > 0 || current.inputs.length > 0) {
        Object.assign(current, { dir, op, assumed: loose && dir !== UNKNOWN && dir !== '' && !dir.startsWith(FRESH) })
        if (/^(if|for|while|until|case|select|function|\{)$/.test(current.words[0] ?? '')) sure = false
        const [, name, value] = (current.words.length === 1 && /^([A-Za-z_]\w*)=(.*)$/.exec(current.words[0]!)) || []
        if (name !== undefined && sure && (op === '' || op === ';') && !/^(&|\|&?)$/.test(joined ?? '') && text.match(new RegExp(`(?<![\\w$]|\\$\\{)${name}(?!\\w)`, 'g'))?.length === 1) {
          const v = value === SUBSTITUTED && found[found.length - 1]?.words[0] === 'mktemp' ? FRESH + name : /PWD|\s/.test(value!) ? undefined : placed(value!, home)
          if (v !== undefined) vars.set(name, v)
        }
        // A file a redirection writes is named from where the text starts, like `dir`; one nobody can place is left out.
        current.outputs = current.outputs.flatMap(o => { const p = at(dir, o); return p === UNKNOWN ? [] : [p] })
        found.push(current)
        const k = lead(current.words)
        moves = current.words[k] === 'cd'
        const n = current.words.findIndex((a, j) => j > k && a !== '--' && !/^-[LPe@]+$/.test(a))
        // `cd` alone goes home.
        to = n === -1 ? (home === '' ? undefined : home) : target(current.words[n]!, home)
      }
      const chained = joined === undefined || joined === '&&'
      const piped = joined === '|' || joined === '|&'
      if (moves && !piped && joined !== '&') {
        if (to === undefined) [dir, loose, armed] = [UNKNOWN, false, false]
        else [dir, loose, armed] = [at(dir, to), chained ? loose && !to.startsWith('/') : true, chained]
      } else if (armed && !chained && !piped) {
        loose = true
        armed = false
      }
      current = fresh()
      if (joined !== undefined) op = joined === '&' ? ';' : joined === '|&' ? '|' : joined
    }
    // Whether the last word read was `&&`, `||` or `|`: a newline after it goes on with the same list.
    let open = false
    while (i < text.length) {
      const c = text[i]!
      if (c === '\n') { if (!open) end(';'); i++; bodies(); continue }
      if (!' \t#'.includes(c)) open = false
      if (c === ' ' || c === '\t') i++
      else if (c === '#') { while (i < text.length && text[i] !== '\n') i++ } else if (c === '(') { end(); sure = false; parens.push([dir, armed, loose]); armed = false; i++ } else if (c === ')') {
        end()
        i++
        if (parens.length === 0 && nested) return
        ;[dir, armed, loose] = parens.pop() ?? [dir, armed, loose]
      } else if (c === '&' && text[i + 1] === '>') { i++; redirect(current) } else if (';&|'.includes(c)) {
        const joined = OPERATORS.find(o => text.startsWith(o, i))!
        end(joined)
        open = joined !== ';' && joined !== '&'
        i += joined.length
      } else if (c === '<' || c === '>') redirect(current)
      else {
        const w = word()
        if ((text[i] === '<' || text[i] === '>') && /^\d+$/.test(w)) redirect(current, w)
        else current.words.push(w)
      }
    }
    end()
  }

  // One word up to the next unquoted metacharacter.
  function word(): string {
    let out = ''
    let q = false
    while (i < text.length && !METACHARS.includes(text[i]!)) {
      const c = text[i]!
      const start = i
      let made: string | undefined
      if (c === "'") {
        q = true
        const close = text.indexOf("'", i + 1)
        out += text.slice(i + 1, close === -1 ? text.length : close)
        i = close === -1 ? text.length : close + 1
      } else if (c === '"') {
        q = true
        i++
        out += expand('"', text.length)
      } else if (c === '\\') {
        q = true
        if (text[i + 1] !== '\n') out += text[i + 1] ?? ''
        i += 2
      } else if ((made = substitution()) !== undefined) out += literal ? text.slice(start, i) : made
      else { out += c; i++ }
    }
    quoted = q
    return literal ? out : out.replace(/\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g, (all, a?: string, b?: string) => vars.get(a ?? b!) ?? all)
  }

  // Expandable text up to `close` (double quotes) or `limit` (a heredoc body).
  function expand(close: string | undefined, limit: number): string {
    const escapable = close === undefined ? '$`\\\n' : '$`"\\\n'
    let out = ''
    while (i < limit) {
      const c = text[i]!
      if (c === close) { i++; return out }
      const start = i
      let made: string | undefined
      if (c === '\\' && escapable.includes(text[i + 1] ?? '')) {
        if (text[i + 1] !== '\n') out += text[i + 1]
        i += 2
      } else if ((made = substitution()) !== undefined) out += literal ? text.slice(start, i) : made
      else { out += c; i++ }
    }
    return out
  }

  // At $( or a backquote: scans the body as commands and moves past it, keeping them unless literal; answers what stands for it.
  function substitution(): string | undefined {
    const kept = found.length
    if (text.startsWith('$(', i)) {
      const [outerDir, outerArmed, outerLoose, outerOp, outerScope, outerSure] = [dir, armed, loose, op, scope, sure]
      const start = i += 2
      scope = ++scopes
      armed = sure = false
      list(true)
      ;[dir, armed, loose, op, scope, sure] = [outerDir, outerArmed, outerLoose, outerOp, outerScope, outerSure]
      if (literal) found.length = kept
      return known(text.slice(start, i - 1))
    }
    if (text[i] !== '`') return undefined
    let body = ''
    for (i++; i < text.length && text[i] !== '`'; i++) {
      if (text[i] === '\\' && '`$\\'.includes(text[i + 1] ?? '')) i++
      body += text[i]
    }
    i++
    if (!literal) found.push(...commands(body, dir, op, ++scopes, home, loose))
    return known(body)
  }

  // `fd` is the descriptor written before the operator, if any.
  function redirect(current: Simple, fd?: string) {
    const op = /^(<<-|<<<|<<|<>|<&|>>|>&|>\||<|>)/.exec(text.slice(i, i + 3))![0]
    i += op.length
    while (text[i] === ' ' || text[i] === '\t') i++
    const heredoc = op === '<<' || op === '<<-'
    const outer = literal
    literal = outer || heredoc
    const target = word()
    literal = outer
    if (outer) return
    if (heredoc) heredocs.push({ end: target, tabs: op === '<<-', quoted })
    else if (op === '<' || op === '<>') current.inputs.push(target)
    if (!/^(>>?|>\||<>|>&)$/.test(op) || (op === '>&' && /^(\d+-?|-)$/.test(target))) return
    if (op !== '<>' && (fd === undefined || fd === '1')) current.out = true
    if (target === '/dev/null') return
    current.writes = true
    const file = placed(target, home)
    if (file !== undefined) current.outputs.push(file)
  }

  // The heredoc bodies that start after a newline; unquoted ones expand like double quotes.
  function bodies() {
    for (const doc of heredocs.splice(0)) {
      let at = i
      let bodyEnd = text.length
      let next = text.length
      while (at < text.length) {
        const eol = text.indexOf('\n', at)
        const line = text.slice(at, eol === -1 ? text.length : eol)
        if ((doc.tabs ? line.replace(/^\t+/, '') : line) === doc.end) {
          bodyEnd = at
          next = eol === -1 ? text.length : eol + 1
          break
        }
        at = eol === -1 ? text.length : eol + 1
      }
      if (!doc.quoted) expand(undefined, bodyEnd)
      i = Math.max(i, next)
    }
  }

  list(false)
  return found
}

// Where the command `env` runs starts in its arguments, past its options and assignments: -1 when it runs none
// (it prints the environment) and undefined when `-S` hides the command in a string.
function envRuns(args: string[]): number | undefined {
  for (let k = 0; k < args.length; k++) {
    const arg = args[k]!
    if (arg === '-S' || arg.startsWith('--split-string')) return undefined
    if (arg === '-u' || arg === '-P' || arg === '-C') k++
    else if (!arg.startsWith('-') && !ASSIGNMENT.test(arg)) return k
  }
  return -1
}

function dumps(name: string, args: string[]): boolean {
  if (name === 'set') return args.length === 0
  if (name !== 'env') return args.every(arg => arg.startsWith('-'))
  if (args.length === 1 && ['-i', '--ignore-environment', '-'].includes(args[0]!)) return false
  return envRuns(args) === -1
}

// Where the command proper starts: past control words, variable assignments and the wrappers that
// only pass the command on (`command`, `builtin`, `exec`, with their options).
function lead(words: string[]): number {
  let at = 0
  while (at < words.length && (PREFIXES.has(words[at]!) || ASSIGNMENT.test(words[at]!))) {
    if (WRAPPERS.has(words[at]!)) {
      const wrapper = words[at++]!
      while (at < words.length && words[at]!.startsWith('-')) {
        const option = words[at]!
        if (wrapper === 'command' && LOOKUP.test(option)) at = words.length
        else at += option === '-a' ? 2 : 1
        if (option === '--') break
      }
    } else if (words[at++] === 'time' && words[at] === '-p') at++
  }
  return at
}

const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash'])
const base = (word: string | undefined) => (word ?? '').slice((word ?? '').lastIndexOf('/') + 1)
// The text a shell is given to run (`bash -c '…'`), or undefined.
function shellText(name: string, args: string[]): string | undefined {
  const c = SHELLS.has(name) ? args.findIndex(a => /^-[a-z]*c[a-z]*$/.test(a)) : -1
  return c === -1 ? undefined : args[c + 1]
}
// A command that prints none of what it reads.
function silent({ words }: Simple): boolean {
  const [name, ...args] = words.slice(lead(words))
  return base(name) === 'wc' || (base(name) === 'grep' && args.some(a => /^-[a-zA-Z]*[cq]/.test(a) || /^--(count|quiet|silent)$/.test(a)))
}

function secretLeak(command: string): string | undefined {
  const all = commands(command)
  for (const [i, simple] of all.entries()) {
    // What goes to a file, or into a command that prints none of it, does not reach the transcript. The next command
    // of the same scope is the pipe's reader when `|` joins it.
    const next = all.slice(i + 1).find(x => x.scope === simple.scope)
    if (simple.out || (next?.op === '|' && silent(next))) continue
    let [first, ...args] = simple.words.slice(lead(simple.words))
    // `env VAR=1 cat .env` runs the command after it: that command is the one read.
    for (let at = envRuns(args); first !== undefined && base(first) === 'env' && at !== undefined && at >= 0; at = envRuns(args)) {
      ;[first, ...args] = args.slice(at)
    }
    const name = first === undefined ? undefined : base(first)
    if (name !== undefined && DUMPS.has(name) && dumps(name, args)) {
      return `cc-tuner: \`${[name, ...args].join(' ')}\` prints every variable's value, secrets included, into the transcript. ` +
        `Check one is set with \`${CHECK_SET}\`; list names only with \`${LIST_NAMES}\`.`
    }
    const read = (name === undefined || READERS.has(name) ? [...args, ...simple.inputs] : []).map(x => x.replaceAll(SUBSTITUTED, ''))
    const file = read.find(arg => ENV_FILE.test(arg) && !(TEMPLATE.test(arg) && !/[*?[]/.test(arg)))
    if (file !== undefined) {
      return `cc-tuner: \`${name ?? '<'} ${file}\` prints secret values into the transcript. ` +
        `Check a key is set with \`${CHECK_KEY.replace('FILE', file)}\`; key names come from its template (\`.env.example\`) or the user.`
    }
    const inner = name === undefined ? undefined : shellText(name, args)
    const leak = inner === undefined ? undefined : secretLeak(inner)
    if (leak !== undefined) return leak
  }
  return undefined
}

// What the session's guard reads of a command: the commands that actually run, in order, each in the
// directory it runs in. The wrappers that start another command unwrap, and the command inside keeps
// the wrapper's scope: `heavy.sh --`, `bash -c`, `env`, `xargs`, `git -C`. A `cd` is not a step, it
// moved the directory of the steps after it. A wrapper it cannot read stays a step as written. A step heavy.sh
// starts is marked `heavy`.
type Step = Event['steps'] extends (infer S)[] | undefined ? S : never
const XARGS_VALUED = new Set(['-n', '-I', '-J', '-L', '-P', '-d', '-E', '-s', '-a'])
// Launchers that only start the command after them: their valued options, and the words that precede it.
const LAUNCHERS = new Map<string, { valued: string[]; lead: number }>([
  ['timeout', { valued: ['-s', '-k'], lead: 1 }], ['nice', { valued: ['-n'], lead: 0 }], ['nohup', { valued: [], lead: 0 }],
])
const GIT_QUIET = new Set(['--no-pager', '--no-optional-locks', '-P'])
// Configuration a command is given for itself: its `-c` pairs, `--config-env` pairs and GIT_CONFIG* assignments. They
// stay on the step as data, because they can change what git reaches (`submodule.recurse`) and the guard reads none.
const GIT_CONFIG_ENV = /^GIT_CONFIG\w*=/
// What points git at another repository or index than its directory's. It stays on the step as data, and the step runs
// where nobody can tell, whatever `cd` follows.
const GIT_PLACE_ENV = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE)=/
const GIT_PLACE = new Set(['--git-dir', '--work-tree'])

function unwrap(simple: Simple, home = ''): Step[] {
  const config: string[] = []
  const place: string[] = []
  const peel = (ws: string[]) => {
    const n = lead(ws)
    config.push(...ws.slice(0, n).filter(w => GIT_CONFIG_ENV.test(w)))
    place.push(...ws.slice(0, n).filter(w => GIT_PLACE_ENV.test(w)))
    return n
  }
  let words = simple.words.slice(peel(simple.words))
  let dir = simple.dir
  let heavy = false
  // The shell expands its own directory in a word before a `-C` moves the command.
  const moved = (w: string) => dir !== simple.dir && ['$PWD', '${PWD}', TOP].some(x => w.startsWith(x))
  const into = (to = '') => { const p = moved(to) ? undefined : target(to, home); dir = p === undefined ? UNKNOWN : at(dir, p) }
  for (;;) {
    const name = base(words[0])
    const args = words.slice(1)
    if (name === 'cd') return []
    if (name === 'env') {
      let k = 0
      for (; k < args.length && (args[k]!.startsWith('-') || ASSIGNMENT.test(args[k]!)); k++) {
        if (args[k] === '-S' || args[k]!.startsWith('--split-string')) break
        if (GIT_CONFIG_ENV.test(args[k]!)) config.push(args[k]!)
        if (GIT_PLACE_ENV.test(args[k]!)) place.push(args[k]!)
        if (args[k] === '-C') into(args[++k])
        else if (args[k] === '-u' || args[k] === '-P') k++
      }
      if (k < args.length && args[k]!.startsWith('-')) break
      words = args.slice(k)
    } else if (LAUNCHERS.has(name)) {
      const { valued, lead: skip } = LAUNCHERS.get(name)!
      let k = 0
      while (k < args.length && args[k]!.startsWith('-')) k += valued.includes(args[k]!) ? 2 : 1
      words = args.slice(k + skip)
    } else if (name === 'xargs') {
      let k = 0
      // The arguments xargs reads are nowhere in the command: they stand at its end, or where the word of -I or -J is.
      let slot: string | undefined
      for (; k < args.length && args[k]!.startsWith('-'); k += XARGS_VALUED.has(args[k]!) ? 2 : 1) {
        const m = /^-[IJ](.*)$/.exec(args[k]!)
        if (m !== null) slot = m[1] || args[k + 1]
      }
      const run = args.slice(k)
      words = run.length === 0 ? [] : slot ? run.map(w => w.replaceAll(slot!, ADDED)) : [...run, ADDED]
    } else if (name === 'heavy.sh' || (SHELLS.has(name) && base(args[0]) === 'heavy.sh')) {
      const dash = words.indexOf('--')
      if (dash === -1) break
      words = words.slice(dash + 1)
      heavy = true
    } else if (SHELLS.has(name)) {
      const text = shellText(name, args)
      if (text === undefined) break
      const inner = commands(text, dir, simple.op, simple.scope, home, simple.assumed).flatMap(s => unwrap(s, home))
      const outputs = (step: Step) => [...step.outputs ?? [], ...simple.outputs]
      return inner.map(step => ({
        ...step, writes: step.writes || simple.writes, ...(outputs(step).length > 0 ? { outputs: outputs(step) } : {}), ...(heavy ? { heavy } : {}),
        ...(config.length > 0 ? { config: [...config, ...step.config ?? []] } : {}),
        ...(place.length > 0 ? { place: [...place, ...step.place ?? []], dir: UNKNOWN } : {}),
      }))
    } else if (name === 'git') {
      const rest: string[] = []
      let k = 0
      for (; k < args.length && args[k]!.startsWith('-'); k++) {
        if (args[k] === '-C') into(args[++k])
        else if (args[k] === '-c' || args[k] === '--config-env') config.push(args[++k] ?? '')
        else if (args[k]!.startsWith('--config-env=')) config.push(args[k]!.slice('--config-env='.length))
        else if (GIT_PLACE.has(args[k]!.split('=')[0]!)) place.push(args[k]!.includes('=') ? args[k]! : `${args[k]}=${args[++k] ?? ''}`)
        else if (!GIT_QUIET.has(args[k]!)) rest.push(args[k]!)
      }
      words = ['git', ...rest, ...args.slice(k)]
      break
    } else break
    words = words.slice(peel(words))
  }
  // git and rm act on the paths they name, so the guard gets those as the shell expands them.
  if (['git', 'rm'].includes(base(words[0]))) words = words.map(w => (moved(w) ? w : placed(w, home) ?? w))
  // A directory with a glob is one only if the disk has it by that name.
  const assumed = dir !== UNKNOWN && (simple.assumed || GLOB.test(dir))
  return words.length === 0 ? [] : [{
    words, dir: place.length > 0 ? UNKNOWN : dir, op: simple.op, writes: simple.writes, scope: simple.scope,
    ...(config.length > 0 ? { config } : {}), ...(place.length > 0 ? { place } : {}),
    ...(assumed && place.length === 0 ? { assumed: true } : {}), ...(simple.outputs.length > 0 ? { outputs: simple.outputs } : {}),
    ...(heavy ? { heavy } : {}),
  }]
}

// `home` is the user's home directory, for `cd ~` and `$HOME`; without it they are directories nobody can tell.
export function steps(command: string, home = ''): Step[] {
  return commands(command, '', '', 0, home).flatMap(s => unwrap(s, home))
}

// The guard is peers.ts, which owns the record of what each session did and every decision: allow, a note
// (the call runs and the agent reads it after the result) or a stop (the reason is the call's error). It
// runs in this process; a failure there is never the tool call's: the call goes on.
let peers: Peers | undefined
const peersOf = ($: EngineInterface) => (peers ??= new Peers(world($)))

// The way on from a stop is the same command prefixed with its key. The guard records every key a step
// assigns; a leading prefix goes before the call, so a user's allow rule such as `Bash(git switch:*)` still matches.
const ACK = /^(?:CC_TUNER_ACK=[0-9a-f]{8} )+/
const ACK_WORD = /^CC_TUNER_ACK=([0-9a-f]{8})$/
const acks = (command: string) => commands(command).flatMap(s => s.words.slice(0, lead(s.words)).flatMap(w => ACK_WORD.exec(w)?.[1] ?? []))

// The command less its leading CC_TUNER_ACK prefix, which the denial asks for ("rerun it prefixed"); an ACK anywhere else
// is the command's own text.
export const unacked = (command: string) => command.replace(ACK, '')
export const leadAcks = (command: string) => (ACK.exec(command)?.[0] ?? '').split(/\s+/).flatMap(w => ACK_WORD.exec(w)?.[1] ?? [])

const noted = <T extends { deny?: string; context?: readonly string[] }>(ran: T, verdict?: Verdict): T =>
  verdict?.decision === 'note' && ran.deny === undefined ? { ...ran, context: [...(ran.context ?? []), verdict.reason ?? ''] } : ran

// A guard that fails never stops the call, but it says so: in the debug log, and once a session in the call's
// own result, so the agent knows nothing is watching its steps. The guard says the same of a checkout or a process
// list it could not read (`inactive` on its verdict). After a failure the guard is left alone for a minute, so the
// calls that follow go on at once instead of failing the same way.
const told = new Set<string | undefined>()
const REST = 60_000
let down = 0
const resting = () => Date.now() < down
// The sentence, the first time a session is to hear it; `after` is the reason it follows, if any.
function inactive(sid: string | undefined, why: string, tell: boolean, after?: string): string | undefined {
  if (!tell || told.has(sid)) return undefined
  told.add(sid)
  return after === undefined ? `cc-tuner: the peers guard is inactive (${why})` : `${after} The peers guard is inactive (${why}).`
}
async function fault($: EngineInterface, err: unknown, tell: boolean): Promise<Verdict | undefined> {
  const why = err instanceof Error ? err.message : String(err)
  down = Date.now() + REST
  await Promise.resolve().then(() => $.ui.log(`cc-tuner: peers guard failed: ${why}`, { to: 'debug' })).catch(() => undefined)
  const said = inactive(await $.session.id().catch(() => undefined), why, tell)
  return said === undefined ? undefined : { decision: 'note', reason: said }
}

async function guard($: EngineInterface, event: Partial<Event> & Pick<Event, 'phase'>): Promise<(Verdict & { line?: string }) | undefined> {
  if (resting()) return undefined
  try {
    const t = Date.now()
    const session_id = await $.session.id()
    const verdict = await peersOf($).check({ session_id, ...event, cwd: event.cwd ?? await $.session.cwd() })
    await Promise.resolve()
      .then(() => $.ui.log(`cc-tuner: peers decided ${verdict.decision} in ${Date.now() - t} ms`, { to: 'debug' }))
      .catch(() => undefined)
    const said = verdict.inactive === undefined || verdict.decision === 'stop' ? undefined : inactive(session_id, verdict.inactive, event.phase === 'before', verdict.reason)
    return said === undefined ? verdict : { ...verdict, decision: 'note', reason: said }
  } catch (err) {
    return fault($, err, event.phase === 'before')
  }
}

async function withPeers<T>($: EngineInterface, f: (p: Peers) => Promise<T>): Promise<T | undefined> {
  if (resting()) return undefined
  try {
    return await f(peersOf($))
  } catch (err) {
    await fault($, err, false)
    return undefined
  }
}

// The plan's text, its checkout and a Run config value read from the plan or the spec it names; undefined when the plan
// cannot be read. nameOf: the directory name of the plan's checkout, undefined when it cannot be read.
const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/'
const nameOf = async ($: EngineInterface, plan: string) => { const top = (await peersOf($).where(dirOf(plan)))?.[0]; return top === undefined ? undefined : base(top) }
async function planConfig($: EngineInterface, plan: string) {
  const text = await $.fs.read(plan).catch(() => undefined)
  const top = (await peersOf($).where(dirOf(plan)))?.[0]
  if (text === undefined || top === undefined) return undefined
  const spec = specOf(text)
  const specText = spec === undefined ? '' : (await $.fs.read(join(top, spec)).catch(() => '')) ?? ''
  return { text, top, get: (key: string) => runConfig(text, key) ?? runConfig(specText, key) }
}

// While this session runs a plan (its run record), a heavy check that heavy.sh does not start is refused, for the main
// loop and every subagent alike: the decision is barriers.ts's. The barrier protects this run's heavy checks, so the lists
// it consults are those of the session's checkout and of every plan's checkout, wherever the command goes; target_test is
// that of the run's plan in the heavy steps' checkout. A list or a plan that cannot be read lets the call run; a record
// that cannot be read is a failure of the guard's.
async function heavyBarrier($: EngineInterface, command: string, parsed: Step[], given: string[]): Promise<string | undefined> {
  const p = peersOf($)
  const plans = await p.runRecord()
  if (plans.length === 0) return undefined
  const cwd = await $.session.cwd()
  const topOf = (dir: string) => p.where(join(cwd, dir)).then(w => w?.[0])
  const checkouts = [...new Set((await Promise.all([cwd, ...plans.map(dirOf)].map(topOf))).filter(t => t !== undefined))].sort()
  const texts = (await Promise.all(checkouts.map(top => $.fs.read(`${top}/${HEAVY_LIST}`).catch(() => undefined)))).filter(t => t !== undefined)
  const list = texts.length === 0 ? undefined : texts.join('\n')
  const found = heavySteps(parsed, list)
  if (found.length === 0) return undefined
  const top = new Set(await Promise.all(found.map(s => (s.dir === UNKNOWN ? undefined : topOf(s.dir)))))
  const configs = top.size === 1 ? await Promise.all(plans.map(plan => planConfig($, plan))) : []
  const target = configs.find(c => c !== undefined && top.has(c.top))?.get('target_test')
  const root = (() => { try { return $.plugin.root } catch { return undefined } })()
  return heavyDenial(command, parsed, list, checkouts, target, given, `${root ?? '${CLAUDE_PLUGIN_ROOT}'}/scripts/heavy.sh`)
}

// While this session runs a plan, a slice task completes only on Evidence from this branch: the decision is barriers.ts's,
// from the task's subject (TaskGet, or the subject the same call sets), the plan, and the branch's commits. Of a shared
// task's plans the one planOf picks, by the slice heading the task is named after, is checked; an unreadable plan of the
// record still counts toward several plans and is never matched. A task that cannot be read, or one named after no single
// plan's slice heading, lets the call run.
async function closeBarrier($: EngineInterface, taskId: string, subject: string | undefined): Promise<string | undefined> {
  const entries = await runPlans($)
  if (entries.length === 0) return undefined
  const named = subject ?? await $.tool.call({ tool: 'TaskGet', taskId }).then(r => (r.deny === undefined && r.isError !== true ? r.result.task?.subject : undefined), () => undefined)
  if (named === undefined || sliceOf(named) === undefined) return undefined
  const chosen = planOf(named, entries)
  const config = chosen?.config
  if (chosen === undefined || config === undefined) return undefined
  const { plan } = chosen
  const target = config.get('target')
  if (target === undefined) return undefined
  const git = (...args: string[]) => $.process.run(['git', '-C', config.top, ...args], { timeoutMs: 5000 })
  const fork = (await git('merge-base', 'HEAD', target)).stdout.trim()
  if (fork === '') return undefined
  const branch = (await git('rev-list', `${fork}..HEAD`)).stdout.split('\n').filter(Boolean)
  const local = (await git('ls-files', '--error-unmatch', plan)).exitCode !== 0
  const worktrees = local
    ? [config.top, ...(await git('worktree', 'list', '--porcelain')).stdout.split('\n').flatMap(l => (l.startsWith('worktree ') ? [l.slice('worktree '.length)] : []))]
    : undefined
  return closeDenial(named, config.text, branch, worktrees)
}

const SLICE_UNIT = 'cc-tuner:slice-unit'
const SOLO = 'solo:'
const soloNote = (slices: string[]) => `cc-tuner: ${slices.map(s => `"${s}"`).join(', ')} ran with no other agent beside it. Do the next such slice yourself ` +
  `(Delegating a slice in /cc-tuner:run), or start the description with \`${SOLO} <why>\` to delegate anyway.`

// The agents the main loop started that still run. `slice` names a slice-unit of a run; `beside` is set once another agent
// overlapped it. Overlap is read from lifetimes, not from the model's response:
// under Code Mode a response shows only the script that makes the Agent calls, and a background call returns at launch.
type Tracked = { id?: string; slice?: string; run: number; beside: boolean; workflow: boolean }
const running = new Set<Tracked>()
// How each agent's last turn ended, by id: an agent can end before its spawn has answered with that id.
const endings = new Map<string, boolean>()
// Slices that ended alone, until a tool result of the model's carries the note.
let solos: { slice: string; run: number }[] = []
// Bumped by each release of the run: a note belongs to the run its slice was dispatched in, whenever the release lands.
let generation = 0

// Ends the agents that stopped running and queues those that ran alone. The list also shows loops no agent.spawn announced
// (a forked skill), so any two main-loop agents it lists as running overlap; it is read whenever an agent's loop starts or ends. A workflow's agents are not listed: theirs
// ends with their own turn.complete.
async function settle($: EngineInterface) {
  // Only agents known before the list is read: one that got its id meanwhile is not in it, and is not over.
  const known = [...running].filter(a => a.id !== undefined)
  if (known.length === 0) return
  try {
    const listed = await $.agent.list()
    const status = new Map(listed.map(a => [a.id, a.status] as const))
    const active = listed.filter(a => a.parentId === undefined && ACTIVE.has(a.status)).map(a => a.id)
    for (const agent of known) {
      if (!running.has(agent)) continue
      const id = agent.id ?? ''
      if (active.some(other => other !== id) && active.includes(id)) agent.beside = true
      const now = status.get(id)
      const clean = endings.get(id)
      if (agent.workflow ? clean === undefined : now !== undefined && ACTIVE.has(now)) continue
      running.delete(agent)
      endings.delete(id)
      // Ran to an answer: a turn.complete said so (a foreground agent has left the list by then), or the list does.
      const finished = now === undefined ? clean === true : now === 'completed' && clean !== false
      if (finished && !agent.beside && agent.slice !== undefined) solos.push({ slice: agent.slice, run: agent.run })
    }
  } catch (error) {
    $.ui.log(`cc-tuner: could not list subagents: ${String(error)}`, { to: 'debug' })
  }
}

const TOOLS = [
  { name: 'peers_report', description: 'Lists the live Claude sessions of a repository and its product: branch, claims, edited paths, and merge conflicts with HEAD.', inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'A directory in the repository; the cwd by default.' } } } },
  { name: 'peers_claim', description: 'Publishes the open Owned paths of a plan as this session\'s claim and adds the plan to the run record, which keeps the heavy-command and slice-close barriers on until peers_release {run: true}; then reports peers and their overlap with it.', inputSchema: { type: 'object', properties: { plan: { type: 'string', description: 'The plan file, relative to the cwd.' } }, required: ['plan'] } },
  { name: 'peers_release', description: 'Releases a resource lease this session holds (key), or with run: true ends the run record that keeps the heavy-command and slice-close barriers on.', inputSchema: { type: 'object', properties: { key: { type: 'string', description: 'The resource lease to release.' }, run: { type: 'boolean', description: 'End this session\'s run record instead.' } } } },
]

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await Promise.all(TOOLS.map(tool => $.tool.register(tool)))
    return next(e)
  })

  // The start line rides the first prompt of each session, clear and resume: a `classic.SessionStart` hook
  // never reaches the model where the built-in security default sits outermost (managed settings, Team and
  // Enterprise organizations), which passes classic events past a user-installed plugin. The line goes into
  // the prompt's `context`, which the model reads beside the prompt and the user never sees. A slash command
  // carries it too: a session that opens with one would otherwise not hear of its peers until its second prompt.
  on('prompt.submit', async ($, e, next) => {
    const session_id = await $.session.id()
    if (session_id === announced) return next(e)
    announced = session_id
    const line = (await guard($, { phase: 'start', session_id, cwd: await $.session.cwd() }))?.line
    return next(line ? { ...e, context: [...(e.context ?? []), line] } : e)
  })

  on('tool.call', { tool: ['mcp__cc-tuner__peers_report', 'mcp__cc-tuner__peers_claim', 'mcp__cc-tuner__peers_release'] }, async ($, e) => {
    const [p, cwd] = [peersOf($), await $.session.cwd()]
    if (e.tool === 'mcp__cc-tuner__peers_release') {
      if (e.run !== true) return { result: await p.release(String(e.key ?? '')) }
      generation++
      const result = await p.endRun()
      await showProgress($)
      return { result }
    }
    if (e.tool === 'mcp__cc-tuner__peers_claim') {
      const result = await p.claim(cwd, await $.session.id(), String(e.plan ?? ''))
      await showProgress($)
      return { result }
    }
    return { result: await p.report(typeof e.path === 'string' && e.path !== '' ? join(cwd, e.path) : cwd) }
  })

  // Another MCP server's tool may belong to an exclusive resource: one session at a time uses it.
  on('tool.call', { tool: /^mcp__(?!cc-tuner__)/ }, async ($, e, next) => {
    const verdict = resting() ? undefined : await peersOf($).lease(e.tool, await $.session.cwd(), await $.session.id()).catch(err => fault($, err, true))
    if (verdict?.decision === 'stop') return { deny: verdict.reason ?? 'cc-tuner: stopped' }
    return noted(await next(e), verdict)
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const command = e.command.replace(ACK, '')
    const leak = secretLeak(command)
    if (leak !== undefined) return { deny: leak }
    const home = (await $.env.get('HOME').catch(() => undefined)) ?? ''
    const parsed = steps(command, home)
    // The barrier reads the session's record first, so a failure there is the guard's: said once, then left alone.
    let faulted: Verdict | undefined
    const heavy = resting() ? undefined : await heavyBarrier($, unacked(e.command), parsed, leadAcks(e.command)).catch(async (err: unknown) => { faulted = await fault($, err, true); return undefined })
    if (heavy !== undefined) return { deny: heavy }
    // The command can move the shell: its directories are read from the cwd it started in, before and after.
    const cwd = await $.session.cwd().catch(() => undefined)
    const before = faulted ?? await guard($, { phase: 'before', tool: 'Bash', cwd, steps: parsed, acks: acks(e.command) })
    if (before?.decision === 'stop') return { deny: before.reason ?? 'cc-tuner: stopped' }
    const ran = await next(command === e.command ? e : { ...e, command })
    await guard($, { phase: 'after', tool: 'Bash', cwd, steps: parsed, seen: before?.seen, ok: ran.deny === undefined })
    if (ran.deny === undefined && ran.isError !== true && ran.result.backgroundTaskId) {
      const id = ran.result.backgroundTaskId
      started.add(id)
      await withPeers($, async p => p.started(parsed, cwd ?? await $.session.cwd(), await $.session.id(), id))
    }
    return noted(ran, before)
  })

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    if (e.status !== 'completed' || resting()) {
      const ran = await next(e)
      await showProgress($)
      return ran
    }
    const deny = await closeBarrier($, String(e.taskId), e.subject).catch(async (err: unknown) => { await fault($, err, false); return undefined })
    if (deny !== undefined) return { deny }
    const ran = await next(e)
    await showProgress($)
    return ran
  })

  on('tool.call', { tool: ['Edit', 'Write', 'NotebookEdit'] }, async ($, e, next) => {
    const path = 'file_path' in e ? e.file_path : e.notebook_path
    const before = await guard($, { phase: 'before', tool: e.tool, path })
    const ran = await next(e)
    if (ran.deny === undefined && ran.isError !== true) await guard($, { phase: 'after', tool: e.tool, path })
    return noted(ran, before)
  })

  on('tool.call', { tool: 'TaskStop' }, async ($, e, next) => {
    const deny = await withPeers($, p => p.taskStop(String(e.task_id)))
    if (deny !== undefined) return { deny }
    const ran = await next(e)
    if (ran.deny === undefined && ran.isError !== true) {
      started.delete(ran.result.task_id)
      await withPeers($, p => p.unkeep(ran.result.task_id))
    }
    return ran
  })

  // Registered after the handlers that may refuse a call, so a refused call never reaches it. A call of any tool, Read and
  // MCP included, shows the session is in use: it stays awake for the guard.
  on('tool.call', async ($, e, next) => {
    await withPeers($, p => p.alive())
    const ran = await next(e)
    // The model's own calls only, a script's included: this plugin's own $.tool.call reaches here too, and its result is
    // read by code. Only notes of the current run: a release bumps the generation. No await between the check and the reply.
    if (e.agentId !== undefined || next.origin.plugin !== 'engine' || ran.deny !== undefined || solos.length === 0) return ran
    const slices = solos.filter(s => s.run === generation).map(s => s.slice)
    solos = []
    if (slices.length === 0) return ran
    return { ...ran, context: [...(ran.context ?? []), soloNote(slices)] }
  })

  on('agent.spawn', async ($, e, next) => {
    // An agent's own subagents are part of its work, so only the main loop's agents count as beside one another. A resumed
    // agent is one already tracked, or one this module never saw.
    const top = e.parentAgentId === undefined && e.resume === undefined
    const agent: Tracked = { run: generation, beside: false, workflow: e.workflow !== undefined }
    if (top) {
      if (e.subagentType === SLICE_UNIT && e.isTeammate === undefined && e.workflow === undefined
          && !e.description.trimStart().startsWith(SOLO) && !resting()) {
        // Advice only: a record that cannot be read costs the note, not the guard.
        const run = await peersOf($).runRecord().catch((error: unknown) => {
          $.ui.log(`cc-tuner: could not read the run record for a slice-unit: ${String(error)}`, { to: 'debug' })
          return []
        })
        if (run.length > 0) agent.slice = e.description
      }
      await settle($)
      // Marked at once, before the spawn answers: an agent that ends meanwhile has still had this one beside it. A spawn
      // refused after this costs the others their note, never a wrong one.
      for (const other of running) { other.beside = true; agent.beside = true }
      running.add(agent)
    }
    try {
      const spawned = await next(e)
      if (spawned.deny === undefined && spawned.agentId) {
        agent.id = spawned.agentId
        models.set(spawned.agentId, family(spawned.model))
        await showModels($)
        // Its first turn may have started before the id was known; the list shows what runs beside it now.
        if (top) await settle($)
      }
      return spawned
    } finally {
      if (agent.id === undefined) running.delete(agent)
    }
  })

  // A loop starting is when the list can show it beside a unit: a forked skill raises no agent.spawn.
  on('turn.start', async ($, e, next) => {
    const turn = await next(e)
    if (e.agentId !== undefined) await settle($)
    return turn
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined) {
      // An agent that ends in an error or an interruption did not run its slice: it is no candidate for the note.
      if (running.size > 0) endings.set(e.agentId, e.reason === 'answer')
      await settle($)
    }
    if (models.size > 0) await showModels($)
    return done
  })

  on('session.end', async ($, e, next) => {
    // A new conversation in this process, or a sign-out, ends the run; an exit leaves it in the record for a resume to adopt.
    if (e.reason === 'clear' || e.reason === 'resume' || e.reason === 'logout') {
      running.clear()
      endings.clear()
      solos = []
      generation++
      await peersOf($).endRun().catch(() => undefined)
      await showProgress($)
    }
    if (e.reason === 'clear') {
      const kept = await withPeers($, p => p.kept())
      const ids = [...started].filter(id => !kept?.includes(id))
      const results = await Promise.allSettled(ids.map(task_id => $.tool.call({ tool: 'TaskStop', task_id })))
      // Only confirmed stops leave the set: an id whose stop failed stays for the next /clear (exit
      // still stops it; a task that already ended can answer with an error, harmless to retry), and
      // a task started while the stops were awaited was never in the snapshot and stays too.
      const unstopped: string[] = []
      ids.forEach((id, i) => {
        const r = results[i]
        if (r?.status === 'fulfilled' && r.value.deny === undefined && r.value.isError !== true) started.delete(id)
        else unstopped.push(id)
      })
      if (unstopped.length > 0) {
        $.ui.log(`cc-tuner: /clear could not confirm stopping ${unstopped.join(', ')}; retrying next /clear`, { to: 'debug' })
      }
    }
    return next(e)
  })
}
