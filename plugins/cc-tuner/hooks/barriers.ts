import { crc32, planSlices, unfenced, type Step } from './peers'

// Decisions of the run's barriers, apart from the engine: register.ts reads the files and the session's run record
// and hands them here.

// The heavy-command list of a repository: one command prefix per line, `#` starting a comment.
export const HEAVY_LIST = '.claude/cc-tuner/heavy-commands'

export function heavyEntries(text: string): string[][] {
  return text.split('\n').map(line => line.replace(/#.*/, '').trim().split(/\s+/).filter(Boolean)).filter(words => words.length > 0)
}

// A step is heavy when it is an entry of the run's lists plus only flags (redirects and pipes are not words of a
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

export const heavySteps = (steps: readonly Step[], list: string | undefined) => steps.filter(s => heavy(s, list))

// The command text an ACK key covers: its CC_TUNER_ACK prefixes stripped, its whitespace normalized.
const acked = (command: string) => command.replace(/(^|\s)CC_TUNER_ACK=[0-9a-f]{8}(?=\s|$)/g, ' ').trim().split(/\s+/).join(' ')

// Why the command may not run while this session holds a run record, or undefined. `list` holds the lists of the checkouts
// the run consults (`checkouts`), joined, or undefined when none could be read; `targetTest` the focused check of the plan in
// the heavy steps' checkout; `acks` the keys the command was prefixed with. The key covers the command text and the
// consulted checkouts, so it lets exactly this command through in this run and nowhere else.
export function heavyDenial(command: string, steps: readonly Step[], list: string | undefined, checkouts: readonly string[],
  targetTest: string | undefined, acks: readonly string[], heavySh: string): string | undefined {
  const found = heavySteps(steps, list)
  if (found.length === 0) return undefined
  const key = crc32(['heavy', acked(command), ...checkouts].join('\n'))
  if (acks.includes(key)) return undefined
  const heavyCommand = found[0]!.words.join(' ')
  const focused = targetTest === undefined
    ? 'Run a focused command instead: name the test file, node id or VAR=value it checks.'
    : `Run the plan's focused check instead: \`${targetTest}\`.`
  return `cc-tuner: \`${heavyCommand}\` is a heavy check (${HEAVY_LIST}), and this session is running a plan, where a heavy check runs ` +
    `once per candidate through the machine's slots. ${focused} When the heavy check is due, run it as ` +
    `\`bash ${heavySh} --weight 1 --label "<repo>: <what>" -- ${heavyCommand}\`. If it must run as written now, rerun it prefixed CC_TUNER_ACK=${key}.`
}

// The slice a task stands for: run names each slice task `Slice <n> — <title>`, with any separator plan-lint accepts in a
// slice heading, and in a shared task `Slice <n> — [<repo>] <title>`, <repo> being the directory name of the slice's checkout.
const SLICE_TASK = /^Slice[ \t]+(\d+)[ \t]+(?:-|—|–|:)[ \t]*(\S.*)$/
export const sliceOf = (subject: string) => { const n = SLICE_TASK.exec(subject)?.[1]; return n === undefined ? undefined : Number(n) }

// Whether a slice task is named after a slice heading of the plan, number and title; in a run of several plans the title
// leads with `[<repo>]`, the plan's checkout directory name.
const named = (subject: string, plan: { name: string; text: string }, several: boolean) => {
  const m = SLICE_TASK.exec(subject)
  return m !== null && planSlices(plan.text).some(s => `${s.n}` === m[1] && `${several ? `[${plan.name}] ` : ''}${s.title}` === m[2]!.trim())
}

// Of the plans a run works, each with its checkout's directory name, the one a slice task answers to: the only plan with a
// slice heading the task is named after. None or several pick none: another plan's evidence never decides.
export function planOf<T extends { name: string; text: string }>(subject: string, plans: readonly T[]): T | undefined {
  const found = plans.filter(p => named(subject, p, plans.length > 1))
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
  const running = tasks?.filter(t => t.status === 'in_progress' && plans.some(p => named(t.subject, p, plans.length > 1))).length ?? 0
  return `plan ${ticked}/${slices.length}${running > 0 ? ` · ${running} in progress` : ''}`
}
