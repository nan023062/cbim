/**
 * 作用定位：OfficeTaskManager 增量编译门禁与返修状态机的边界稳定性单元测试。
 * 设计原因：精确覆盖返修预算耗尽、0 次预算、错误停滞检测、环境执行异常直挂、返修抛错保现场、Resume 重跑及编译中取消阻塞下游。
 */
import { describe, expect, it } from 'vitest';

import type { CompilationResult } from '../../../../src/framework/business';

import { OfficeTaskManager, type OfficeTask } from '../../../../src/framework/office/task-manager';

function makeCompileResult(partial: Partial<CompilationResult>): CompilationResult
{
  return {
    ok: false,
    blockedByStructure: false,
    scope: { changedFiles: ['a/index.ts'], changedModules: ['a'], ancestorModules: [], downstreamModules: [], orderedTargets: ['a'], outOfScopeFiles: [] },
    diagnostics: [],
    baselineCount: 0,
    durationMs: 3,
    checkedAt: '2026-12-16T00:00:00.000Z',
    ...partial,
  };
}

describe('OfficeTaskManager 编译门禁与返修闭环边界稳定性', () =>
{
  it('返修预算耗尽后挂起且不解锁下游；人工 Resume 后重置编译态并在通过时解锁下游', async () =>
  {
    const manager = new OfficeTaskManager();

    const events: OfficeTask[] = [];

    manager.Subscribe(task => events.push(task));

    let compileCount = 0;

    let repairCount = 0;

    let resumed = false;

    const [upstream, downstream] = manager.SubmitGraph([
      {
        id: 't-up',
        agentId: 'agent-1',
        workspaceInstanceId: 'ws-1',
        moduleIds: ['a'],
        goal: '实现模块 A',
        dependsOn: [],
        maxRepairAttempts: 2,
        Execute: async () => (resumed ? 'fixed-after-resume' : 'initial'),
        Compile: async (_task, result) =>
        {
          compileCount++;

          if (result === 'fixed-after-resume')
            return makeCompileResult({ ok: true });

          return makeCompileResult({ diagnostics: [{ kind: 'lint_failed', severity: 'error', moduleId: 'a', ruleId: 'lint/unit', message: `lint 失败第 ${compileCount} 轮` }] });
        },
        Repair: async () => { repairCount++; return 'still-broken'; },
      },
      {
        id: 't-down',
        agentId: 'agent-2',
        workspaceInstanceId: 'ws-1',
        moduleIds: ['b'],
        goal: '下游任务 B',
        dependsOn: ['t-up'],
        Execute: async () => 'down-ok',
      },
    ]);

    // 等待 t-up 进入 suspended
    await new Promise<void>(resolve => { const detach = manager.Subscribe(t => { if (t.id === 't-up' && t.state === 'suspended') { detach(); resolve(); } }); });

    expect(compileCount).toBe(3);

    expect(repairCount).toBe(2);

    const suspendedUp = manager.List().find(t => t.id === 't-up')!;

    expect(suspendedUp.compilation?.status).toBe('failed');

    expect(suspendedUp.compilation?.repairAttempts).toBe(2);

    expect(manager.List().find(t => t.id === 't-down')?.state).toBe('waiting');

    // Resume 后再次执行并编译通过，下游自动解锁完成
    resumed = true;

    manager.Resume('t-up', '已按架构师提示修正');

    expect(await upstream.done).toBe('fixed-after-resume');

    expect(await downstream.done).toBe('down-ok');

    expect(manager.List().find(t => t.id === 't-up')?.compilation?.status).toBe('passed');

    await manager.Close();
  });

  it('maxRepairAttempts=0 时首轮编译失败直接挂起，不触发 Repair', async () =>
  {
    const manager = new OfficeTaskManager();

    let repairCount = 0;

    manager.SubmitGraph([
      {
        id: 't-zero',
        agentId: 'agent-1',
        workspaceInstanceId: 'ws-1',
        goal: '零返修预算',
        dependsOn: [],
        maxRepairAttempts: 0,
        Execute: async () => 'out',
        Compile: async () => makeCompileResult({ diagnostics: [{ kind: 'lint_failed', severity: 'error', moduleId: 'a', ruleId: 'lint/check', message: '单次失败' }] }),
        Repair: async () => { repairCount++; return 'repaired'; },
      },
    ]);

    await new Promise<void>(resolve => { const detach = manager.Subscribe(t => { if (t.id === 't-zero' && t.state === 'suspended') { detach(); resolve(); } }); });

    expect(repairCount).toBe(0);

    expect(manager.List().find(t => t.id === 't-zero')?.compilation?.repairAttempts).toBe(0);

    await manager.Close();
  });

  it('连续两轮出现完全相同错误指纹时标记 stagnated 并向返修提示注入换方案警告', async () =>
  {
    const manager = new OfficeTaskManager();

    const repairInstructions: string[] = [];

    const sameDiag = [{ kind: 'lint_failed' as const, severity: 'error' as const, moduleId: 'a', ruleId: 'lint/rule', file: 'a/index.ts', message: '重复不变的错误' }];

    let attempt = 0;

    const [handle] = manager.SubmitGraph([
      {
        id: 't-stag',
        agentId: 'agent-1',
        workspaceInstanceId: 'ws-1',
        goal: '停滞检测',
        dependsOn: [],
        maxRepairAttempts: 3,
        Execute: async () => 'v0',
        Compile: async () => { attempt++; return attempt >= 3 ? makeCompileResult({ ok: true }) : makeCompileResult({ diagnostics: sameDiag }); },
        Repair: async task => { repairInstructions.push(task.instruction ?? ''); return 'v' + attempt; },
      },
    ]);

    await handle.done;

    expect(repairInstructions).toHaveLength(2);

    expect(repairInstructions[0]).not.toContain('未消除相同编译错误');

    expect(repairInstructions[1]).toContain('未消除相同编译错误');

    await manager.Close();
  });

  it('仅出现 execution_error（工具超时/环境故障）时直接挂起，不浪费 Agent 返修轮次', async () =>
  {
    const manager = new OfficeTaskManager();

    let repairCalled = false;

    manager.SubmitGraph([
      {
        id: 't-env',
        agentId: 'agent-1',
        workspaceInstanceId: 'ws-1',
        goal: '环境异常保护',
        dependsOn: [],
        maxRepairAttempts: 3,
        Execute: async () => 'done',
        Compile: async () => makeCompileResult({ diagnostics: [{ kind: 'execution_error', severity: 'error', moduleId: 'a', ruleId: 'lint/tsc', message: '检查超时（>5000ms）' }] }),
        Repair: async () => { repairCalled = true; return 'never'; },
      },
    ]);

    await new Promise<void>(resolve => { const detach = manager.Subscribe(t => { if (t.id === 't-env' && t.state === 'suspended') { detach(); resolve(); } }); });

    expect(repairCalled).toBe(false);

    expect(manager.List().find(t => t.id === 't-env')?.error).toContain('检查超时');

    await manager.Close();
  });

  it('返修过程中抛出异常时保留已累计的 compilation 状态与上次诊断，不回滚为 idle', async () =>
  {
    const manager = new OfficeTaskManager();

    manager.SubmitGraph([
      {
        id: 't-throw',
        agentId: 'agent-1',
        workspaceInstanceId: 'ws-1',
        goal: '返修异常现场保留',
        dependsOn: [],
        maxRepairAttempts: 2,
        Execute: async () => 'v0',
        Compile: async () => makeCompileResult({ diagnostics: [{ kind: 'lint_failed', severity: 'error', moduleId: 'a', ruleId: 'lint/x', message: '初轮错误' }] }),
        Repair: async () => { throw new Error('模型网络断开'); },
      },
    ]);

    await new Promise<void>(resolve => { const detach = manager.Subscribe(t => { if (t.id === 't-throw' && t.state === 'suspended') { detach(); resolve(); } }); });

    const record = manager.List().find(t => t.id === 't-throw')!;

    expect(record.error).toContain('模型网络断开');

    expect(record.compilation?.repairAttempts).toBe(1);

    expect(record.compilation?.lastResult?.diagnostics[0]?.message).toBe('初轮错误');

    await manager.Close();
  });

  it('在 compiling 阶段取消任务：立即中止编译信号、标记 cancelled 并级联阻塞下游', async () =>
  {
    const manager = new OfficeTaskManager();

    let compileSignalAborted = false;

    const [first, second] = manager.SubmitGraph([
      {
        id: 't-cancel',
        agentId: 'agent-1',
        workspaceInstanceId: 'ws-1',
        goal: '编译中取消',
        dependsOn: [],
        Execute: async () => 'ok',
        Compile: async (_task, _result, signal) => new Promise<CompilationResult>(resolve => { signal.addEventListener('abort', () => { compileSignalAborted = true; resolve(makeCompileResult({ ok: true })); }, { once: true }); }),
      },
      {
        id: 't-after',
        agentId: 'agent-2',
        workspaceInstanceId: 'ws-1',
        goal: '下游任务',
        dependsOn: ['t-cancel'],
        Execute: async () => 'never',
      },
    ]);

    await new Promise<void>(resolve => { const detach = manager.Subscribe(t => { if (t.id === 't-cancel' && t.state === 'compiling') { detach(); resolve(); } }); });

    manager.Cancel('t-cancel');

    await expect(first.done).rejects.toThrow('Task cancelled');

    await expect(second.done).rejects.toThrow('Blocked by task: t-cancel');

    expect(compileSignalAborted).toBe(true);

    expect(manager.List().find(t => t.id === 't-cancel')?.state).toBe('cancelled');

    expect(manager.List().find(t => t.id === 't-after')?.state).toBe('blocked');

    await manager.Close();
  });
});

const assignment = { id: 'first', agentId: 'worker', workspaceInstanceId: 'w', goal: '完成', dependsOn: [] };

const lintError = { kind: 'lint_failed', severity: 'error', moduleId: 'a', ruleId: 'lint/unit', message: '检查失败' } as const;

describe('编译门禁重入和并发压力', () =>
{
  it.each(['compiling', 'repair'])('在 %s 通知内同步取消，不再进入用户回调', async phase =>
  {
    const queue = new OfficeTaskManager();
    let starts = 0;
    queue.Subscribe(task =>
    {
      if (phase === 'compiling' ? task.state === 'compiling' : task.state === 'running' && task.compilation?.status === 'failed')
        queue.Cancel(task.id);
    });
    const [handle] = queue.SubmitGraph([{
      ...assignment,
      Execute: async () => 'initial',
      Compile: async () => { if (phase === 'compiling') starts++; return makeCompileResult({ diagnostics: [lintError] }); },
      Repair: async () => { starts++; return 'unexpected'; },
    }]);
    await expect(handle.done).rejects.toThrow('cancelled');
    await queue.Close();
    expect(starts).toBe(0);
    expect(queue.List()[0].state).toBe('cancelled');
  });

  it('编译回调和返修回调看到的状态与队列一致，复检异常保留诊断，恢复时清空旧轮次', async () =>
  {
    const queue = new OfficeTaskManager();
    const states: string[] = [];
    const stopped = new Promise<void>(resolve => queue.Subscribe(task => { if (task.state === 'suspended') resolve(); }));
    const [handle] = queue.SubmitGraph([{
      ...assignment,
      Execute: async task => task.attempt,
      Compile: async task =>
      {
        states.push(task.state);
        if (task.attempt === 2) return makeCompileResult({ ok: true });
        if (task.compilation?.repairAttempts) throw Error('复检启动失败');
        return makeCompileResult({ diagnostics: [lintError] });
      },
      Repair: async task => { states.push(task.state); return task.attempt; },
    }]);
    await stopped;
    const failure = queue.List()[0];
    queue.Resume(handle.id);
    const resumed = queue.List()[0];
    expect(await handle.done).toBe(2);
    await queue.Close();
    expect(states).toEqual(['compiling', 'running', 'compiling', 'compiling']);
    expect(failure.compilation).toMatchObject({ status: 'failed', repairAttempts: 1, lastResult: { diagnostics: [lintError] } });
    expect(resumed.compilation).toEqual({ status: 'idle', repairAttempts: 0, stagnated: false });
  });

  it.each([
    makeCompileResult({ ok: true, blockedByStructure: true }),
    makeCompileResult({ ok: true, diagnostics: [lintError] }),
    makeCompileResult({ diagnostics: [lintError, { ...lintError, kind: 'execution_error' }] }),
  ])('矛盾回执或工具异常不得放行或消耗返修预算 %#', async result =>
  {
    const queue = new OfficeTaskManager();
    let repairs = 0;
    const terminal = new Promise<OfficeTask>(resolve => queue.Subscribe(task => { if (task.state === 'completed' || task.state === 'suspended') resolve(task); }));
    queue.SubmitGraph([{ ...assignment, Execute: async () => 1, Compile: async () => result, Repair: async () => ++repairs }]);
    const task = await terminal;
    await queue.Close();
    expect(task.state).toBe('suspended');
    expect(repairs).toBe(0);
  });

  it('不同的 Lint 实际输出不误报停滞，重复的诊断才告警', async () =>
  {
    const queue = new OfficeTaskManager();
    const flags: boolean[] = [];
    const [handle] = queue.SubmitGraph([{
      ...assignment, maxRepairAttempts: 3, Execute: async () => 0,
      Compile: async (_, round) => round === 3 ? makeCompileResult({ ok: true }) : makeCompileResult({ diagnostics: [{ ...lintError, actual: round === 0 ? '文件 A' : '文件 B' }] }),
      Repair: async (task, round) => { flags.push(!!task.compilation?.stagnated); return round + 1; },
    }]);
    expect(await handle.done).toBe(3);
    await queue.Close();
    expect(flags).toEqual([false, false, true]);
  });

  it('不允许无限返修预算，也不留下半批任务', async () =>
  {
    const queue = new OfficeTaskManager();
    const node = { ...assignment, Execute: async () => 1 };
    for (const value of [Infinity, NaN, Number.MAX_SAFE_INTEGER + 1])
      expect(() => queue.SubmitGraph([node, { ...node, id: 'other', maxRepairAttempts: value }])).toThrow(/返修/);
    expect(queue.List()).toEqual([]);
    await queue.Close();
  });
});

it.each(['suspend', 'reassign'])('在 %s 中止回调内取消时最终状态不能被挂起覆盖', async action =>
{
  const queue = new OfficeTaskManager();
  const [handle] = queue.SubmitGraph([{
    ...assignment,
    Execute: async (task, signal) =>
    {
      signal.addEventListener('abort', () => queue.Cancel(task.id), { once: true });
      if (action === 'suspend') queue.Suspend(task.id, 'stop');
      else queue.Reassign(task.id, 'worker-b', 'desk-b');
      return 'stale';
    },
  }]);
  await expect(handle.done).rejects.toThrow('cancelled');
  await handle.drained;
  expect(queue.List()[0].state).toBe('cancelled');
  await queue.Close();
});

it('并发压力：逆序 DAG、异步交错、共享工位互斥、返修及取消的终态与独立计算一致', async () =>
{
  const rounds = Number(process.env.OFFICE_STRESS_ROUNDS ?? 32);
  const size = 64;
  expect(Number.isSafeInteger(rounds) && rounds > 0).toBe(true);
  for (let seed = 1; seed <= rounds; seed++)
  {
    const queue = new OfficeTaskManager();
    let state = seed;
    const random = (n: number) => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) % n;
    const busy = new Set<string>();
    const passed = new Set<string>();
    const expected: string[] = [];
    const violations: string[] = [];
    const started = new Set<string>();
    const checks = new Map<string, number>();
    const terminal = new Set<string>();
    const nodes = Array.from({ length: size }, (_, i) =>
    {
      const parents = i < 12 ? [] : [...new Set([random(i), random(i)])];
      const id = String(i);
      const agentId = 'a' + random(13);
      const exclusiveRoot = 'w' + random(8);
      const repairs = random(3);
      const cancel = random(11) === 0;
      expected.push(parents.some(p => expected[p] !== 'completed') ? 'blocked' : cancel ? 'cancelled' : 'completed');
      return {
        ...assignment, id, agentId, exclusiveRoot, dependsOn: parents.map(String),
        Execute: async () =>
        {
          if (started.has(id) || parents.some(p => !passed.has(String(p)))) violations.push('依赖或重复执行 ' + id);
          if (busy.has(agentId) || busy.has(exclusiveRoot)) violations.push('并发冲突 ' + id);
          busy.add(agentId);
          busy.add(exclusiveRoot);
          started.add(id);
          await Promise.resolve();
          return 0;
        },
        Compile: async (_task: OfficeTask, round: number) =>
        {
          checks.set(id, (checks.get(id) ?? 0) + 1);
          if (cancel || round === repairs)
          {
            busy.delete(agentId);
            busy.delete(exclusiveRoot);
            if (cancel) queue.Cancel(id);
            else passed.add(id);
            return makeCompileResult({ ok: true });
          }
          return makeCompileResult({ diagnostics: [lintError] });
        },
        Repair: async (_task: OfficeTask, round: number) => round + 1,
      };
    });
    queue.Subscribe(task =>
    {
      if (terminal.has(task.id)) violations.push('终态覆盖 ' + task.id);
      if (task.state === 'completed' || task.state === 'cancelled' || task.state === 'blocked') terminal.add(task.id);
      if (task.state === 'completed' && (task.compilation?.status !== 'passed' || checks.get(task.id) !== task.compilation.repairAttempts + 1))
        violations.push('编译次数 ' + task.id);
    });
    const handles = queue.SubmitGraph(nodes.reverse());
    const outcomes = await Promise.allSettled(handles.map(handle => handle.done));
    await Promise.all(handles.map(handle => handle.drained));
    await queue.Close();
    const label = 'seed=' + seed;
    expect(queue.List().reverse().map(task => task.state), label).toEqual(expected);
    expect(outcomes.reverse().map(result => result.status === 'fulfilled'), label).toEqual(expected.map(value => value === 'completed'));
    expect(terminal.size, label).toBe(size);
    expect(started.size, label).toBe(expected.filter(value => value !== 'blocked').length);
    expect(busy.size, label).toBe(0);
    expect(violations, label).toEqual([]);
  }
}, 60000);

it('初次排队通知中同步取消前置任务，每个后继仅收到一次阻塞终态', async () =>
{
  const queue = new OfficeTaskManager();
  const events: string[] = [];
  queue.Subscribe(task =>
  {
    events.push(task.id + ':' + task.state);
    if (task.id === 'first' && task.state === 'queued') queue.Cancel(task.id);
  });
  const node = { ...assignment, Execute: async () => 'unexpected' };
  const handles = queue.SubmitGraph([node, { ...node, id: 'child', dependsOn: ['first'] }, { ...node, id: 'last', dependsOn: ['child'] }]);
  await Promise.all(handles.map(handle => handle.drained));
  await queue.Close();
  expect(events.filter(event => event.endsWith(':blocked'))).toEqual(['child:blocked', 'last:blocked']);
});

it('越界清单与成功标记矛盾，必须挂起且不放行后继', async () =>
{
  const queue = new OfficeTaskManager();
  const result = makeCompileResult({ ok: true });
  result.scope = { ...result.scope, outOfScopeFiles: ['other/changed.ts'] };
  const firstFinish = new Promise<OfficeTask>(resolve => queue.Subscribe(task => { if (task.state === 'suspended' || task.state === 'completed') resolve(task); }));
  const node = { ...assignment, Execute: async () => 1, Compile: async () => result };
  queue.SubmitGraph([node, { ...node, id: 'next', dependsOn: ['first'] }]);
  const first = await firstFinish;
  await queue.Close();
  expect(first.state).toBe('suspended');
  expect(first.compilation?.status).toBe('blocked_by_structure');
  expect(first.error).toContain('other/changed.ts');
  expect(queue.List()[1].attempt).toBe(0);
});

it('返修已启动时取消，迟到的成功不能复检，同一工作树等实际退出才交接', async () =>
{
  const queue = new OfficeTaskManager();
  const calls: string[] = [];
  let entered!: () => void;
  let release!: () => void;
  const repairing = new Promise<void>(resolve => { entered = resolve; });
  const hold = new Promise<void>(resolve => { release = resolve; });
  const [first, next] = queue.SubmitGraph([
    { ...assignment, exclusiveRoot: 'shared', Execute: async () => 1,
      Compile: async () => { calls.push('compile'); return makeCompileResult({ diagnostics: [lintError] }); },
      Repair: async () => { entered(); await hold; calls.push('exited'); return 2; } },
    { ...assignment, id: 'next', agentId: 'other', exclusiveRoot: 'shared', Execute: async () => { calls.push('next'); return 3; } },
  ]);
  await repairing;
  queue.Cancel(first.id);
  await expect(first.done).rejects.toThrow('cancelled');
  const before = queue.List()[1].state;
  release();
  await first.drained;
  await next.done;
  await queue.Close();
  expect(before).toBe('queued');
  expect(calls).toEqual(['compile', 'exited', 'next']);
  expect(queue.List()[0].state).toBe('cancelled');
});
