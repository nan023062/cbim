/**
 * 作用定位：Office 的任务分配与执行队列。任务记录绑定实际 Agent、工位实例和目标。
 * 设计原因：对实际 Agent 串行分配任务并维护依赖状态，执行终态不自动等同于业务验收。
 */
import { changeEvents } from '../events';

import type { CompilationResult } from '../business';

export interface TaskCompilationState
{
  readonly status: 'idle' | 'compiling' | 'passed' | 'failed' | 'blocked_by_structure';

  readonly repairAttempts: number;

  readonly stagnated?: boolean;

  readonly lastResult?: CompilationResult;
}

export interface OfficeTask
{
  readonly id: string;

  readonly agentId: string;

  readonly workspaceInstanceId: string;

  readonly moduleIds?: readonly string[];

  readonly goal: string;

  readonly acceptanceCriteria?: readonly string[];

  readonly parentTaskId?: string;

  readonly dependsOn: readonly string[];

  readonly state: 'waiting' | 'blocked' | 'queued' | 'running' | 'compiling' | 'completed' | 'suspended' | 'cancelled';

  readonly error?: string;

  readonly instruction?: string;

  readonly attempt: number;

  readonly compilation?: TaskCompilationState;
}

/** 运行回调只接收本轮任务快照，验收判定由调用方提供。 */
interface TaskActions<T>
{
  /** 执行首次交付或恢复后的新一轮。 */
  Execute(task: OfficeTask, signal: AbortSignal): Promise<T>;

  /** 依据本轮最新产物核验目标。 */
  IsGoalAchieved?(result: T): boolean;

  /** 初次交付与每次返修后都必须重新检查。 */
  Compile?(task: OfficeTask, result: T, signal: AbortSignal): Promise<CompilationResult>;

  /** 只在存在可返修诊断且尚有预算时调用。 */
  Repair?(task: OfficeTask, result: T, compilation: CompilationResult, signal: AbortSignal): Promise<T>;

  /** 自动快照只允许同一工作树的一个同级任务写入。 */
  exclusiveRoot?: string;

  /** 每次人工恢复后重新计算的返修上限。 */
  maxRepairAttempts?: number;
}

interface Job
{
  /** 取消结果和真正退出可能发生在不同时间。 */
  run?: Promise<void>;

  /** 由工作树宿主指定的互斥范围。 */
  exclusiveRoot?: string;

  controller?: AbortController;

  Start(task: OfficeTask, signal: AbortSignal): Promise<void>;

  Reject(reason: Error): void;
}

export class OfficeTaskManager
{
  private readonly records = new Map<string, OfficeTask>();

  private readonly jobs = new Map<string, Job>();

  private readonly running = new Map<string, Promise<void>>();

  /** 持有写入权直到编译或取消清理结束。 */
  private readonly _busyRoots = new Set<string>();

  private readonly changes = changeEvents<OfficeTask>();

  private closed = false;

  public readonly Subscribe = this.changes.Subscribe;

  public List()
  {
    return [...this.records.values()];
  }

  public SubmitGraph<T>(nodes: readonly (Omit<OfficeTask, 'state' | 'error' | 'attempt' | 'compilation'> & TaskActions<T>)[])
  {
    if (this.closed)
      throw Error('Office task queue is closed');

    const ids = new Set(nodes.map(node => node.id));

    if (!nodes.length || ids.size !== nodes.length)
      throw Error('Empty graph or duplicate task ID');

    const successors = new Map<string, string[]>();

    const remaining = new Map<string, number>();

    const ready: string[] = [];

    for (const node of nodes)
    {
      if (node.maxRepairAttempts !== undefined && !Number.isSafeInteger(Math.floor(node.maxRepairAttempts)))
        throw Error('返修次数必须为有限的安全数值');

      if (!node.id.trim() || this.records.has(node.id) || !node.goal.trim())
        throw Error('Invalid task ID or goal: ' + node.id);

      if (node.parentTaskId !== undefined && !ids.has(node.parentTaskId) && !this.records.has(node.parentTaskId))
        throw Error('Unknown parent task: ' + node.parentTaskId);

      remaining.set(node.id, node.dependsOn.length);

      if (!node.dependsOn.length)
        ready.push(node.id);

      for (const id of node.dependsOn)
      {
        if (!ids.has(id))
          throw Error('Missing dependency: ' + id);

        const children = successors.get(id) ?? [];

        children.push(node.id);

        successors.set(id, children);
      }
    }

    for (const id of ready)
    {
      for (const child of successors.get(id) ?? [])
      {
        const count = remaining.get(child)! - 1;

        remaining.set(child, count);

        if (!count)
          ready.push(child);
      }
    }

    if (ready.length !== nodes.length)
      throw Error('Task dependency cycle');

    const handles = nodes.map(({ Execute, Compile, Repair, IsGoalAchieved, exclusiveRoot, maxRepairAttempts, ...assignment }) => { const dependsOn = Object.freeze([...assignment.dependsOn]); const moduleIds = assignment.moduleIds ? Object.freeze([...assignment.moduleIds]) : undefined; const acceptanceCriteria = assignment.acceptanceCriteria ? Object.freeze([...assignment.acceptanceCriteria]) : undefined; const task: OfficeTask = Object.freeze({ ...assignment, moduleIds, acceptanceCriteria, dependsOn, attempt: 0, state: dependsOn.length ? 'waiting' : 'queued', compilation: Compile ? Object.freeze({ status: 'idle' as const, repairAttempts: 0 }) : undefined }); this.records.set(task.id, task); return this.Register(task, { Execute, Compile, Repair, IsGoalAchieved, exclusiveRoot, maxRepairAttempts }); });

    // 初次通知可以同步触发取消、阻塞或新一轮调度，不能把新的终态重发为初始事件。
    const initial = handles.map(handle => this.records.get(handle.id)!);

    for (const task of initial)
      if (this.records.get(task.id) === task)
        this.changes.Emit(task);

    this.Schedule();

    return handles;
  }

  /** 用户收到取消回执后，运行中的检查仍可能在清理资源。 */
  private Register<T>(task: OfficeTask, actions: TaskActions<T>)
  {
    let job!: Job;

    const done = new Promise<T>((resolve, reject) => { job = { exclusiveRoot: actions.exclusiveRoot, Reject: reject, Start: (current, signal) => this.RunAttempt(current, actions, signal, resolve) }; });

    const drained = done.then(() => job.run, () => job.run).then(() => { });

    this.jobs.set(task.id, job);

    return { id: task.id, done, drained };
  }

  /** 同步订阅者可以在通知中取消或改派，所有外部回调前后都要复核本轮信号。 */
  private async RunAttempt<T>(current: OfficeTask, actions: TaskActions<T>, signal: AbortSignal, resolve: (value: T) => void): Promise<void>
  {
    let active = current;

    const budget = Math.max(0, Math.floor(actions.maxRepairAttempts ?? 2));

    let repairAttempts = 0;

    let previousFingerprint = '';

    try
    {
      signal.throwIfAborted();

      let result = await actions.Execute(current, signal);

      signal.throwIfAborted();

      while (actions.Compile)
      {
        active = this.Update({ ...active, compilation: Object.freeze({ status: 'compiling', repairAttempts, lastResult: active.compilation?.lastResult }) }, 'compiling');

        signal.throwIfAborted();

        const compilation = await actions.Compile(active, result, signal);

        signal.throwIfAborted();

        const errors = compilation.diagnostics.filter(item => item.severity === 'error');

        const outside = compilation.scope.outOfScopeFiles;

        const blocked = compilation.blockedByStructure || outside.length > 0;

        if (compilation.ok === true && !blocked && !errors.length)
        {
          active = { ...active, compilation: Object.freeze({ status: 'passed', repairAttempts, lastResult: compilation }) };

          break;
        }

        const fingerprint = errors.map(item => JSON.stringify([item.moduleId, item.ruleId, item.file, item.line, item.kind, item.message, item.actual, item.expected])).sort().join('\n');

        const stagnated = !!fingerprint && fingerprint === previousFingerprint;

        previousFingerprint = fingerprint;

        const canRepair = compilation.ok === false && !blocked && errors.length > 0 && !errors.some(item => item.kind === 'execution_error');

        if (!canRepair || !actions.Repair || repairAttempts >= budget)
        {
          const boundary = outside.length ? '任务修改了授权模块范围之外的文件：' + outside.slice(0, 4).join('、') : '';

          const reason = errors.slice(0, 4).map(item => item.message).join('；') || boundary || (blocked ? '存在待架构师确认的结构阻塞' : '增量编译未通过');

          this.Update({ ...active, compilation: Object.freeze({ status: blocked ? 'blocked_by_structure' : 'failed', repairAttempts, stagnated, lastResult: compilation }) }, 'suspended', reason);

          return;
        }

        repairAttempts++;

        const summary = errors.slice(0, 6).map(item => `[${item.ruleId}] ${item.moduleId}: ${item.message}`).join('\n');

        const hint = stagnated ? '注意：上轮返修未消除相同编译错误，请核对根因并换方案修复。\n' : '';

        const instruction = `增量编译失败（第 ${repairAttempts} 次返修）：\n${hint}${summary}`;

        active = this.Update({ ...active, instruction, compilation: Object.freeze({ status: 'failed', repairAttempts, stagnated, lastResult: compilation }) }, 'running');

        signal.throwIfAborted();

        result = await actions.Repair(active, result, compilation, signal);

        signal.throwIfAborted();
      }

      if (actions.IsGoalAchieved && !actions.IsGoalAchieved(result))
      {
        signal.throwIfAborted();

        this.Update(active, 'suspended', '任务目标未完成');

        return;
      }

      signal.throwIfAborted();

      this.jobs.delete(active.id);

      this.Update(active, 'completed');

      resolve(result);
    }
    catch (error)
    {
      if (signal.aborted)
        return;

      if (active.compilation?.status === 'compiling')
        active = { ...active, compilation: Object.freeze({ ...active.compilation, status: 'failed' }) };

      this.Update(active, 'suspended', String(error));
    }
  }

  private Mutable(id: string)
  {
    const task = this.records.get(id);

    if (!task || !this.jobs.has(id))
      throw Error('Task is unknown or already terminal: ' + id);

    return task;
  }

  public Suspend(id: string, reason: string)
  {
    const task = this.Mutable(id);

    if (task.state === 'suspended')
      return;

    this.jobs.get(id)!.controller?.abort(reason);

    // abort 会同步回调，允许它先取消或改派任务，旧快照不得覆盖新状态。
    if (this.records.get(id) === task)
      this.Update(task, 'suspended', reason);
  }

  public Resume(id: string, instruction?: string)
  {
    const task = this.Mutable(id);

    if (task.state !== 'suspended')
      throw Error('Task must be suspended before resuming');

    const compilation = task.compilation ? Object.freeze({ status: 'idle' as const, repairAttempts: 0, stagnated: false }) : undefined;

    this.Update({ ...task, instruction, compilation }, 'waiting');

    this.Schedule();
  }

  public Reassign(id: string, agentId: string, workspaceInstanceId: string)
  {
    const task = this.Mutable(id);

    this.jobs.get(id)!.controller?.abort();

    if (this.records.get(id) === task)
      this.Update({ ...task, agentId, workspaceInstanceId }, 'suspended', 'Task reassigned');
  }

  public Cancel(id: string)
  {
    const task = this.Mutable(id);

    const job = this.jobs.get(id)!;

    this.jobs.delete(id);

    const reason = Error('Task cancelled');

    job.controller?.abort(reason);

    this.Update(task, 'cancelled', reason.message);

    job.Reject(reason);

    this.Schedule();
  }

  public async Close()
  {
    this.closed = true;

    for (const id of this.jobs.keys())
      this.Cancel(id);

    await Promise.all(this.running.values());
  }

  private scheduling = false;

  private dirty = false;

  private Schedule()
  {
    this.dirty = true;

    if (this.closed || this.scheduling)
      return;

    this.scheduling = true;

    try
    {
      while (this.dirty && !this.closed)
      {
        this.dirty = false;

        for (const [id, job] of this.jobs)
        {
          const task = this.records.get(id)!;

          const dependencies = task.dependsOn.map(parent => this.records.get(parent)!);

          const blocked = dependencies.find(parent => parent.state === 'blocked' || parent.state === 'cancelled');

          if (blocked)
          {
            this.jobs.delete(id);

            const reason = Error('Blocked by task: ' + blocked.id);

            this.Update(task, 'blocked', reason.message);

            job.Reject(reason);

            this.dirty = true;

            continue;
          }

          if (task.state === 'waiting' && dependencies.every(parent => parent.state === 'completed'))
          {
            this.Update(task, 'queued');

            this.dirty = true;

            continue;
          }

          if (task.state !== 'queued' || job.controller || this.running.has(task.agentId) || (job.exclusiveRoot && this._busyRoots.has(job.exclusiveRoot)))
            continue;

          const controller = new AbortController();

          job.controller = controller;

          const current = Object.freeze({ ...task, state: 'running' as const, attempt: task.attempt + 1 });

          const run = Promise.resolve().then(() => job.Start(current, controller.signal)).finally(() => { job.controller = undefined; if (job.exclusiveRoot) this._busyRoots.delete(job.exclusiveRoot); this.running.delete(current.agentId); this.Schedule(); });

          job.run = run;

          if (job.exclusiveRoot)
            this._busyRoots.add(job.exclusiveRoot);

          this.running.set(current.agentId, run);

          this.Update(current, 'running');
        }
      }
    }
    finally
    {
      this.scheduling = false;
    }
  }

  private Update(task: OfficeTask, state: OfficeTask['state'], error?: string)
  {
    const compilation = task.compilation?.status === 'compiling' && (state === 'cancelled' || state === 'suspended') ? Object.freeze({ ...task.compilation, status: 'failed' as const }) : task.compilation;

    const snapshot = Object.freeze({ ...task, state, error, compilation });

    this.records.set(task.id, snapshot);

    this.changes.Emit(snapshot);

    return snapshot;
  }
}
