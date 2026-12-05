import { crc32, planSlices, unfenced, type Step } from './peers'

// Decisions of the run's barriers, apart from the engine: register.ts reads the files and the session's run record
// and hands them here.

// The heavy-command list of a repository: one command prefix per line, `#` starting a comment.
export const HEAVY_LIST = '.claude/cc-tuner/heavy-commands'

export function heavyEntries(text: string): string[][] {
  return text.split('\n').map(line => line.replace(/#.*/, '').trim().split(/\s+/).filter(Boolean)).filter(words => words.length > 0)
}

// A step is heavy when it is an entry of its checkout's list plus only flags (redirects and pipes are not words of a
// step): a positional argument, a node id or a VAR=value names what to run and makes it focused. A step heavy.sh
// starts already runs in a slot.
// A number after a flag is the flag's value (`-n 4`, `--maxfail 1`), not a selection.
const flagsOnly = (words: readonly string[]) => words.every((w, i) => w.startsWith('-') || (/^\d+$/.test(w) && i > 0 && words[i - 1]!.startsWith('-')))
function heavy(step: Step, list: string | undefined): boolean {
  if (list === undefined || step.heavy === true) return false
  return heavyEntries(list).some(entry => entry.length <= step.words.length && entry.every((w, i) => step.words[i] === w)
    && flagsOnly(step.words.slice(entry.length)))
}

// A value of a spec's Run config, or undefined.
export function runConfig(text: string, key: string): string | undefined {
  const lines = text.split('\n')
  const at = lines.findIndex(l => /^## Run config\s*$/.test(l))
  if (at === -1) return undefined
  for (const line of lines.slice(at + 1)) {
    if (line.startsWith('## ')) break
    if (line.startsWith(`${key}:`)) return line.slice(key.length + 1).trim() || undefined
  }
  return undefined
}

// The spec a plan names in its `**Spec:**` header, relative to the checkout: the whole trimmed value, a leading `./` dropped,
// as plan-lint reads it.
export function specOf(plan: string): string | undefined {
  const line = unfenced(plan).find(l => l.startsWith('**Spec:**'))
  return line?.slice('**Spec:**'.length).trim().replace(/^(\.\/)+/, '') || undefined
}

export const heavySteps = (steps: readonly Step[], lists: readonly (string | undefined)[]) => steps.filter((s, i) => heavy(s, lists[i]))

// Why the command may not run while this session holds a run record, or undefined. Each step's `dir` is the directory it
// runs in, resolved; `lists` holds the list text of each step's checkout (undefined when there is none or it could not be
// read) and `tops` that checkout; `targetTest` the focused check of the plan in the heavy steps' checkout; `acks` the keys
// the command was prefixed with. The key covers the heavy steps, each with its checkout and the directory it runs in, so it
// lets exactly this command through there and nowhere else.
export function heavyDenial(steps: readonly Step[], lists: readonly (string | undefined)[], tops: readonly (string | undefined)[],
  targetTest: string | undefined, acks: readonly string[], heavySh: string): string | undefined {
  const at = steps.flatMap((s, i) => (heavy(s, lists[i]) ? [i] : []))
  if (at.length === 0) return undefined
  const found = at.map(i => steps[i]!)
  const key = crc32(['heavy', ...at.map(i => [tops[i] ?? '', steps[i]!.dir, ...steps[i]!.words].join('\0'))].join('\n'))
  if (acks.includes(key)) return undefined
  const command = found[0]!.words.join(' ')
  const focused = targetTest === undefined
    ? 'Run a focused command instead: name the test file, node id or VAR=value it checks.'
    : `Run the plan's focused check instead: \`${targetTest}\`.`
  return `cc-tuner: \`${command}\` is a heavy check (${HEAVY_LIST}), and this session is running a plan, where a heavy check runs ` +
    `once per candidate through the machine's slots. ${focused} When the heavy check is due, run it as ` +
    `\`bash ${heavySh} --weight 1 --label "<repo>: <what>" -- ${command}\`. If it must run as written now, rerun it prefixed CC_TUNER_ACK=${key}.`
}

// The slice a task stands for: run names each slice task `Slice <n> — <title>`, with any separator plan-lint accepts in a
// slice heading, and in a shared task `Slice <n> — [<repo>] <title>`, <repo> being the directory name of the slice's checkout.
const SLICE_TASK = /^Slice[ \t]+(\d+)[ \t]+(?:-|—|–|:)[ \t]*(\S.*)$/
export const sliceOf = (subject: string) => { const n = SLICE_TASK.exec(subject)?.[1]; return n === undefined ? undefined : Number(n) }

// The `[<repo>]` that leads a slice task's title, read only in a run of several plans: with one plan the whole text after
// the separator is the title.
const qualifier = (subject: string, plans: number) => (plans > 1 ? /^\[([^\]]+)\]/.exec(SLICE_TASK.exec(subject)?.[2] ?? '')?.[1] : undefined)

// Of the plans a run works, each with its checkout's directory name, the one a slice task answers to: the plan its
// bracketed qualifier names, else the only plan with that slice. A qualifier that names no plan or several, a named plan
// without the slice, or a slice several plans have and no qualifier picks none: another plan's evidence never decides.
export function planOf<T extends { name: string; text: string }>(subject: string, plans: readonly T[]): T | undefined {
  const n = sliceOf(subject)
  if (n === undefined) return undefined
  const repo = qualifier(subject, plans.length)
  const named = repo === undefined ? plans : plans.filter(p => p.name === repo)
  if (repo !== undefined && named.length !== 1) return undefined
  const found = named.filter(p => evidenceOf(p.text, n) !== undefined)
  return found.length === 1 ? found[0] : undefined
}

// The `@ <where>` of every Evidence line under slice n, or undefined when the plan has no such slice: everything after the
// line's last ` @ `, so a worktree path with spaces is read whole; whether it is a SHA is closeDenial's question.
export function evidenceOf(plan: string, n: number): string[] | undefined {
  const slice = planSlices(plan).find(s => s.n === n)
  if (slice === undefined) return undefined
  return slice.lines.flatMap(l => /^[ \t]*Evidence:.*[ \t]@[ \t]+(\S(?:.*\S)?)[ \t]*$/.exec(l)?.[1] ?? [])
}

// A SHA-1 or SHA-256 object name, whole or abbreviated, matched as a prefix of a listed commit.
const SHA = /^[0-9a-f]{7,64}$/

// Why the task may not complete, or undefined. `branch`: the commits of merge-base(HEAD, target)..HEAD in the plan's
// checkout; `worktrees`: when the plan is not tracked (a --local-only run), the plan's checkout and its git worktrees, one of
// which Evidence may name by its absolute path instead of a SHA; undefined for a tracked plan.
const bare = (path: string) => path.replace(/\/+$/, '') || '/'
export function closeDenial(subject: string, plan: string, branch: readonly string[], worktrees: readonly string[] | undefined): string | undefined {
  const n = sliceOf(subject)
  if (n === undefined) return undefined
  const at = evidenceOf(plan, n)
  if (at === undefined) return undefined
  if (at.length === 0) {
    return `cc-tuner: slice ${n} has no Evidence line. Record the deciding check under the slice first: ` +
      '`Evidence: <command> → <the deciding output line> @ <sha>`, with the SHA of the integrated result.'
  }
  const tree = (w: string) => w.startsWith('/') && worktrees?.some(t => bare(t) === bare(w)) === true
  if (at.some(w => (SHA.test(w) ? branch.some(c => c.startsWith(w)) : tree(w)))) return undefined
  const where = worktrees === undefined ? 'a commit of this branch (merge-base..HEAD)'
    : 'a commit of this branch (merge-base..HEAD), nor the absolute path of the plan\'s checkout or one of its worktrees'
  return `cc-tuner: slice ${n}'s Evidence names ${at.join(', ')}, which is not ${where}. ` +
    'Re-run the deciding check on the integrated result and record that SHA.'
}

// What the status line says of the plans a run works (one per checkout of a shared task, each with its checkout's directory
// name): the slices whose criteria are all ticked over all slices, and the tasks in progress whose subject is the task name
// of one of those slices, number and title (and `[<repo>]` in a run of several plans), when the task list could be read;
// empty without slices. A task left over from an older plan with the same number does not count.
export function progressOf(plans: readonly { name: string; text: string }[], tasks: readonly { subject: string; status: string }[] | undefined): string {
  const slices = plans.flatMap(p => planSlices(p.text))
  if (slices.length === 0) return ''
  const ticked = slices.filter(s => s.total > 0 && s.done === s.total).length
  const names = new Set(plans.flatMap(p => planSlices(p.text).map(s => `${s.n}\0${plans.length > 1 ? `[${p.name}] ` : ''}${s.title}`)))
  const named = (subject: string) => { const m = SLICE_TASK.exec(subject); return m !== null && names.has(`${m[1]}\0${m[2]!.trim()}`) }
  const running = tasks?.filter(t => t.status === 'in_progress' && named(t.subject)).length ?? 0
  return `plan ${ticked}/${slices.length}${running > 0 ? ` · ${running} in progress` : ''}`
}
