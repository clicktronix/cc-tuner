import type { AgentSpawnInput, AgentStatus, On, Settings } from 'claude-code'
import { expect, mock, test, type Engine } from 'claude-code/testing'
import { closeDenial, evidenceOf, heavyDenial, heavyEntries, heavySteps, planOf, progressOf, runConfig, sliceOf, specOf } from './barriers'
import { UNKNOWN } from './peers'
import { leadAcks, steps, unacked } from './register'
import { HEAVY_CASES } from '../tests/fixtures/heavy-cases'

const END = { sessionId: 's1', resume: { id: 's1' } }

// Stubs Bash (every command comes back with the given background task id, if any), records each
// TaskStop, and lets session.end through.
function stub(on: On, backgroundTaskId?: (command: string) => string | undefined) {
  const stopped: string[] = []
  on('tool.call', { tool: 'Bash' }, (_, e) => ({
    result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: backgroundTaskId?.(e.command) },
  }))
  on('tool.call', { tool: 'TaskStop' }, (_, e) => {
    stopped.push(String(e.task_id))
    return { result: { message: 'stopped', task_id: String(e.task_id), task_type: 'bash' } }
  })
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  return stopped
}

test('a /clear stops the background tasks Bash started', async ($, on) => {
  const stopped = stub(on, command => command)

  await $.tool.call({ tool: 'Bash', command: 'b1', run_in_background: true })
  await $.tool.call({ tool: 'Bash', command: 'b2', run_in_background: true })
  await $.session.end({ ...END, reason: 'clear' })
  expect(stopped.sort()).toEqual(['b1', 'b2'])

  // The ids were spent: a second /clear stops nothing again.
  await $.session.end({ ...END, reason: 'clear' })
  expect(stopped.length).toBe(2)
})

test('a task the agent stopped itself is not stopped again', async ($, on) => {
  const stopped = stub(on, command => command)

  await $.tool.call({ tool: 'Bash', command: 'b1', run_in_background: true })
  await $.tool.call({ tool: 'Bash', command: 'b2', run_in_background: true })
  await $.tool.call({ tool: 'TaskStop', task_id: 'b1' })
  await $.session.end({ ...END, reason: 'clear' })
  // b1 appears once (the agent's own stop); the /clear stops only b2.
  expect(stopped).toEqual(['b1', 'b2'])
})

test('exit leaves stopping to Claude Code', async ($, on) => {
  const stopped = stub(on, () => 'b3')

  await $.tool.call({ tool: 'Bash', command: 'b3', run_in_background: true })
  await $.session.end({ ...END, reason: 'prompt_input_exit' })
  expect(stopped).toEqual([])
})

// Stubs Bash and records every command that got past the guard.
function reached(on: On) {
  const ran: string[] = []
  on('tool.call', { tool: 'Bash' }, (_, e) => {
    ran.push(e.command)
    return { result: { stdout: '', stderr: '', interrupted: false } }
  })
  return ran
}

test('a variable dump is refused however the shell spells it', async ($, on) => {
  const ran = reached(on)
  const dumps = [
    'env', 'printenv', 'set', ' export ', 'export -p', 'declare -x', 'typeset',
    'cd app && env', 'env | grep TOKEN', 'env | cut -d= -f1',
    'env # inspect configured variables', 'printenv 2>/dev/null', 'env -i FOO=1', 'env -u HOME', 'env FOO=1',
    'FOO=1 env', 'command env', 'command -- env', 'exec -a sh env', '(env)', 'echo "$(printenv)"', 'x=`env`', 'true;\\\nenv',
    'cat <<EOF\n$(env)\nEOF', 'cat <<EOF\n`env`\nEOF', 'cat <<EOF\n$(\nenv\n)\nEOF', 'cat <<< "$(env)"', 'cat <<< `env`',
    `printf '%s\\n' "$(printf ')'; env)"`, 'echo "x$(echo "$(env)")"', 'echo `echo \\`env\\``',
    'command -p env', 'command -v env; env', 'command -v "$(env)"',
    "cat <<$(printf EOF)\n\n'$(env)'\n$(printf EOF)", 'cat <<$(printf EOF)\n$(env)\n$(printf EOF)',
    "cat <<$(printf EOF>/dev/null)\n\n'$(env)'\n$(printf EOF>/dev/null)",
  ]

  for (const command of dumps) {
    const { deny } = await $.tool.call({ tool: 'Bash', command })
    expect(deny).toContain("awk 'BEGIN { for (k in ENVIRON) print k }'")
  }
  expect(ran).toEqual([])
})

test('commands that only name variables, set them, or quote the word pass', async ($, on) => {
  const ran = reached(on)
  const allowed = [
    'env FOO=1 cmd', 'env -u HOME cmd', 'printenv HOME', 'printenv NAME | wc -c', 'set -euo pipefail', 'export FOO=1',
    "awk 'BEGIN { for (k in ENVIRON) print k }'", "printf '%s\\n' 'a; env; b'", 'echo "env"', 'git log --grep=env',
    "cat <<'EOF' > notes.md\nrun env first\nset\nEOF", 'cat <<-EOF\n\tenv\n\tEOF\necho done',
    'cat <<EOF\n\\$(env) and \\`env\\`\nEOF', `printf '%s\\n' "$(printf ')')"`, 'echo "\\$(env)"', 'cat <<< "env"',
    'command -v env', 'command -V printenv', 'command -pv env', 'cat <<$(env)\nhello\n$(env)',
    'cat <<"$(env)"\n$(env) stays text\n$(env)', 'cat <<$(cat</dev/null;env)\nhello\n$(cat</dev/null;env)',
  ]

  for (const command of allowed) {
    const { deny } = await $.tool.call({ tool: 'Bash', command })
    expect(deny).toBeUndefined()
  }
  expect(ran).toEqual(allowed)
})

test('printing a .env file is refused, its template is not', async ($, on) => {
  const ran = reached(on)

  for (const command of ['cat .env', 'head -n 5 apps/web/.env.local', "tail '.env.production'", 'cat .env*', 'cat .env 2>/dev/null # peek', 'cat < .env', '< .env cat', 'echo "$(< .env)"', 'cat "$(echo x)" .env']) {
    const { deny } = await $.tool.call({ tool: 'Bash', command })
    expect(deny).toContain("grep -c '^NAME=' ")
    expect(deny).not.toContain('cut -d=')
  }
  const allowed = ['cat .env.example', 'cat src/environment.ts', "echo 'cat .env'"]
  for (const command of allowed) await $.tool.call({ tool: 'Bash', command })
  expect(ran).toEqual(allowed)
})

test('a dump or a .env read whose output does not reach the transcript passes, and one behind a shell is read as the command it runs', async ($, on) => {
  const ran = reached(on)
  // Sent to a file, or piped into a command that prints none of it.
  const quiet = ['env > /dev/null', 'env > vars.txt', 'env >> vars.txt', 'printenv &> all.txt', 'env 1>/dev/null', 'env | wc -l', 'env | grep -c TOKEN',
    'env | grep -q ^CI=', 'printenv | grep -qc X', 'if env | grep -q CI; then echo ci; fi', 'env -0 | wc -c', 'export -p | grep --count KEY', '(env) | wc -l',
    'echo $(env | wc -l)', 'cat .env > /dev/null', 'cat .env >> .env.backup', 'cat .env | wc -l', 'cat < .env > copy', 'cat .env | grep -c ^KEY=',
    "bash -c 'env | wc -l'", "sh -c 'cat .env' > /dev/null", 'cat .env.schema', 'cat docs/.env.md', 'head -5 app/.env.local.md',
    'env FOO=1 node app.js', 'env FOO=1 cat .env.example', 'env -i PATH=/bin true', 'env -i', 'env --ignore-environment', 'env -']
  for (const command of quiet) expect((await $.tool.call({ tool: 'Bash', command })).deny, command).toBeUndefined()
  expect(ran).toEqual(quiet)
  // Still printed: only stderr is sent away, the reader of the pipe prints what it reads, a capture is printed later,
  // or a shell runs the same command.
  const loud = ['env 2>/dev/null', 'env 2> err.txt', 'env | grep TOKEN', 'env | grep -v X', 'env | sort | wc -l', 'env | tee vars.txt', 'env > /dev/null; env',
    'env | wc -l; printenv', 'x=$(printenv); echo ${#x}', 'echo "$(env)" | wc -l', 'cat .env 2>/dev/null', 'cat .env | tee copy', 'cat .env | cut -d= -f1',
    'bash -c "cat .env"', 'sh -c env', "bash -lc 'printenv'", 'zsh -c "head -3 .env.local"', '/bin/bash -c env', "bash -c 'bash -c env'", '/usr/bin/env',
    'cat .env.production', 'cat .env.example.local', 'env FOO=1 cat .env', 'env -u X env', 'env A=1 env B=2 printenv']
  for (const command of loud) expect((await $.tool.call({ tool: 'Bash', command })).deny, command).toContain('into the transcript')
  expect(ran, 'none of them ran').toEqual(quiet)
})

test('a foreground command records nothing', async ($, on) => {
  const stopped = stub(on)

  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.session.end({ ...END, reason: 'clear' })
  expect(stopped).toEqual([])
})

test('a task whose stop failed is kept and retried on the next /clear', async ($, on) => {
  const attempts: string[] = []
  let failing = true
  on('tool.call', { tool: 'Bash' }, () => ({
    result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b9' },
  }))
  on('tool.call', { tool: 'TaskStop' }, (_, e) => {
    attempts.push(String(e.task_id))
    if (failing) throw new Error('injected TaskStop failure')
    return { result: { message: 'stopped', task_id: String(e.task_id), task_type: 'bash' } }
  })
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))

  await $.tool.call({ tool: 'Bash', command: 'b9', run_in_background: true })
  await $.session.end({ ...END, reason: 'clear' })
  failing = false
  await $.session.end({ ...END, reason: 'clear' })
  await $.session.end({ ...END, reason: 'clear' })
  // Tried on the first /clear, retried on the second, and spent once it stopped.
  expect(attempts).toEqual(['b9', 'b9'])
})

test('a task started while a /clear awaits its stops is kept for the next /clear', async ($, on) => {
  const stopped: string[] = []
  let stopping = () => {}
  let release = () => {}
  const stopStarted = new Promise<void>(resolve => { stopping = resolve })
  const stopReleased = new Promise<void>(resolve => { release = resolve })
  on('tool.call', { tool: 'Bash' }, (_, e) => ({
    result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: e.command },
  }))
  on('tool.call', { tool: 'TaskStop' }, async (_, e) => {
    stopped.push(String(e.task_id))
    if (e.task_id === 'old') { stopping(); await stopReleased }
    return { result: { message: 'stopped', task_id: String(e.task_id), task_type: 'bash' } }
  })
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))

  await $.tool.call({ tool: 'Bash', command: 'old', run_in_background: true })
  const clear = $.session.end({ ...END, reason: 'clear' })
  await stopStarted
  // 'new' lands in the set after the /clear took its snapshot and before its stops resolve.
  await $.tool.call({ tool: 'Bash', command: 'new', run_in_background: true })
  release()
  await clear
  await $.session.end({ ...END, reason: 'clear' })
  expect(stopped).toEqual(['old', 'new'])
})

// One Agent call as the engine raises it: only the prompt and the model vary between tests.
const spawn = (prompt: string, model?: string): AgentSpawnInput => ({
  tool_use_id: prompt, prompt, description: prompt, subagentType: 'cc-tuner:slice-unit',
  provider: { plugin: 'cc-tuner', tier: 'user' }, model, parentModel: 'claude-opus-5-5',
  background: true, fork: false,
})

// Stubs the engine beneath agent spawns: each spawn answers the next id with its model, the agent
// list reports the given statuses as of the call (and answers once held settles), every status-line
// text is recorded, and settings are as given.
function agents(on: On, status: Map<string, AgentStatus>, settings: Settings = {}, held?: () => Promise<void> | undefined, parents = new Map<string, string>(), listSpawned = false) {
  const lines: (string | undefined)[] = []
  let n = 0
  on('agent.spawn', (_, e) => {
    if (e.description === 'refused') return { deny: 'no' }
    const agentId = `a${++n}`
    // As the engine does, the agent is listed as running by the time its spawn answers (unless a workflow's).
    if (listSpawned && e.workflow === undefined) status.set(agentId, 'running')
    if (listSpawned && e.parentAgentId !== undefined) parents.set(agentId, e.parentAgentId)
    return { model: e.model ?? 'claude-sonnet-5-5', agentId }
  })
  on('agent.list', async () => {
    const value = [...status].map(([id, s]) => ({ id, description: id, type: 'cc-tuner:slice-unit', status: s, parentId: parents.get(id) }))
    await held?.()
    return { value }
  })
  on('ui.status', (_, e) => { lines.push(e.text); return { value: undefined } })
  on('settings.read', () => ({ value: settings }))
  return lines
}

test('the status line counts running subagents by model', async ($, on) => {
  const status = new Map<string, AgentStatus>()
  const lines = agents(on, status)

  status.set('a1', 'running')
  await $.agent.spawn(spawn('slice one', 'claude-sonnet-5-5'))
  status.set('a2', 'running')
  await $.agent.spawn(spawn('slice two', 'opus'))
  status.set('a1', 'completed')
  status.set('a3', 'running')
  await $.agent.spawn(spawn('slice three', 'claude-haiku-5-5'))
  expect(lines).toEqual(['subagents: 1 sonnet', 'subagents: 1 sonnet · 1 opus', 'subagents: 1 opus · 1 haiku'])
})

test('the status line clears once no tracked subagent runs', async ($, on) => {
  const status = new Map<string, AgentStatus>([['a1', 'completed']])
  const lines = agents(on, status)

  await $.agent.spawn(spawn('slice one'))
  expect(lines).toEqual([undefined])
})

const INSTALLED: Settings = { statusLine: { type: 'command', command: 'bash ~/.claude/cc-tuner-statusline.sh' } }

// What the cc-tuner status line needs: the session's id, the config dir, and every write recorded.
function statusLineFile(on: On) {
  const writes: { path: string; text: string }[] = []
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg', HOME: '/home' })
  on('session.id', () => ({ value: 's1' }))
  on('fs.read', () => ({ value: 'agents_dir=".../cc-tuner/subagents"' }))
  on('fs.write', (_, e) => { writes.push({ path: e.path, text: e.text }); return { value: undefined } })
  return writes
}

test('with the cc-tuner status line the models go to its file, not a second status entry', async ($, on) => {
  const status = new Map<string, AgentStatus>()
  const lines = agents(on, status, INSTALLED)
  const writes = statusLineFile(on)
  mock.clock(on)

  status.set('a1', 'running')
  await $.agent.spawn(spawn('slice one', 'claude-sonnet-5-5'))
  status.set('a2', 'running')
  await $.agent.spawn(spawn('slice two', 'opus'))

  expect(lines).toEqual([])
  expect(writes).toEqual([
    { path: '/cfg/cc-tuner/subagents/s1', text: '1 sonnet' },
    { path: '/cfg/cc-tuner/subagents/s1', text: '1 sonnet · 1 opus' },
  ])
})

test('the command setup writes for the active config dir is known by its quoted script path', async ($, on) => {
  const status = new Map<string, AgentStatus>([['a1', 'running']])
  const lines = agents(on, status, { statusLine: { type: 'command', command: "bash '/cfg/cc-tuner-statusline.sh'" } })
  const writes: string[] = []
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg', HOME: '/home' })
  mock.clock(on)
  on('session.id', () => ({ value: 's1' }))
  on('fs.read', (_, e) => ({ value: e.path === '/cfg/cc-tuner-statusline.sh' ? 'cc-tuner/subagents' : '' }))
  on('fs.write', (_, e) => { writes.push(e.path); return { value: undefined } })

  await $.agent.spawn(spawn('slice one', 'claude-sonnet-5-5'))
  expect(lines).toEqual([])
  expect(writes).toEqual(['/cfg/cc-tuner/subagents/s1'])
})

test('the file follows a subagent that ends with no new event, then the rewrites stop', async ($, on) => {
  const status = new Map<string, AgentStatus>()
  agents(on, status, INSTALLED)
  const writes = statusLineFile(on)
  const clock = mock.clock(on)

  status.set('a1', 'running')
  await $.agent.spawn(spawn('slice one', 'claude-sonnet-5-5'))
  await clock.advance(5000)
  expect(writes.map(w => w.text)).toEqual(['1 sonnet', '1 sonnet'])

  status.set('a1', 'completed')
  await clock.advance(5000)
  expect(writes.map(w => w.text)).toEqual(['1 sonnet', '1 sonnet', ''])

  await clock.advance(20000)
  expect(writes.length).toBe(3)
})

test('an update in flight cannot publish its older snapshot over a newer spawn', async ($, on) => {
  const status = new Map<string, AgentStatus>()
  let held: Promise<void> | undefined
  agents(on, status, INSTALLED, () => held)
  const writes = statusLineFile(on)
  const clock = mock.clock(on)

  status.set('a1', 'running')
  await $.agent.spawn(spawn('slice one', 'claude-sonnet-5-5'))

  // The tick lists a1 as completed and stops there, then a second subagent starts.
  status.set('a1', 'completed')
  let release = () => {}
  held = new Promise(resolve => { release = resolve })
  void clock.advance(5000)
  await clock.settle()
  held = undefined
  status.set('a2', 'running')
  const second = $.agent.spawn(spawn('slice two', 'opus'))
  await clock.settle()
  release()
  await second
  await clock.settle()

  expect(writes.at(-1)?.text).toBe('1 opus')
  const before = writes.length
  await clock.advance(5000)
  expect(writes.length).toBeGreaterThan(before)
})

test('an old copy of the script gets the status entry, since it cannot read the file', async ($, on) => {
  const status = new Map<string, AgentStatus>([['a1', 'running']])
  const lines = agents(on, status, INSTALLED)
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg', HOME: '/home' })
  mock.clock(on)
  on('fs.read', () => ({ value: '#!/usr/bin/env bash\n# a script from before this release' }))

  await $.agent.spawn(spawn('slice one', 'claude-sonnet-5-5'))
  expect(lines).toEqual(['subagents: 1 sonnet'])
})

test('a script refreshed mid-run to read the file gets the file, and the status entry it no longer needs is cleared', async ($, on) => {
  const status = new Map<string, AgentStatus>([['a1', 'running']])
  const lines = agents(on, status, INSTALLED)
  let script = '#!/usr/bin/env bash\n# a script from before this release'
  const writes: { path: string; text: string }[] = []
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg', HOME: '/home' })
  on('session.id', () => ({ value: 's1' }))
  on('fs.read', () => ({ value: script }))
  on('fs.write', (_, e) => { writes.push({ path: e.path, text: e.text }); return { value: undefined } })
  mock.clock(on)

  await $.agent.spawn(spawn('slice one', 'claude-sonnet-5-5'))
  expect(lines).toEqual(['subagents: 1 sonnet'])
  script = 'cc-tuner/subagents'
  status.set('a2', 'running')
  await $.agent.spawn(spawn('slice two', 'opus'))
  expect(lines, 'the-stale-entry-is-cleared').toEqual(['subagents: 1 sonnet', undefined])
  expect(writes.at(-1), 'the-file-has-the-models').toEqual({ path: '/cfg/cc-tuner/subagents/s1', text: '1 sonnet · 1 opus' })
})

test('a fork of the script elsewhere gets the status entry, whatever the installed copy can do', async ($, on) => {
  const status = new Map<string, AgentStatus>([['a1', 'running']])
  const lines = agents(on, status, { statusLine: { type: 'command', command: 'bash ~/bin/cc-tuner-statusline.sh' } })
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg', HOME: '/home' })
  mock.clock(on)
  on('fs.read', () => ({ value: 'cc-tuner/subagents' }))

  await $.agent.spawn(spawn('slice one', 'claude-sonnet-5-5'))
  expect(lines).toEqual(['subagents: 1 sonnet'])
})

test('a file that cannot be written does not fail the spawn', async ($, on) => {
  const status = new Map<string, AgentStatus>([['a1', 'running']])
  agents(on, status, INSTALLED)
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg', HOME: '/home' })
  on('session.id', () => ({ value: 's1' }))
  on('fs.read', () => ({ value: 'cc-tuner/subagents' }))
  mock.clock(on)
  on('fs.write', () => { throw new Error('read-only') })

  const spawned = await $.agent.spawn(spawn('slice one', 'claude-sonnet-5-5'))
  expect(spawned.agentId).toBe('a1')
})

// A session with a run record for the plans in `runs`: a claude process in ps and a peers-directory record as peers_claim
// writes it. Other commands succeed silently.
function inRun(on: On, runs: () => string[]) {
  const start = 'Sat Nov 14 00:07:21 2026'
  mock.env(on, { HOME: '/home', CC_TUNER_PEERS_DIR: '/peers' })
  on('session.id', () => ({ value: 's1' }))
  on('process.run', (_, e) => ({
    value: {
      exitCode: 0, stderr: '', isStdoutTruncated: false, isStderrTruncated: false,
      stdout: e.argv.join(' ') === '/bin/sh -c echo $PPID' ? '500\n' : e.argv[0] === 'ps' ? `  500     1 ${start} /usr/local/bin/claude\n` : '',
    },
  }))
  const record = () => JSON.stringify({ v: 1, session_id: 's1', pid: 500, start, seen: 0, claims: {}, acks: {}, kept: [], checkouts: {}, runs: runs() })
  on('fs.list', () => ({ value: [{ name: 's1.json', kind: 'file', size: record().length, mtimeMs: runs().length + 1, isLink: false }] }))
  on('fs.read', () => ({ value: record() }))
  on('fs.write', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
}

const PLAN = '/w/r/docs/plans/plan.md'
const ENDED_TURN = { answer: '', durationMs: 1, isAborted: false, turnId: 'u1', reason: 'answer' as const }

// A session that spawns, ends and waits on agents: `start` lists the agent as running once its spawn answers, as the engine
// does; `end` is the turn.complete of its loop; `note` what the model's next tool call carries.
function solo($: Engine, on: On, runs: () => string[] = () => [PLAN]) {
  const status = new Map<string, AgentStatus>()
  const parents = new Map<string, string>()
  agents(on, status, {}, undefined, parents, true)
  mock.clock(on)
  inRun(on, runs)
  on('tool.call', { tool: 'Read' }, () => ({ result: { type: 'file_unchanged', file: { filePath: '/a' } } }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  return {
    status,
    start: async (description: string, over: Partial<AgentSpawnInput> = {}) => {
      const { agentId } = await $.agent.spawn({ ...spawn(description), ...over })
      return agentId ?? ''
    },
    end: async (id: string, as: AgentStatus | 'gone' = 'completed', reason: 'answer' | 'aborted' | 'error' = 'answer') => {
      if (as === 'gone') status.delete(id)
      else status.set(id, as)
      await $.turn.complete({ ...ENDED_TURN, agentId: id, reason, isAborted: reason === 'aborted' })
    },
    note: async (agentId?: string) => (await $.tool.call({ tool: 'Read', file_path: '/a', ...(agentId === undefined ? {} : { agentId }) })).context?.join('\n'),
  }
}

test('solo: a slice-unit that ran alone is noted once, on the next tool call of the model after it ends', async ($, on) => {
  const { start, end, note } = solo($, on)
  // No turn.step here: under Code Mode the response never names the Agent call.
  const id = await start('Slice 2 — parser')
  expect(await note(), 'while-it-runs').toBeUndefined()
  await end(id)
  const text = await note()
  expect(text).toContain('"Slice 2 — parser" ran with no other agent beside it')
  expect(text).toContain('Delegating a slice')
  expect(text).toContain('`solo: <why>`')
  expect(await note(), 'said-once').toBeUndefined()
  // A foreground agent has left the list by the time its turn ends.
  await end(await start('Slice 3'), 'gone')
  await end(await start('Slice 4'), 'gone')
  expect(await note(), 'two-in-one-note').toContain('"Slice 3", "Slice 4"')
})

test('solo: an agent started in a later response while the first still runs makes neither alone', async ($, on) => {
  const { start, end, note } = solo($, on)
  const first = await start('Slice 1')
  const second = await start('Slice 2')
  await end(first)
  await end(second)
  expect(await note(), 'two-units').toBeUndefined()
  const unit = await start('Slice 3')
  await end(await start('Where is x?', { subagentType: 'Explore' }))
  await end(unit)
  expect(await note(), 'a-reader-beside-it').toBeUndefined()
  // Spawned at once, as Promise.all in a script does.
  const both = await Promise.all([start('Slice 4'), start('Slice 5')])
  for (const id of both) await end(id)
  expect(await note(), 'at-once').toBeUndefined()
  await end(await start('Slice 6'))
  expect(await note(), 'after-the-others-ended').toContain('"Slice 6"')
})

test('solo: an agent no spawn announced, listed as running, and a workflow agent the list leaves out both stand beside a unit', async ($, on) => {
  const { status, start, end, note } = solo($, on)
  const unit = await start('Slice 1')
  status.set('fork1', 'running')
  status.set('fork1', 'completed')
  await end(unit)
  expect(await note(), 'not-seen-together').toContain('"Slice 1"')
  const second = await start('Slice 2')
  status.set('fork2', 'running')
  await $.turn.start({ text: '', turnId: 'f2', agentId: 'fork2' })
  await end('fork2')
  await end(second)
  expect(await note(), 'a-forked-skill-beside-it').toBeUndefined()
  // The workflow agent starts first and is never listed: it still stands beside the unit until its own turn ends.
  const flow = await start('step', { subagentType: 'general-purpose', workflow: { runId: 'wf_1', agentIndex: 1 } })
  const third = await start('Slice 3')
  await end(third)
  await end(flow)
  expect(await note(), 'a-workflow-agent-beside-it').toBeUndefined()
})

test('solo: the marker, another agent type, a resumed agent, a teammate, no run, a failed, stopped or interrupted unit get no note', async ($, on) => {
  let runs = [PLAN]
  const { start, end, note } = solo($, on, () => runs)
  await end(await start(' solo: debugging output'))
  expect(await note(), 'marker').toBeUndefined()
  await end(await start('Slice 1', { subagentType: 'Explore' }))
  expect(await note(), 'other-type').toBeUndefined()
  await end(await start('Slice 1', { resume: { agentId: 'a1' } }))
  await end(await start('Slice 1', { isTeammate: true }))
  expect(await note(), 'resumed-or-teammate').toBeUndefined()
  await end(await start('Slice 1'), 'failed')
  await end(await start('Slice 1'), 'killed')
  await end(await start('Slice 1'), 'gone', 'aborted')
  await end(await start('Slice 1'), 'gone', 'error')
  expect(await note(), 'failed-stopped-or-interrupted').toBeUndefined()
  // The run record as it stood at dispatch decides (a release is the other test's).
  runs = []
  const before = await start('Slice 1')
  runs = [PLAN]
  await end(before)
  expect(await note(), 'claimed-while-it-ran').toBeUndefined()
})

test('solo: a unit\'s own subagent does not count as beside it, and a subagent\'s tool call never carries the note', async ($, on) => {
  const { start, end, note } = solo($, on)
  const id = await start('Slice 1')
  await end(await start('lookup', { subagentType: 'Explore', parentAgentId: id }))
  await end(id)
  expect(await note('a9'), 'subagent-call').toBeUndefined()
  expect(await note(), 'main-loop').toContain('"Slice 1"')
})

test('solo: a unit that waits on its own work is not over, and one that vanished without a turn end is no candidate', async ($, on) => {
  const { status, start, end, note } = solo($, on)
  const id = await start('Slice 1')
  await end(id, 'waiting')
  expect(await note(), 'waiting').toBeUndefined()
  await end(id)
  expect(await note(), 'ended').toContain('"Slice 1"')
  const gone = await start('Slice 2')
  status.delete(gone)
  await end(await start('Slice 3'))
  expect(await note(), 'vanished-one-not-noted-and-not-beside').toContain('"Slice 3" ran')
})

test('solo: a refused spawn costs a running unit its note, never adds one', async ($, on) => {
  const { start, end, note } = solo($, on)
  const id = await start('Slice 1')
  expect(await start('refused', { subagentType: 'Explore' })).toBe('')
  await end(id)
  expect(await note()).toBeUndefined()
  await end(await start('Slice 2'))
  expect(await note(), 'refused-one-left-no-trace').toContain('"Slice 2"')
})

test('solo: this plugin\'s own tool call, such as the progress read after a claim, leaves the note to the model', async ($, on) => {
  const { start, end, note } = solo($, on)
  let listed = 0
  on('tool.call', { tool: 'TaskList' }, () => { listed++; return { result: { tasks: [] } } })
  on('session.cwd', () => ({ value: '/w/r' }))
  await end(await start('Slice 1'))
  // A claim answers the model itself, then reads the tasks for the progress line through the tool chain.
  await $.tool.call({ tool: 'mcp__cc-tuner__peers_claim', plan: 'docs/plans/plan.md' })
  expect(listed, 'the plugin read the tasks').toBeGreaterThan(0)
  expect(await note()).toContain('"Slice 1"')
})

test('solo: an agent that gets its id while a settle waits on the list is not taken for one that ended', async ($, on) => {
  let hold: Promise<void> | undefined
  let release = () => {}
  let waiting = false
  const status = new Map<string, AgentStatus>()
  agents(on, status, {}, () => { const once = hold; hold = undefined; if (once) waiting = true; return once }, new Map(), true)
  mock.clock(on)
  inRun(on, () => [PLAN])
  on('tool.call', { tool: 'Read' }, () => ({ result: { type: 'file_unchanged', file: { filePath: '/a' } } }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  await $.agent.spawn(spawn('Slice 1'))
  // A settle reads the list; a second unit gets its id before that read answers.
  hold = new Promise<void>(resolve => { release = resolve })
  const settling = $.turn.complete({ ...ENDED_TURN, agentId: 'other' })
  for (let k = 0; k < 5000 && !waiting; k++) await Promise.resolve()
  expect(waiting, 'the settle is held on its list read').toBe(true)
  const second = (await $.agent.spawn(spawn('Slice 2'))).agentId ?? ''
  release()
  await settling
  status.set('a1', 'completed')
  await $.turn.complete({ ...ENDED_TURN, agentId: 'a1' })
  // The second still runs, so a third started now is beside it.
  const third = (await $.agent.spawn(spawn('Slice 3'))).agentId ?? ''
  status.set(third, 'completed')
  await $.turn.complete({ ...ENDED_TURN, agentId: third })
  status.set(second, 'completed')
  await $.turn.complete({ ...ENDED_TURN, agentId: second })
  expect((await $.tool.call({ tool: 'Read', file_path: '/a' })).context, 'all-overlapped').toBeUndefined()
})

test('solo: a release lands while a spawn waits on the agent list: the note stays with the old run', async ($, on) => {
  let hold: Promise<void> | undefined
  let release = () => {}
  const status = new Map<string, AgentStatus>()
  let waiting = false
  agents(on, status, {}, () => { const once = hold; hold = undefined; if (once) waiting = true; return once }, new Map(), true)
  mock.clock(on)
  inRun(on, () => [PLAN])
  on('session.cwd', () => ({ value: '/w/r' }))
  on('tool.call', { tool: 'TaskList' }, () => ({ result: { tasks: [] } }))
  on('tool.call', { tool: 'Read' }, () => ({ result: { type: 'file_unchanged', file: { filePath: '/a' } } }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const before = (await $.agent.spawn(spawn('Slice 0'))).agentId ?? ''
  hold = new Promise<void>(resolve => { release = resolve })
  // The spawn has read run A's record and waits on the list when the release lands.
  const spawning = $.agent.spawn(spawn('Slice 1'))
  for (let k = 0; k < 5000 && !waiting; k++) await Promise.resolve()
  expect(waiting, 'the spawn is held on its list read').toBe(true)
  // Meanwhile the agent it would have stood beside ends, and the run is released.
  status.set(before, 'completed')
  await $.turn.complete({ ...ENDED_TURN, agentId: before })
  await $.tool.call({ tool: 'mcp__cc-tuner__peers_release', run: true })
  release()
  const id = (await spawning).agentId ?? ''
  status.set(id, 'completed')
  await $.turn.complete({ ...ENDED_TURN, agentId: id })
  // The record stub still names a plan, as run B's claim would.
  expect((await $.tool.call({ tool: 'Read', file_path: '/a' })).context).toBeUndefined()
})

test('solo: a release of the run drops its notes, queued or still to come', async ($, on) => {
  const { start, end, note } = solo($, on)
  on('session.cwd', () => ({ value: '/w/r' }))
  on('tool.call', { tool: 'TaskList' }, () => ({ result: { tasks: [] } }))
  await end(await start('Slice 1'))
  const late = await start('Slice 2')
  await $.tool.call({ tool: 'mcp__cc-tuner__peers_release', run: true })
  await end(late)
  // The record stub still names a plan, as a new claim would.
  expect(await note()).toBeUndefined()
})

test('solo: an agent list that fails costs the note, not the spawn', async ($, on) => {
  let failing = false
  agents(on, new Map(), {}, () => (failing ? Promise.reject(new Error('injected agent.list failure')) : undefined))
  mock.clock(on)
  inRun(on, () => [PLAN])
  failing = true
  expect((await $.agent.spawn(spawn('Slice 1'))).agentId).toBe('a1')
  expect((await $.agent.spawn(spawn('Slice 2'))).agentId).toBe('a2')
})

test('solo: a /clear, a resume or a logout drops a note that was not delivered', async ($, on) => {
  const { start, end, note } = solo($, on)
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  for (const reason of ['clear', 'resume', 'logout'] as const) {
    await end(await start('Slice 1'))
    await $.session.end({ ...END, reason })
    expect(await note(), reason).toBeUndefined()
  }
  // A unit of the old conversation that ends after the reset is not the new one's either.
  const old = await start('Slice 2')
  await $.session.end({ ...END, reason: 'clear' })
  await end(old)
  expect(await note(), 'ended-after-the-clear').toBeUndefined()
})

interface Step { words: string[]; dir: string; op: string; writes: boolean; assumed?: boolean; outputs?: string[] }

// One step as the test reads it: "<dir> <op> <words>", `>` after a step that writes a file.
const show = (s: Step) => `${s.dir || '.'} ${s.op || '-'} ${s.words.join(' ')}${s.writes ? ' >' : ''}`

const COMMANDS = [
  ['npm test', ['. - npm test']],
  ['FOO=1 npm test', ['. - npm test']],
  ['bash "/p/scripts/heavy.sh" --weight 2 --label x -- npm test', ['. - npm test']],
  ['heavy.sh -- git -C ../x switch y', ['../x - git switch y']],
  ["bash -c 'cd x && git switch y'", ['x && git switch y']],
  ['env FOO=1 git status', ['. - git status']],
  ['env -i -u HOME git status', ['. - git status']],
  ['env -C d git status', ['d - git status']],
  ['echo a | xargs -n 1 git rm', ['. - echo a', '. | git rm $@']],
  ['git -C ../x status', ['../x - git status']],
  ['git -C a -C b --no-pager log', ['a/b - git log']],
  ['git -c core.pager=cat log', ['. - git log']],
  ['cd x && git reset --hard', ['x && git reset --hard']],
  ['cd a; cd b; git log', ['a/b ; git log']],
  ['cd a && cd b && git log', ['a/b && git log']],
  ['cd /abs && git log', ['/abs && git log']],
  ['cd x | git log', ['. | git log']],
  ['(cd a; git status); git log', ['a ; git status', '. ; git log']],
  ['(cd a && git status); git log', ['a && git status', '. ; git log']],
  ['{ cd a && git status; }; git log', ['a && git status', 'a ; git log']],
  ['echo "$(cd ../x && git status)"; git reset --hard', ['../x && git status', '. - echo $()', '. ; git reset --hard']],
  ['echo `cd x; git status`', ['x ; git status', '. - echo $()']],
  ['echo `cd x && git status`', ['x && git status', '. - echo $()']],
  ['git switch -c x && git commit -m m', ['. - git switch -c x', '. && git commit -m m']],
  ['git add f && git commit -m m', ['. - git add f', '. && git commit -m m']],
  ['kill $(lsof -ti :3000)', ['. - lsof -ti :3000', '. - kill $()']],
  ['lsof -ti :3000 | xargs kill -9', ['. - lsof -ti :3000', '. | kill -9 $@']],
  ['git -C ../wt worktree remove .', ['../wt - git worktree remove .']],
  ['git -C ../wt reset --hard', ['../wt - git reset --hard']],
  ['cd x && rm -rf y', ['x && rm -rf y']],
  ["bash -c 'cd ../wt && git stash drop'", ['../wt && git stash drop']],
  ['heavy.sh -- git switch x', ['. - git switch x']],
  ["bash -c 'git reset --hard'", ['. - git reset --hard']],
  ['env FOO=1 git stash', ['. - git stash']],
  ["bash -c 'cd ../wt && rm -rf x'", ['../wt && rm -rf x']],
  ['heavy.sh -- git -C ../wt branch -D x', ['../wt - git branch -D x']],
  ['echo 1 | xargs -n 1 kill -9', ['. - echo 1', '. | kill -9 $@']],
  ['git -C ../wt push origin --delete x', ['../wt - git push origin --delete x']],
  ['CC_TUNER_ACK=ab12cd34 heavy.sh -- git clean -fd', ['. - git clean -fd']],
  ['false || git switch c; true', ['. - false', '. || git switch c', '. ; true']],
  ['false && git switch c; git commit -m m', ['. - false', '. && git switch c', '. ; git commit -m m']],
  ["a && bash -c 'b; c'", ['. - a', '. && b', '. ; c']],
  ['cat x > f', ['. - cat x >']],
  ['cat x >> f', ['. - cat x >']],
  ['cat x &> f', ['. - cat x >']],
  ['cat x 2>&1 > /dev/null', ['. - cat x']],
  ['cat x 2>/dev/null', ['. - cat x']],
  ["bash -c 'cat x' > f", ['. - cat x >']],
  ['timeout 5 git reset --hard', ['. - git reset --hard']],
  ['timeout -s KILL 5 git -C ../x reset --hard', ['../x - git reset --hard']],
  ['nohup git stash drop', ['. - git stash drop']],
  ['nice -n 5 git reset --hard', ['. - git reset --hard']],
  ['nice git clean -fd', ['. - git clean -fd']],
  ['time -p git reset --hard', ['. - git reset --hard']],
  ['time git reset --hard', ['. - git reset --hard']],
] as const

test('the guard reads each command as steps that keep their directory and operator', () => {
  for (const [command, expected] of COMMANDS) expect(steps(command).map(show), command).toEqual(expected as unknown as string[])
})

test('a step keeps the git configuration given to its command as data: -c and --config-env pairs, GIT_CONFIG* assignments', () => {
  const config = (command: string) => steps(command).at(-1)?.config
  expect(config('git -c submodule.recurse=true reset --hard')).toEqual(['submodule.recurse=true'])
  expect(config('git -c a=b --no-pager -c c=d -C x reset --hard')).toEqual(['a=b', 'c=d'])
  expect(config('git --config-env=a=VAR reset --hard')).toEqual(['a=VAR'])
  expect(config('git --config-env a=VAR reset --hard')).toEqual(['a=VAR'])
  expect(config('GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=k GIT_CONFIG_VALUE_0=v git reset --hard')).toEqual(['GIT_CONFIG_COUNT=1', 'GIT_CONFIG_KEY_0=k', 'GIT_CONFIG_VALUE_0=v'])
  expect(config("env GIT_CONFIG_PARAMETERS='x' git reset --hard")).toEqual(['GIT_CONFIG_PARAMETERS=x'])
  expect(config('GIT_CONFIG_COUNT=1 timeout 5 git reset --hard')).toEqual(['GIT_CONFIG_COUNT=1'])
  expect(config("GIT_CONFIG_COUNT=1 bash -c 'git -c a=b reset --hard'")).toEqual(['GIT_CONFIG_COUNT=1', 'a=b'])
  expect(config('GIT_CONFIG_GLOBAL=/x git reset --hard')).toEqual(['GIT_CONFIG_GLOBAL=/x'])
  for (const command of ['git reset --hard', 'FOO=1 git reset --hard', 'env FOO=1 git reset --hard', 'git -C x reset --hard']) expect(config(command), command).toBeUndefined()
})

test('a step whose git is pointed at another repository runs in a directory nobody can tell', () => {
  for (const command of ['git --git-dir=/o/.git reset --hard', 'git --git-dir /o/.git reset --hard', 'git --work-tree=/o reset --hard', 'git --work-tree /o reset --hard',
    'GIT_DIR=/o/.git git reset --hard', 'GIT_WORK_TREE=/o git reset --hard', 'env GIT_DIR=/o/.git git reset --hard', "GIT_DIR=/o/.git bash -c 'git reset --hard'"]) {
    expect(steps(command).at(-1), command).toMatchObject({ words: ['git', 'reset', '--hard'], dir: UNKNOWN })
  }
  expect(steps('FOO=1 git reset --hard').at(-1)!.dir, 'another-assignment-keeps-the-directory').not.toBe(UNKNOWN)
  expect(steps('GIT_INDEX_FILE=/tmp/i git reset --hard').at(-1)!.dir, 'an-alternate-index-is-elsewhere-too').toBe(UNKNOWN)
  expect(steps("GIT_DIR=/b/.git GIT_WORK_TREE=/b bash -c 'cd /a && git reset --hard'").at(-1)!.dir, 'a-nested-cd-keeps-the-placement').toBe(UNKNOWN)
  expect(steps('git --git-dir /b/.git --work-tree=/b reset --hard').at(-1)!.place, 'the-placement-stays-as-data').toEqual(['--git-dir=/b/.git', '--work-tree=/b'])
  expect(steps("GIT_DIR=/b/.git bash -c 'git --work-tree=/b reset --hard'").at(-1)!.place, 'an-outer-placement-is-inherited').toEqual(['GIT_DIR=/b/.git', '--work-tree=/b'])
})

test('a step names the substitution it runs in, so a chain does not cross a $( ) or a backquote', () => {
  const scopes = (command: string) => steps(command).map(s => s.scope)
  const [a, b, c] = scopes('git switch x && echo "$(git status)" && git commit -m m')
  expect([a === c, b !== a], 'scope-a-substitution-is-a-scope-of-its-own').toEqual([true, true])
  const [d, e, f] = scopes('git switch x && echo `git status` && git commit -m m')
  expect([d === f, e !== d], 'scope-a-backquote-is-a-scope-of-its-own').toEqual([true, true])
  const [g, h] = scopes('echo "$(git switch x && git commit -m m)"')
  expect(g, 'scope-steps-of-one-substitution-share-it').toBe(h)
  const [i, j] = scopes('echo "$(git status)" "$(git log)"')
  expect(i, 'scope-two-substitutions-are-two-scopes').not.toBe(j)
  const [k, l] = scopes("git switch x && bash -c 'git commit -m m'")
  expect(k, 'scope-bash-c-keeps-the-chain').toBe(l)
})

test('a cd the guard cannot resolve leaves the later steps in a directory it does not know', () => {
  for (const command of ['cd "$X" && git reset --hard', 'cd ~/x && git reset --hard', 'cd - && git reset --hard', 'cd && git reset --hard',
    'cd x && cd "$Y/z" && git reset --hard', 'cd "$(pwd; x)" && git reset --hard', 'cd "$X"; cd y; git reset --hard']) {
    expect(steps(command).at(-1)?.dir, command).toBe(UNKNOWN)
  }
  expect(steps('(cd "$X"; git log); git reset --hard').map(s => s.dir), 'a subshell keeps its own cd').toEqual([UNKNOWN, ''])
})

test('a cd the steps after it do not wait on still moves them: the directory is assumed, for the guard to check that it exists', () => {
  const last = (command: string) => { const s = steps(command).at(-1)!; return [s.dir, s.assumed === true] }
  for (const [command, dir] of [['cd x; git reset --hard', 'x'], ['cd /nonexistent; git reset --hard', '/nonexistent'], ['cd x || git reset --hard', 'x'],
    ['cd x\ngit reset --hard', 'x'], ['cd x && git status; git reset --hard', 'x'], ['cd x && git status || git reset --hard', 'x'],
    ['cd x && git status\ngit reset --hard', 'x'], ['cd a && cd b; git reset --hard', 'a/b'], ['cd a; cd /abs; git reset --hard', '/abs'],
    ['cd x; echo ok && git reset --hard', 'x'], ['cd x && git status | cat; git reset --hard', 'x'], ['cd a; cd b && git reset --hard', 'a/b'],
    ['set -e\ncd pkg/app\ngit add f.ts\ngit commit -m fix', 'pkg/app'], ["cd x; bash -c 'git reset --hard'", 'x']] as const) {
    expect(last(command), command).toEqual([dir, true])
  }
  for (const command of ['cd x && git reset --hard', 'cd a; cd /abs && git reset --hard', 'git reset --hard', 'cd x | git reset --hard']) {
    expect(steps(command).at(-1)!.assumed, `nothing-is-assumed: ${command}`).toBeUndefined()
  }
})

test('a cd to the home directory or under the directory the shell is in is read; any other expansion is not', () => {
  const dir = (command: string, home = '/home/u') => steps(command, home).at(-1)!.dir
  for (const [command, want] of [['cd ~ && git add .', '/home/u'], ['cd ~/proj && git commit -m x', '/home/u/proj'], ['cd "$HOME/proj" && git add .', '/home/u/proj'],
    ['cd ${HOME}/proj && git add .', '/home/u/proj'], ['cd && git add .', '/home/u'], ['cd "$PWD/pkg/app" && git add f.ts', './pkg/app'],
    ['cd "$PWD"/pkg && git add f.ts', './pkg'], ['cd $(pwd)/pkg && git add f.ts', './pkg'], ['cd "`pwd`/pkg" && git add f.ts', './pkg'], ['cd sub && cd $PWD/x && git add .', 'sub/./x'], ['cd ~/a; git add .', '/home/u/a']] as const) {
    expect(dir(command), command).toBe(want)
  }
  for (const command of ['cd ~other/x && git add .', 'cd "$REPO" && git add .', 'cd $(pwd; x)/sub && git add .',
    'cd "`pwd; x`/sub" && git add .', 'cd $HOMEDIR/x && git add .', 'cd - && git add .', 'cd "$X"; cd y; git add .']) {
    expect(dir(command), command).toBe(UNKNOWN)
  }
  expect(dir('cd ~/proj && git add .', ''), 'no-home-no-directory').toBe(UNKNOWN)
})

test('a variable the command assigned once is read as its value; one it assigned twice, looped over or read is not', () => {
  const last = (command: string) => { const s = steps(command, '/home/u').at(-1)!; return [s.dir, s.words.join(' ')] }
  expect(last('W=/wt/a; git -C "$W" status')).toEqual(['/wt/a', 'git status'])
  expect(last('W=$HOME/wt && cd "${W}/a" && git status')).toEqual(['/home/u/wt/a', 'git status'])
  expect(last('T="$(mktemp -d)"; git -C "$T" status')).toEqual(['/dev/null/~T', 'git status'])
  for (const command of ['W=/a; W=/b; cd "$W"; git status', 'W=/a; read W; cd "$W"; git status', 'W=/a; for W in b c; do git -C "$W" status', 'if x; then W=/a; else\nW=/b; fi; cd "$W"; git status',
    '[ -n "$W" ] || W=/a; cd "$W"; git status', 'W=$(cat f); cd "$W"; git status', 'W=$PWD/a; cd b; cd "$W"; git status', 'W="a b"; cd $W; git status', 'W=/a git -C "$W" status', '[ -d /x ] && W=/a; cd "$W" && git status', 'if x\nthen\nW=/a\nfi\ncd "$W" && git status', 'f() { W=/a; }; cd "$W"; git status', '(W=/a); cd "$W"; git status',
    'W=/a | cat; cd "$W"; git status', 'W=/a & cd "$W"; git status', 'case x in\nx) W=/a;; esac; cd "$W"; git status', 'A=1 W=/a; cd "$W"; git status', 'x || {\nW=/a\n}; cd "$W"; git status', 'x &&\nW=/a; cd "$W"; git status']) {
    expect(last(command)[0], command).toBe(UNKNOWN)
  }
  expect(last("git commit -m '$W'")[1]).toBe('git commit -m $W')
})

test('a step names the files its redirections write, from where the command starts', () => {
  const outputs = (command: string) => steps(command, '/home/u').map(s => s.outputs)
  expect(outputs('echo x > a.txt')).toEqual([['a.txt']])
  expect(outputs('cd sub && echo x >> b.txt && cat c > /abs/d 2> err.log')).toEqual([['sub/b.txt'], ['/abs/d', 'sub/err.log']])
  expect(outputs('echo x > ~/n.txt; echo y &> all.log')).toEqual([['/home/u/n.txt'], ['all.log']])
  expect(outputs("bash -c 'echo x > in.txt' > out.txt")).toEqual([['in.txt', 'out.txt']])
  for (const command of ['echo x > /dev/null', 'echo x 2>&1', 'cat < in.txt', 'echo x > "$F"', 'echo x > $(mktemp)', 'cd "$D" && echo x > rel.txt', 'git log']) {
    expect(outputs(command).at(-1), `no-file-named: ${command}`).toBeUndefined()
  }
})

test('a cd whose steps are joined to it with && keeps its directory, and one in its own subshell or pipeline moves nothing', () => {
  const dirs = (command: string) => steps(command).map(s => s.dir)
  expect(dirs('cd x && git reset --hard')).toEqual(['x'])
  expect(dirs('cd x && cd y && git status && git reset --hard')).toEqual(['x/y', 'x/y'])
  expect(dirs('cd a; cd /abs && git reset --hard'), 'an absolute cd that the chain depends on is certain').toEqual(['/abs'])
  expect(dirs('cd x && (git status; git reset --hard)'), 'a group after a cd runs only if it succeeded').toEqual(['x', 'x'])
  expect(dirs('(cd x; git status); git reset --hard'), 'a subshell keeps its own cd').toEqual(['x', ''])
  expect(dirs('(cd x && git status); git reset --hard')).toEqual(['x', ''])
  expect(dirs('echo "$(cd x; git status)"; git reset --hard')).toEqual(['x', '', ''])
  expect(steps('(cd x; git status); git reset --hard').map(s => s.assumed), 'what-a-subshell-assumed-ends-with-it').toEqual([true, undefined])
  expect(dirs('cd x | git reset --hard'), 'a pipeline stage moves nothing').toEqual([''])
  expect(dirs('cd x & git reset --hard')).toEqual([''])
  expect(dirs('git switch y && git reset --hard'), 'no cd, no change').toEqual(['', ''])
})

test('a step heavy.sh starts is marked heavy, through a shell and a wrapper too; any other step is not', () => {
  const heavy = (command: string) => steps(command).map(s => s.heavy === true)
  expect(heavy('bash "/p/scripts/heavy.sh" --weight 1 --label l -- make check')).toEqual([true])
  expect(heavy("heavy.sh -- bash -c 'make check | tail'")).toEqual([true, true])
  expect(heavy('CC_TUNER_ACK=ab12cd34 heavy.sh --label x -- env FOO=1 uv run pytest -q')).toEqual([true])
  expect(heavy('make check; heavy.sh -- make check')).toEqual([false, true])
  expect(heavy('heavy.sh status')).toEqual([false])
})

const LIST = '# entry points\nmake check\nuv run pytest  # the suite\n\n'

test('heavy: an entry of the list plus only flags is heavy; a positional argument, a node id or VAR=value makes the step focused', () => {
  expect(heavyEntries(LIST)).toEqual([['make', 'check'], ['uv', 'run', 'pytest']])
  const denied = (command: string, list?: string) => heavyDenial(command, steps(command), list, ['/w/r'], 'bash t.sh', [], '/cc/scripts/heavy.sh')
  for (const command of ['make check', 'make check -j4 --keep-going', 'uv run pytest -q', 'FOO=1 uv run pytest -q 2>&1', 'echo x | make check', 'timeout 60 make check']) {
    expect(denied(command, LIST), command).toContain('CC_TUNER_ACK=')
  }
  for (const command of ['uv run pytest tests/x.py', 'uv run pytest tests/x.py::test_a -q', 'make check TEST_PATH=y', 'make check-docs', 'make',
    'uv run', 'heavy.sh -- make check', 'echo make check']) {
    expect(denied(command, LIST), command).toBeUndefined()
  }
  expect(denied('make check'), 'heavy-no-list-runs').toBeUndefined()
  expect(denied('make check', '# nothing listed\n'), 'heavy-empty-list-runs').toBeUndefined()
})

test('heavy: the barrier denies exactly the rows of the shared case table marked denied', () => {
  const lines = HEAVY_CASES.split('\n')
  const list = lines.flatMap(l => (l.startsWith('# heavy-commands: ') ? [l.slice('# heavy-commands: '.length)] : [])).join('\n')
  const rows = lines.filter(l => l !== '' && !l.startsWith('#')).map(l => l.split('\t') as [string, string])
  expect(rows.length, 'heavy-cases-read').toBeGreaterThan(20)
  for (const [command, denied] of rows) {
    expect(heavySteps(steps(command), list).length > 0 ? 'yes' : 'no', command).toBe(denied)
  }
})

test('heavy: the denial names target_test, the heavy.sh form and the key of exactly this command text and these checkouts, which lets it through', () => {
  const denial = (command: string, checkouts: string[], acks: string[] = [], target: string | null = 'bash t.sh') =>
    heavyDenial(command, steps(command), LIST, checkouts, target ?? undefined, acks, '/cc/scripts/heavy.sh')
  const deny = denial('make check -j4', ['/w/r'])!
  expect(deny).toContain('`bash t.sh`')
  expect(deny).toContain('put `bash /cc/scripts/heavy.sh --weight <1, or 2 for an e2e suite> --label "<repo>: <what>" --log <file> --` right before `make check -j4`')
  expect(deny, 'the hint keeps the cd and environment').toContain('keeping its cd and environment')
  const key = /CC_TUNER_ACK=([0-9a-f]{8})\.$/.exec(deny)![1]!
  expect(denial('make check -j4', ['/w/r'], [key]), 'heavy-the-key-passes-where-it-was-given').toBeUndefined()
  expect(denial(unacked(`CC_TUNER_ACK=${key} make check -j4`), ['/w/r'], [key]), 'heavy-the-key-drops-an-ack-prefix-and-its-space').toBeUndefined()
  expect(denial(unacked(`CC_TUNER_ACK=${key}   make  check -j4 `), ['/w/r'], [key]), 'heavy-the-key-keeps-every-other-character').toContain('CC_TUNER_ACK=')
  expect(denial('true; make check -j4', ['/w/r'], [key]), 'heavy-the-key-is-the-command-text-s').toContain('CC_TUNER_ACK=')
  expect(denial('make check -j4', ['/w/other'], [key]), 'heavy-the-key-is-the-checkouts-s').toContain('CC_TUNER_ACK=')
  const flow = (command: string) => /CC_TUNER_ACK=([0-9a-f]{8})\.$/.exec(denial(command, ['/w/r'])!)![1]
  expect(flow('false; make check'), 'heavy-the-key-of-another-control-flow').not.toBe(flow('false || make check'))
  expect(denial('make check', ['/w/r'], [], null), 'heavy-without-target-test').toContain('name the test file, node id or VAR=value')
  for (const command of ["bash -c 'cd /first || cd /fallback; make check'", 'cd /first || cd /fallback; make check']) {
    expect(denial(command, ['/w/r']), `heavy-a-cd-inside-or-outside-bash-c-decides-alike: ${command}`).toContain('CC_TUNER_ACK=')
  }
})

test('heavy: unacked removes only the CC_TUNER_ACK assignments a step leads with, each with the one space after it', () => {
  expect(unacked('CC_TUNER_ACK=0123abcd make check')).toBe('make check')
  expect(unacked('CC_TUNER_ACK=0123abcd CC_TUNER_ACK=89abcdef  make check')).toBe(' make check')
  expect(unacked('false; CC_TUNER_ACK=0123abcd make check'), 'unacked-only-a-leading-prefix').toBe('false; CC_TUNER_ACK=0123abcd make check')
  expect(unacked('TRACE=x\\ CC_TUNER_ACK=deadbeef make check'), 'unacked-an-escaped-space-is-no-boundary').toBe('TRACE=x\\ CC_TUNER_ACK=deadbeef make check')
  expect(leadAcks('CC_TUNER_ACK=0123abcd TRACE=x\\ CC_TUNER_ACK=deadbeef make check'), 'lead-acks-only-the-prefix').toEqual(['0123abcd'])
  expect(unacked('echo "a CC_TUNER_ACK=0123abcd x"; make check'), 'unacked-quoted-text-is-kept').toBe('echo "a CC_TUNER_ACK=0123abcd x"; make check')
  expect(unacked('echo CC_TUNER_ACK=0123abcd; make check'), 'unacked-an-argument-is-kept').toBe('echo CC_TUNER_ACK=0123abcd; make check')
  expect(unacked('CC_TUNER_ACK=0123abcdef make check'), 'unacked-not-eight-hex-is-kept').toBe('CC_TUNER_ACK=0123abcdef make check')
})

test('heavy: target_test is read from the Run config section only, and the plan names its spec', () => {
  const spec = '# S\n\ntarget_test: not this\n\n## Run config\nbranch: b\ntarget_test:  bash t.sh \nfull_test: make check\n\n## Later\ntarget_test: nor this\n'
  expect(runConfig(spec, 'target_test')).toBe('bash t.sh')
  expect(runConfig(spec, 'full_test')).toBe('make check')
  expect(runConfig('## Run config\n\n## Next\ntarget_test: x\n', 'target_test')).toBeUndefined()
  expect(runConfig('target_test: x\n', 'target_test')).toBeUndefined()
  expect(specOf('# Plan\n**Spec:** docs/s.md\n')).toBe('docs/s.md')
  expect(specOf('# Plan\n')).toBeUndefined()
})

test('progress: ticked over total slices, and the slice tasks in progress', () => {
  const plan = '**Spec:** s\n\n## Slice 1 — A\n- [x] a\n- [x] b\n\n## Slice 2 — B\n- [x] c\n- [ ] d\n\n## Slice 3 — C\n- [ ] e\n\n## Verify\n- [ ] v\n'
  const tasks = [{ subject: 'Slice 2 — B', status: 'in_progress' }, { subject: 'Slice 3 — C', status: 'in_progress' }, { subject: 'Verify the feature', status: 'in_progress' }]
  expect(progressOf([{ name: 'r', text: plan }], tasks)).toBe('plan 1/3 · 2 in progress')
  expect(progressOf([{ name: 'r', text: plan }], undefined), 'progress-without-a-task-list').toBe('plan 1/3')
  expect(progressOf([{ name: 'r', text: '# no slices\n' }], []), 'progress-of-a-plan-without-slices').toBe('')
  const ghost = [{ subject: 'Slice 9 — ghost', status: 'in_progress' }, { subject: 'Slice 2 — [other] B', status: 'in_progress' }]
  expect(progressOf([{ name: 'r', text: plan }], ghost), 'progress-counts-only-tasks-of-a-slice-of-the-plan').toBe('plan 1/3')
  expect(progressOf([{ name: 'r', text: plan }], [{ subject: 'Slice 2 — other: B', status: 'in_progress' }]), 'progress-a-colon-is-part-of-the-title').toBe('plan 1/3')
  expect(progressOf([{ name: 'r', text: plan }], [{ subject: 'Slice 2 — An obsolete title', status: 'in_progress' }]), 'progress-an-obsolete-task-of-the-same-number').toBe('plan 1/3')
  expect(progressOf([{ name: 'r', text: plan.replace('Slice 2 — B', 'Slice 2 - [API] Wire route') }], [{ subject: 'Slice 2 — [API] Wire route', status: 'in_progress' }]),
    'progress-one-plan-a-bracket-is-title').toBe('plan 1/3 · 1 in progress')
  const api = { name: 'api', text: '## Slice 1 — A\n- [ ] a\n' }
  const web = { name: 'web', text: '## Slice 1 — W\n- [ ] w\n' }
  const shared = ['Slice 1 — [api] A', 'Slice 1 — [web] W', 'Slice 1 — A', 'Slice 1 — [web] A'].map(subject => ({ subject, status: 'in_progress' }))
  expect(progressOf([api, web], shared), 'progress-a-shared-task-names-its-repo').toBe('plan 0/2 · 2 in progress')
})

test('a slice task names its plan by a slice heading, number and title, with [<repo>] leading the title in a run of several plans', () => {
  const api = { name: 'api', text: '## Slice 1 — A\n- [ ] a\n\n## Slice 2 — B\n- [ ] b\n' }
  const web = { name: 'web', text: '## Slice 1 — W\n- [ ] w\n' }
  const plans = [api, web]
  expect(planOf('Slice 1 — [web] W', plans), 'plan-of-the-heading-with-its-repo').toBe(web)
  expect(planOf('Slice 2 - [api] B', plans), 'plan-any-separator').toBe(api)
  expect(planOf('Slice 1 — A', plans), 'plan-several-plans-need-the-repo').toBeUndefined()
  expect(planOf('Slice 2 — B', plans), 'plan-the-only-plan-with-the-slice-still-needs-the-repo').toBeUndefined()
  expect(planOf('Slice 1 — W, then [web]', plans), 'plan-a-bracket-inside-the-title-names-nothing').toBeUndefined()
  expect(planOf('Slice 1 — [mobile] W', plans), 'plan-a-repo-naming-no-plan').toBeUndefined()
  expect(planOf('Slice 2 — [web] B', plans), 'plan-the-named-plan-has-no-such-heading').toBeUndefined()
  expect(planOf('Slice 1 — [api] A: details', plans), 'plan-another-title').toBeUndefined()
  expect(planOf('Slice 1 — A', [api]), 'plan-the-only-plan').toBe(api)
  expect(planOf('Slice 1 — An obsolete title', [api]), 'plan-an-obsolete-title-names-nothing').toBeUndefined()
  expect(planOf('Verify the feature', plans), 'plan-no-slice-task').toBeUndefined()
  expect(planOf('Slice 1 — [web] W', [web, { name: 'web', text: web.text }]), 'plan-a-heading-of-two-checkouts').toBeUndefined()
  expect(planOf('Slice 1 — web: W', plans), 'plan-a-colon-names-no-plan').toBeUndefined()
  const gone = { name: 'web', text: undefined }
  expect(planOf('Slice 2 — [api] B', [api, gone]), 'plan-an-unreadable-companion-keeps-the-run-several').toBe(api)
  expect(planOf('Slice 2 — B', [api, gone]), 'plan-an-unreadable-companion-still-needs-the-repo').toBeUndefined()
  expect(planOf('Slice 1 — [web] W', [api, gone]), 'plan-a-task-of-an-unreadable-plan-fails-open').toBeUndefined()
  expect(planOf('Slice 1 — [web] W', [web, api, gone]), 'plan-an-unreadable-plan-of-the-same-name-is-never-borrowed-from').toBeUndefined()
  expect(planOf('Slice 1 — [web] W', [web, api, { name: undefined, text: undefined }]), 'plan-an-unreadable-plan-of-no-name-may-be-any').toBeUndefined()
  expect(progressOf([web, { name: 'web', text: web.text }], [{ subject: 'Slice 1 — [web] W', status: 'in_progress' }]), 'progress-two-plans-of-one-name-resolve-none').toBe('plan 0/2')
  expect(progressOf([api, gone], [{ subject: 'Slice 2 — B', status: 'in_progress' }]), 'progress-an-unreadable-companion-keeps-the-run-several').toBe('plan 0/2')
})

test('slices are read by plan-lint\'s rules: any separator it accepts, fenced blocks skipped, indented checkboxes counted', () => {
  const fence = '```md\n## Slice 9 — Example\n- [ ] example\nEvidence: t → ok @ eee0000\n## Verify\n```\n'
  const plan = `**Spec:** s\n\n## Slice 1 - A\n  - [x] a\n${fence}Evidence: t → ok @ abc1234\n\n## Slice 2 – B\n- [x] b\n  - [ ] c\n\n## Slice 3 : C\n * nothing\n- [X] d\n`
  expect(progressOf([{ name: 'r', text: plan }], []), 'slices-progress').toBe('plan 2/3')
  expect(evidenceOf(plan, 1), 'slices-evidence-past-a-fence').toEqual(['abc1234'])
  expect(evidenceOf(plan, 9), 'slices-fenced-slice-is-no-slice').toBeUndefined()
  expect(evidenceOf(plan, 3), 'slices-colon-separator').toEqual([])
  const spaced = '## Slice 1 — A\n- [x] a\nEvidence: t → ok @ /Users/me/Project Worktree  \nEvidence: npm test -- a@b → 3 passed @ abc1234\n'
  expect(evidenceOf(spaced, 1), 'evidence-a-location-with-spaces-is-read-whole').toEqual(['/Users/me/Project Worktree', 'abc1234'])
  for (const [subject, n] of [['Slice 2 - B', 2], ['Slice 2 — B', 2], ['Slice 12 : x', 12], ['Slice 12: x', undefined], ['Slice 3 – y', 3], ['Slicer 1 — x', undefined], ['Slice 1', undefined], ['Verify', undefined]] as const) {
    expect(sliceOf(subject), subject).toBe(n)
  }
})

test('the spec header is read whole, as plan-lint reads it, and not from a fenced block', () => {
  expect(specOf('# Plan\n**Spec:** docs/PLANS/Refund rules.md  \n')).toBe('docs/PLANS/Refund rules.md')
  expect(specOf('**Spec:** ./docs/s.md\n')).toBe('docs/s.md')
  expect(specOf('```\n**Spec:** docs/fenced.md\n```\n**Spec:** docs/real.md\n')).toBe('docs/real.md')
  expect(specOf('**Spec:**   \n')).toBeUndefined()
})

test('planOf: in a run of one plan the whole text after the separator is the title, a colon or a bracket included', () => {
  const plan = (title: string) => ({ name: 'api', text: `## Slice 1 — ${title}\nOwned paths: a\n- [ ] x\n` })
  expect(planOf('Slice 1 — Fix: thing', [plan('Fix: thing')])?.name, 'one-plan-a-colon-is-title').toBe('api')
  expect(planOf('Slice 1 — [API] Wire route', [plan('[API] Wire route')])?.name, 'one-plan-a-bracketed-title-matches-its-heading').toBe('api')
  expect(planOf('Slice 1 — [api] Wire route', [plan('Wire route')]), 'one-plan-a-bracket-is-no-repo').toBeUndefined()
})

test('close: a location in place of a SHA counts only in an untracked plan, and only as the plan\'s checkout or one of its worktrees', () => {
  const plan = (at: string) => `## Slice 1 — A\n- [x] a\nEvidence: t → ok @ ${at}\n`
  const trees = ['/w/r', '/w/wt 1']
  expect(closeDenial('Slice 1 — A', plan('/w/wt 1'), [], trees), 'close-a-worktree-with-a-space').toBeUndefined()
  expect(closeDenial('Slice 1 — A', plan('/w/r/'), [], trees), 'close-the-checkout-with-a-trailing-slash').toBeUndefined()
  for (const at of ['stale output', 'wt 1', '/w/other', '/w/wt 1/sub', '/w']) {
    expect(closeDenial('Slice 1 — A', plan(at), [], trees), `close-not-a-worktree: ${at}`).toContain('one of its worktrees')
  }
  expect(closeDenial('Slice 1 — A', plan('/w/wt 1'), [], undefined), 'close-a-worktree-in-a-tracked-plan').toContain('merge-base')
  const sha256 = 'ab'.repeat(32)
  for (const at of [sha256, sha256.slice(0, 50), 'abababa']) expect(closeDenial('Slice 1 — A', plan(at), [sha256], undefined), `close-a-sha-256-prefix: ${at.length}`).toBeUndefined()
  expect(closeDenial('Slice 1 — A', plan(`${sha256}a`), [sha256], undefined), 'close-longer-than-a-sha-256').toContain('merge-base')
  expect(closeDenial('Slice 1 — A', plan('ababab'), [sha256], undefined), 'close-shorter-than-seven').toContain('merge-base')
})

test('a long chain of cds stays cheap to read: every step keeps one directory', () => {
  const chain = Array.from({ length: 24 }, (_, k) => `cd d${k}`)
  const t = Date.now()
  const parsed = steps(`${chain.join('; ')}; make check`)
  const either = steps(`${chain.join(' || ')}; make check`)
  expect(Date.now() - t, 'cds-are-linear').toBeLessThan(1000)
  expect(parsed.at(-1)!.dir).toBe(chain.map(c => c.slice(3)).join('/'))
  expect(either.map(s => s.words)).toEqual([['make', 'check']])
})

test('unacked: an ACK-looking text inside another word stays; the real assignment goes', () => {
  expect(unacked('CC_TUNER_ACK=0123abcd TRACE=CC_TUNER_ACK=deadbeef make check')).toBe('TRACE=CC_TUNER_ACK=deadbeef make check')
})
