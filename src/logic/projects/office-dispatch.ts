/**
 * 作用定位：将本轮模型派发连接到 Office 队列；成员复用岗位身份、动态权限及独立工作树。
 * 设计原因：通过成员自己的能力配置执行并共享 Office 权限，限制递归派发并在父任务结束时排空子运行。
 */
import crypto from 'node:crypto';

import fs from 'node:fs/promises';

import path from 'node:path';

import { createReadStream } from 'node:fs';

import { Office, type MainTaskCommands, type OfficeTask } from '../../framework/office';

import type { CompilationResult, ModuleCompilerPort, ModuleContextPack, WorkspaceInstance } from '../../framework/business';

import { CbimModuleCompiler } from '../../resource/cbim';

import { AgentRole } from '../../framework/cability/agent';

import type { AgentPermission } from '../../framework/cability/organization';

import type { OfficeDispatchInput, OfficeOperations } from './office-operations';

/** 批量任务图中的单条任务定义：员工 + 模块列表 + 目标与依赖。 */
export interface OfficeBatchTaskInput extends OfficeDispatchInput
{
  id: string;

  dependsOn?: readonly string[];
}

/** 成员引擎由应用注入；子运行使用自己的岗位模型而非模型参数指定的账号。 */
export type OfficeMemberRunner = (role: AgentRole, goal: string, root: string, taskId: string, signal: AbortSignal, readPermission: () => AgentPermission, report: (seq: number, kind: 'message' | 'summary', count: number) => void, operations: OfficeOperations, agentInstanceId: string, projectRoot: string) => Promise<{ text: string; issues?: string[]; goalAchieved?: boolean }>;

function formatModuleContext(pack: ModuleContextPack, acceptanceCriteria?: readonly string[]): string
{
  const lines: string[] = [];

  if (pack.targets.length > 0)
  {
    lines.push('【本次任务授权模块（仅修改以下模块内部，不得越界）】');

    for (const target of pack.targets)
    {
      lines.push(`- ${target.id}「${target.name}」${target.layer ? `（层：${target.layer}）` : ''}：${target.summary}`);

      if (target.knowledge.lessons)
        lines.push(`  纠正过的错误：${target.knowledge.lessons}`);

      if (target.knowledge.deliberate)
        lines.push(`  刻意行为：${target.knowledge.deliberate}`);

      if (target.knowledge.contract)
        lines.push(`  对外契约：${target.knowledge.contract}`);

      if (target.knowledge.standard)
        lines.push(`  标准：${target.knowledge.standard}`);

      if (target.knowledge.workflow)
        lines.push(`  工作流：${target.knowledge.workflow}`);
    }
  }

  if (pack.dependencies.length > 0)
  {
    lines.push('【直接依赖模块公开面（只使用公开契约，不读内部实现）】');

    for (const dep of pack.dependencies)
      lines.push(`- ${dep.id}「${dep.name}」公开面 [${dep.public.join(', ')}]${dep.contract ? `：${dep.contract}` : ''}`);
  }

  if (acceptanceCriteria?.length)
  {
    lines.push('【验收标准（需同时满足目标完成与增量编译通过）】');

    for (const item of acceptanceCriteria)
      lines.push(`- ${item}`);
  }

  return lines.join('\n');
}

function formatCompilationDiagnostics(compilation: CompilationResult): string
{
  const errors = compilation.diagnostics.filter(item => item.severity === 'error');

  return errors.map((item, index) => `${index + 1}. [${item.ruleId}] 模块 ${item.moduleId}${item.file ? ` (${item.file}${item.line ? ':' + item.line : ''})` : ''}：${item.message}${item.actual ? `\n   实际：${item.actual}` : ''}${item.expected ? `\n   期望：${item.expected}` : ''}${item.suggestion ? `\n   建议：${item.suggestion}` : ''}`).join('\n');
}

const ignoredSnapshotDirs = new Set(['.git', 'node_modules', 'dist', 'build', 'out', '.vite', 'test-results', '.worktrees', '.cindy-worktrees', '__pycache__']);

/** 从实际工作树采集改动基线，文件身份与 Git 暂存状态、时间戳和路径转义无关。 */
async function snapshotProjectFiles(root: string, signal: AbortSignal): Promise<Map<string, string>>
{
  const result = new Map<string, string>();

  async function visit(relativeDir: string): Promise<void>
  {
    signal.throwIfAborted();

    const entries = await fs.readdir(path.join(root, relativeDir), { withFileTypes: true });

    for (const entry of entries)
    {
      signal.throwIfAborted();

      const child = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;

      if (ignoredSnapshotDirs.has(entry.name) || child === '.cbim/local')
        continue;

      const full = path.join(root, child);

      if (entry.isDirectory())
        await visit(child);
      else if (entry.isSymbolicLink())
        result.set(child, 'link:' + await fs.readlink(full));
      else if (entry.isFile())
      {
        const hash = crypto.createHash('sha256');

        for await (const chunk of createReadStream(full, { signal }))
          hash.update(chunk);

        result.set(child, hash.digest('hex'));
      }
    }
  }

  await visit('');

  return result;
}

function diffProjectSnapshots(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[]
{
  const changed: string[] = [];

  for (const [file, hash] of after)
    if (before.get(file) !== hash)
      changed.push(file);

  for (const file of before.keys())
    if (!after.has(file))
      changed.push(file);

  return changed.sort();
}

/** 单次主消息的调度桥，限制循环委派、强制执行增量编译与自动返修，并在结束时排空子运行。 */
export class OfficeDispatch
{
  /** 本轮派发总量，阻止模型无界递归。 */
  private _count = 0;

  /** 等待结束的本轮子运行。 */
  private readonly _pending = new Set<Promise<unknown>>();

  /** 运行身份、目录、任务命令与增量编译器来自宿主，不接受模型替换。 */
  public constructor(private readonly _office: Office, private readonly _root: string, private readonly _commands: MainTaskCommands, private readonly _run: OfficeMemberRunner, private readonly _signal: AbortSignal, private readonly _compiler: ModuleCompilerPort = new CbimModuleCompiler(), private readonly _detectChangedFiles?: (root: string) => Promise<string[]>, private readonly _maxRepairAttempts = 2)
  {
  }

  /** 所有入口都登记完整的派发生命周期，含等待归还工位。 */
  private Track<T>(pending: Promise<T>): Promise<T>
  {
    this._pending.add(pending);

    void pending.finally(() => this._pending.delete(pending)).catch(() => { });

    return pending;
  }

  /** 递归派发继续使用当前主轮信号及祖先链。 */
  public Operations(ancestors: readonly string[] = [], parentTaskId?: string): OfficeOperations
  {
    return {
      Inspect: () => ({ permission: this._office.permission, organization: this._office.organization.children, workspaces: this._office.project.DescribeWorkspaces(), tasks: this._office.ListTasks() }),
      Dispatch: (input, signal) => { const id = crypto.randomUUID(); return this.DispatchBatch([{ ...input, id, dependsOn: [] }], signal, ancestors, parentTaskId).then(results => results[id]); }
    };
  }

  /** 等待清理期间新受理的嵌套派发也退出。 */
  public async Drain(): Promise<void>
  {
    while (this._pending.size)
      await Promise.allSettled([...this._pending]);
  }

  /** 主轮和调用方任意一方取消，都必须中止整个批次。 */
  public DispatchBatch(plan: readonly OfficeBatchTaskInput[], signal = this._signal, ancestors: readonly string[] = [], parentTaskId?: string): Promise<Record<string, unknown>>
  {
    return this.Track(this.RunBatch(plan, AbortSignal.any([this._signal, signal]), ancestors, parentTaskId));
  }

  /** 在第一次等待前检查并复制全部输入，避免批量派发绕过配额或使用已变更的授权。 */
  private Prepare(item: OfficeBatchTaskInput, ancestors: readonly string[])
  {
    if (ancestors.includes(item.memberId))
      throw Error('拒绝循环派发给祖先岗位：' + item.memberId);

    if (!item.directory || path.isAbsolute(item.directory) || item.directory.split(/[\\/]/).some(part => part === '..' || part.toLowerCase() === '.cbim'))
      throw Error('派发目录必须是工作树中的业务相对路径：' + item.directory);

    const member = this._office.organization.FindMember(item.memberId);

    if (!member?.available || !member.model.engine || !member.model.profileId || !member.model.modelId)
      throw Error(member?.reason ?? '岗位未配置可用引擎和模型');

    const graph = this._office.project.moduleGraph;

    const moduleIds = item.moduleIds?.length ? [...new Set(item.moduleIds)] : graph ? [item.workspaceId] : [];

    for (const id of moduleIds)
      if (!graph || !Object.hasOwn(graph.modules, id))
        throw Error('未知或未接入的授权模块：' + id);

    return { ...structuredClone(item), moduleIds, member: structuredClone(member) };
  }

  /** 核对实际执行前的角色、业务定义和动态权限，返修时也要重查。 */
  private CheckAssignment(item: ReturnType<OfficeDispatch['Prepare']>, permission: AgentPermission, signal: AbortSignal)
  {
    signal.throwIfAborted();

    if (this._office.permission !== permission || permission === 'read')
      throw Error('Office 权限已变更，请重新请求派发');

    const project = this._office.project;

    if (!project.FindWorkspace(item.workspaceId) || JSON.stringify(this._office.organization.FindMember(item.memberId)) !== JSON.stringify(item.member) || item.moduleIds.some(id => !Object.hasOwn(project.moduleGraph?.modules ?? {}, id)))
      throw Error('业务或岗位定义已变化，请重新 inspect 后派发');
  }

  /** 使用冻结的岗位和本轮工位执行一次交付，关闭成员引擎后再进入编译阶段。 */
  private async RunMember(task: OfficeTask, agent: ReturnType<Office['members']['GetMember']>, desk: WorkspaceInstance, item: ReturnType<OfficeDispatch['Prepare']>, signal: AbortSignal, ancestors: readonly string[], compilation?: CompilationResult)
  {
    const member = item.member;

    const context = this._office.project.BuildModuleContext(item.moduleIds);

    const header = context ? formatModuleContext(context, task.acceptanceCriteria) : '';

    let prompt = header ? header + '\n\n【任务目标】\n' + task.goal : task.goal;

    if (compilation)
    {
      const note = task.compilation?.stagnated ? '\n注意：上一轮返修未消除相同错误，请先定位根因再更换修复方案。' : '';

      prompt += `\n\n【增量编译未通过（第 ${task.compilation?.repairAttempts} 次返修），请根据以下诊断修复后重新交付】${note}\n${formatCompilationDiagnostics(compilation)}`;
    }

    const role = new AgentRole({ id: member.id, name: member.name, position: member.position, instructions: member.position, model: member.model, skills: member.skills, connectorIds: member.connectorIds }, { workspaceId: this._office.workspaceId, taskId: task.id });

    try
    {
      const { engine } = await agent.Open(role, { parameters: signal, CreateEngine: async (stop, id, childRole, report, ReadPermission) => ({ session: () => this._run(childRole, prompt, desk.directory, task.id, stop, ReadPermission, report, this.Operations([...ancestors, member.id], task.id), id, desk.projectRoot), Close: async () => { } }) });

      signal.throwIfAborted();

      const result = await engine();

      signal.throwIfAborted();

      return { taskId: task.id, agentId: agent.id, memberId: member.id, moduleIds: item.moduleIds, directory: desk.directory, status: 'completed', summary: result.text, goalAchieved: result.goalAchieved ?? !!result.text.trim(), issues: result.issues ?? [], merged: false, compilation: undefined as CompilationResult | undefined };
    }
    finally
    {
      await agent.Close();
    }
  }

  /** 批内的基线属于具体任务，首次执行时采集，返修时沿用。 */
  private async RunBatch(plan: readonly OfficeBatchTaskInput[], signal: AbortSignal, ancestors: readonly string[], parentTaskId?: string): Promise<Record<string, unknown>>
  {
    signal.throwIfAborted();

    const permission = this._office.permission;

    if (permission === 'read')
      throw Error('只读权限不能派发执行任务');

    if (ancestors.length >= 8 || this._count + plan.length > 32)
      throw Error('拒绝超过本轮派发深度或总量上限');

    if (!plan.length || new Set(plan.map(item => item.id)).size !== plan.length)
      throw Error('Empty graph or duplicate task ID');

    const items = new Map(plan.map(input => [input.id, this.Prepare(input, ancestors)]));

    this._count += items.size;

    const opened: WorkspaceInstance[] = [];

    const baselines = new Map<string, Map<string, string>>();

    const shouldCompile = !!this._office.project.moduleGraph;

    type Receipt = Awaited<ReturnType<OfficeDispatch['RunMember']>>;

    let handles: ReturnType<MainTaskCommands['SubmitTaskGraph']> = [];

    const cancelAll = () => { for (const handle of handles) if (this._office.ListTasks().some(task => task.id === handle.id && !['completed', 'cancelled', 'blocked'].includes(task.state))) this._commands.Cancel(handle.id); };

    let detach: (() => void) | undefined;

    try
    {
      const nodes = [];

      for (const item of items.values())
      {
        signal.throwIfAborted();

        const desk = await this._office.OpenWorkspace(item.workspaceId, this._root, item.directory);

        opened.push(desk);

        this.CheckAssignment(item, permission, signal);

        nodes.push({ id: item.id, memberId: item.memberId, workspaceInstanceId: desk.instanceId, moduleIds: item.moduleIds.length ? item.moduleIds : undefined, goal: item.goal, acceptanceCriteria: item.acceptanceCriteria, dependsOn: item.dependsOn ?? [], parentTaskId });
      }

      for (const item of items.values())
      {
        this.CheckAssignment(item, permission, signal);

        if (ancestors.length)
        {
          const target = this._office.members.GetMember(item.memberId);

          if (this._office.ListTasks().some(task => task.agentId === target.id && ['waiting', 'queued', 'running', 'compiling'].includes(task.state)))
            throw Error('目标岗位正在执行其他任务，拒绝嵌套等待以避免成员互相阻塞');
        }
      }

      const execute = async (task: OfficeTask, agent: ReturnType<Office['members']['GetMember']>, desk: WorkspaceInstance, taskSignal: AbortSignal, repair?: CompilationResult) => { const item = items.get(task.id)!; const childSignal = AbortSignal.any([signal, taskSignal]); this.CheckAssignment(item, permission, childSignal); if (!repair && shouldCompile && !this._detectChangedFiles) baselines.set(task.id, await snapshotProjectFiles(desk.projectRoot, childSignal)); this.CheckAssignment(item, permission, childSignal); return this.RunMember(task, agent, desk, item, childSignal, ancestors, repair); };

      const compile = async (task: OfficeTask, result: Receipt, desk: WorkspaceInstance, taskSignal: AbortSignal) => { const childSignal = AbortSignal.any([signal, taskSignal]); const root = desk.projectRoot; const changedFiles = this._detectChangedFiles ? await this._detectChangedFiles(root) : diffProjectSnapshots(baselines.get(task.id)!, await snapshotProjectFiles(root, childSignal)); childSignal.throwIfAborted(); const compilation = await this._compiler.CompileChanges({ root, allowedModules: task.moduleIds, changedFiles, includeSlow: true, gate: true }, childSignal); childSignal.throwIfAborted(); result.compilation = compilation; return compilation; };

      const submitted = this._commands.SubmitTaskGraph<Receipt>(nodes, execute, {
        IsGoalAchieved: result => result.goalAchieved,
        maxRepairAttempts: this._maxRepairAttempts,
        isolateChanges: shouldCompile && !this._detectChangedFiles,
        Compile: shouldCompile ? compile : undefined,
        Repair: (task, agent, desk, _previous, compilation, taskSignal) => execute(task, agent, desk, taskSignal, compilation)
      });

      handles = submitted;

      const failed = new Promise<never>((_resolve, reject) => { detach = this._office.Subscribe(event => { if (event.type === 'task' && items.has(event.task.id) && event.task.state === 'suspended') reject(Error(event.task.error ?? '成员执行失败')); }); });

      signal.addEventListener('abort', cancelAll, { once: true });

      signal.throwIfAborted();

      const suspended = this._office.ListTasks().find(task => items.has(task.id) && task.state === 'suspended');

      if (suspended)
        throw Error(suspended.error ?? '成员执行失败');

      const receipts = await Promise.race([Promise.all(submitted.map(handle => handle.done)), failed]);

      return Object.fromEntries(receipts.map(receipt => [receipt.taskId, receipt]));
    }
    finally
    {
      detach?.();

      signal.removeEventListener('abort', cancelAll);

      cancelAll();

      await Promise.allSettled(handles.map(handle => handle.drained));

      const releases = await Promise.allSettled(opened.map(desk => desk.Close()));

      const failures = releases.filter(result => result.status === 'rejected');

      if (failures.length)
        throw new AggregateError(failures.map(result => result.reason), 'Office 工位归还失败');
    }
  }
}
