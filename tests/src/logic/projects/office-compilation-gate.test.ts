/**
 * 作用定位：Office 多模块任务派发、强制增量编译停机门禁、并行 DAG 与跨项目员工组织移植集成测试。
 * 设计原因：真实驱动 Office + OfficeDispatch + CbimModuleCompiler + OrganizationDirectory，验证目标完成+编译通过双条件停机及零记忆泄漏移植。
 */
import { execFileSync } from 'node:child_process';

import fs from 'node:fs/promises';

import os from 'node:os';

import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { Project } from '../../../../src/framework/business';

import { Organization } from '../../../../src/framework/cability/organization';

import { PortableTeamTools } from '../../../../src/framework/cability/team';

import { Office } from '../../../../src/framework/office';

import { CbimModuleCompiler, CbimProjectStore } from '../../../../src/resource/cbim';

import { OfficeDispatch } from '../../../../src/logic/projects/office-dispatch';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string>
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));

  tempDirs.push(dir);

  return dir;
}

afterEach(async () =>
{
  while (tempDirs.length)
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => { });
});

async function setupLayeredProject(root: string)
{
  const signer = CbimProjectStore.GenerateArchitectKeyPair('linan');

  await CbimProjectStore.InitProject(root, {
    name: 'studio-app',
    architects: [{ name: signer.name, key: signer.publicKeyBase64 }],
    layers: [
      { id: 'feature', name: '业务特性', summary: '', uses: ['core'], within: true, free: false, observe: false },
      { id: 'core', name: '核心层', summary: '', uses: [], within: true, free: false, observe: false },
    ],
  });

  const checkCmd = `node -e "const fs=require('fs');const s=fs.readFileSync('index.ts','utf8');if(s.includes('TODO_FAIL')){console.error('Lint failed: TODO_FAIL');process.exit(1)}"`;

  await CbimProjectStore.ProposeChange(root, { action: 'create', id: 'core', name: '核心', summary: '共享纯算法', layer: 'core', public: ['index.ts'], checks: [{ id: 'clean', what: '禁止 TODO_FAIL', run: checkCmd }], mode: 'strict', risk: 'low', knowledge: { duty: '提供基础函数', contract: 'export compute()' }, why: '核心层' });

  await CbimProjectStore.ProposeChange(root, { action: 'create', id: 'feature-a', name: '特性 A', summary: '业务模块 A', layer: 'feature', public: ['index.ts'], dependsOn: [{ on: 'core', why: '复用算法' }], checks: [{ id: 'clean', what: '禁止 TODO_FAIL', run: checkCmd }], mode: 'strict', risk: 'low', knowledge: { duty: '实现特性 A', lessons: '禁止残留 TODO_FAIL 标记' }, why: '特性 A' });

  await CbimProjectStore.ProposeChange(root, { action: 'create', id: 'feature-b', name: '特性 B', summary: '业务模块 B', layer: 'feature', public: ['index.ts'], dependsOn: [{ on: 'core', why: '复用算法' }], checks: [{ id: 'clean', what: '禁止 TODO_FAIL', run: checkCmd }], mode: 'strict', risk: 'low', knowledge: { duty: '实现特性 B' }, why: '特性 B' });

  await fs.writeFile(path.join(root, 'core', 'index.ts'), 'export const compute = (n: number) => n * 2;\n', 'utf8');

  await fs.writeFile(path.join(root, 'feature-a', 'index.ts'), `import { compute } from '../core/index';\nexport const runA = () => compute(1);\n`, 'utf8');

  await fs.writeFile(path.join(root, 'feature-b', 'index.ts'), `import { compute } from '../core/index';\nexport const runB = () => compute(2);\n`, 'utf8');

  return CbimProjectStore.Confirm(root, [], signer);
}

function createTestOffice(root: string, loaded: Awaited<ReturnType<typeof CbimProjectStore.Load>>, hooks?: { prepare: () => Promise<void>; release?: () => Promise<void> })
{
  const org = new Organization('proj-1');

  org.ReplaceChildren([
    {
      id: 'team-dev',
      kind: 'team',
      name: '研发团队',
      position: '负责模块实现',
      children: [
        { id: 'emp-a', agentId: 'emp-a', kind: 'agent', name: '工程师 A', position: '特性开发', model: { engine: 'pi', profileId: 'p1', modelId: 'm1' }, skills: [{ id: 's1', name: '规范编码', content: '保持单向依赖' }], connectorIds: [], available: true },
        { id: 'emp-b', agentId: 'emp-b', kind: 'agent', name: '工程师 B', position: '并行特性开发', model: { engine: 'pi', profileId: 'p1', modelId: 'm1' }, skills: [], connectorIds: [], available: true },
      ],
    },
  ]);

  const project = new Project(CbimProjectStore.ToWorkspaceTree(loaded.graph), loaded.graph);

  const office = new Office('proj-1', 'session-1', org, {
    OpenWorktree: async function ()
    {
      await hooks?.prepare();

      return {
        ResolveDirectory: async (relative: string) => path.join(root, relative === '.' ? '' : relative),
        Release: hooks?.release ?? (async () => { }),
      };
    },
  }, project);

  office.permission = 'execute';

  return office;
}

describe('Office 强制增量编译门禁、并行 DAG 与跨项目团队移植', () =>
{
  it('双条件停机闭环：首次交付触发 Lint 失败 → 携诊断自动返修 → 编译通过后才转 completed', async () =>
  {
    const root = await makeTempDir('office-gate-');

    const loaded = await setupLayeredProject(root);

    const office = createTestOffice(root, loaded);

    const observedStates: string[] = [];

    const prompts: string[] = [];

    office.Subscribe(event => { if (event.type === 'task') observedStates.push(event.task.state); });

    let round = 0;

    let commands!: Parameters<NonNullable<Parameters<Office['OpenMainAgent']>[1]>>[1];

    await office.OpenMainAgent({ parameters: new AbortController().signal, CreateEngine: async () => ({ session: () => ({}), Close: async () => { } }) }, (_engine, cmd) => { commands = cmd; return () => { }; });

    const dispatch = new OfficeDispatch(
      office,
      root,
      commands,
      async (_role, goal) =>
      {
        prompts.push(goal);

        round++;

        if (round === 1)
        {
          await fs.writeFile(path.join(root, 'feature-a', 'index.ts'), `import { compute } from '../core/index';\nexport const runA = () => 'TODO_FAIL' + compute(10);\n`, 'utf8');

          return { text: '初版完成' };
        }

        await fs.writeFile(path.join(root, 'feature-a', 'index.ts'), `import { compute } from '../core/index';\nexport const runA = () => compute(10);\n`, 'utf8');

        return { text: '已按编译诊断修复' };
      },
      new AbortController().signal,
      new CbimModuleCompiler(),
      async () => ['feature-a/index.ts'],
      2,
    );

    const receipt = await dispatch.Operations().Dispatch({ memberId: 'emp-a', workspaceId: 'feature-a', directory: '.', moduleIds: ['feature-a'], acceptanceCriteria: ['compute(10) 返回 20'], goal: '升级特性 A 计算' }, new AbortController().signal) as { status: string; summary: string; compilation?: { ok: boolean } };

    expect(round).toBe(2);

    expect(prompts[0]).toContain('禁止残留 TODO_FAIL 标记');

    expect(prompts[0]).toContain('export compute()');

    expect(prompts[1]).toContain('增量编译未通过');

    expect(prompts[1]).toContain('lint/clean');

    expect(observedStates).toContain('compiling');

    expect(observedStates.at(-1)).toBe('completed');

    expect(receipt.status).toBe('completed');

    expect(receipt.compilation?.ok).toBe(true);

    await office.Close();
  });

  it('结构违规拦截：Agent 引入跨层反向依赖或越界修改模块外文件时，任务立即挂起绝不标 completed', async () =>
  {
    const root = await makeTempDir('office-block-');

    const loaded = await setupLayeredProject(root);

    const office = createTestOffice(root, loaded);

    let commands!: Parameters<NonNullable<Parameters<Office['OpenMainAgent']>[1]>>[1];

    await office.OpenMainAgent({ parameters: new AbortController().signal, CreateEngine: async () => ({ session: () => ({}), Close: async () => { } }) }, (_engine, cmd) => { commands = cmd; return () => { }; });

    const dispatch = new OfficeDispatch(
      office,
      root,
      commands,
      async () =>
      {
        await fs.writeFile(path.join(root, 'core', 'index.ts'), `import { runA } from '../feature-a/index';\nexport const compute = (n: number) => n + runA();\n`, 'utf8');

        return { text: '已修改 core' };
      },
      new AbortController().signal,
      new CbimModuleCompiler(),
      async () => ['core/index.ts'],
      2,
    );

    const seenBlocked: boolean[] = [];

    office.Subscribe(event => { if (event.type === 'task' && event.task.state === 'suspended' && event.task.compilation?.status === 'blocked_by_structure') seenBlocked.push(true); });

    await expect(dispatch.Operations().Dispatch({ memberId: 'emp-a', workspaceId: 'core', directory: '.', moduleIds: ['core'], goal: '尝试违规引入上层' }, new AbortController().signal)).rejects.toThrow(/不得依赖|成环/);

    expect(seenBlocked.length).toBeGreaterThan(0);

    expect(office.ListTasks().some(task => task.state === 'completed')).toBe(false);

    expect(office.ListTasks().some(task => task.compilation?.status === 'blocked_by_structure')).toBe(true);

    await office.Close();
  });

  it('并行多模块 DAG 批调度：A 与 B 并行编码编译，C 仅在两者均编译通过后启动', async () =>
  {
    const root = await makeTempDir('office-dag-');

    const loaded = await setupLayeredProject(root);

    const office = createTestOffice(root, loaded);

    let commands!: Parameters<NonNullable<Parameters<Office['OpenMainAgent']>[1]>>[1];

    await office.OpenMainAgent({ parameters: new AbortController().signal, CreateEngine: async () => ({ session: () => ({}), Close: async () => { } }) }, (_engine, cmd) => { commands = cmd; return () => { }; });

    const timeline: string[] = [];

    const dispatch = new OfficeDispatch(
      office,
      root,
      commands,
      async (role, _goal, _root, taskId) =>
      {
        timeline.push(`start:${taskId}:${role.definition.id}`);

        await new Promise(resolve => setTimeout(resolve, 25));

        timeline.push(`end:${taskId}`);

        return { text: `${taskId} done` };
      },
      new AbortController().signal,
      new CbimModuleCompiler(),
      async () => [],
    );

    const results = await dispatch.DispatchBatch([
      { id: 't-a', memberId: 'emp-a', workspaceId: 'feature-a', directory: '.', moduleIds: ['feature-a'], goal: '任务 A', dependsOn: [] },
      { id: 't-b', memberId: 'emp-b', workspaceId: 'feature-b', directory: '.', moduleIds: ['feature-b'], goal: '任务 B', dependsOn: [] },
      { id: 't-c', memberId: 'emp-a', workspaceId: 'core', directory: '.', moduleIds: ['core'], goal: '集成汇总 C', dependsOn: ['t-a', 't-b'] },
    ]);

    expect(Object.keys(results).sort()).toEqual(['t-a', 't-b', 't-c']);

    const startC = timeline.indexOf('start:t-c:emp-a');

    expect(startC).toBeGreaterThan(timeline.indexOf('end:t-a'));

    expect(startC).toBeGreaterThan(timeline.indexOf('end:t-b'));

    await office.Close();
  });

  it('跨项目员工组织移植：导出时剥离模型凭据与项目记忆，导入新项目后保留岗位技能与树结构', () =>
  {
    const sourceNodes = [
      { id: 'team-1', parentId: null, kind: 'team' as const, name: '战斗研发组', position: '负责战斗与数值', teamSkills: [{ id: 'sk-1', name: '架构守则', content: '模块间单向依赖' }] },
      { id: 'agent-1', parentId: 'team-1', kind: 'agent' as const, name: '主程', position: '核心系统架构', configuration: { model: { engine: 'claude-code', profileId: 'secret-profile', modelId: 'claude-sonnet' }, skills: [{ id: 'sk-2', name: '性能优化', content: '避免渲染抖动' }], connectorIds: ['unity'] } },
    ];

    const pkg = PortableTeamTools.Export(sourceNodes, 'project-alpha');

    expect(pkg.format).toBe(1);

    expect(pkg.nodes).toHaveLength(2);

    const serialized = JSON.stringify(pkg);

    expect(serialized).not.toContain('secret-profile');

    expect(serialized).not.toContain('claude-sonnet');

    expect(pkg.nodes[0].skills[0].name).toBe('架构守则');

    expect(pkg.nodes[1].skills[0].name).toBe('性能优化');

    expect(pkg.nodes[1].connectorIds).toEqual(['unity']);

    // 含非法凭据或循环归属的包必须被拒绝
    expect(() => PortableTeamTools.Validate({ ...pkg, nodes: [{ ...pkg.nodes[0], model: 'leak' } as never] })).toThrow(/模型凭据/);

    expect(() => PortableTeamTools.Validate({ ...pkg, nodes: [{ ...pkg.nodes[0], parentId: 'team-1' }] })).toThrow(/无效归属|循环/);
  });

  it('非 Git 项目快照自动 diff：无需注入自定义检测器即可捕获越界修改其他模块并阻断完成', async () =>
  {
    const root = await makeTempDir('office-nongit-');

    const loaded = await setupLayeredProject(root);

    const office = createTestOffice(root, loaded);

    let commands!: Parameters<NonNullable<Parameters<Office['OpenMainAgent']>[1]>>[1];

    await office.OpenMainAgent({ parameters: new AbortController().signal, CreateEngine: async () => ({ session: () => ({}), Close: async () => { } }) }, (_engine, cmd) => { commands = cmd; return () => { }; });

    // 不传自定义 _detectChangedFiles，真实走非 Git 目录快照 diff 兜底
    const dispatch = new OfficeDispatch(
      office,
      root,
      commands,
      async () =>
      {
        await fs.writeFile(path.join(root, 'feature-b', 'index.ts'), `import { compute } from '../core/index';\nexport const runB = () => compute(999);\n`, 'utf8');

        return { text: '擅自修改了未授权模块 feature-b' };
      },
      new AbortController().signal,
      new CbimModuleCompiler(),
    );

    await expect(dispatch.Operations().Dispatch({ memberId: 'emp-a', workspaceId: 'feature-a', directory: '.', moduleIds: ['feature-a'], goal: '只允许修改 feature-a' }, new AbortController().signal)).rejects.toThrow(/授权模块范围之外/);

    expect(office.ListTasks().some(task => task.state === 'completed')).toBe(false);

    expect(office.ListTasks().some(task => task.compilation?.status === 'blocked_by_structure')).toBe(true);

    await office.Close();
  });

  it('DispatchBatch 失败排空与安全守卫：并行分支之一结构违规时立即取消其余分支、排空子运行、拒绝路径穿越与祖先循环', async () =>
  {
    const root = await makeTempDir('office-batch-drain-');

    const loaded = await setupLayeredProject(root);

    const office = createTestOffice(root, loaded);

    let commands!: Parameters<NonNullable<Parameters<Office['OpenMainAgent']>[1]>>[1];

    await office.OpenMainAgent({ parameters: new AbortController().signal, CreateEngine: async () => ({ session: () => ({}), Close: async () => { } }) }, (_engine, cmd) => { commands = cmd; return () => { }; });

    let bAborted = false;

    let cStarted = false;

    const dispatch = new OfficeDispatch(
      office,
      root,
      commands,
      async (_role, _goal, _root, taskId, signal) =>
      {
        if (taskId === 't-bad')
        {
          await fs.writeFile(path.join(root, 'core', 'index.ts'), `import { runA } from '../feature-a/index';\nexport const compute = () => runA();\n`, 'utf8');

          return { text: 'bad done' };
        }

        if (taskId === 't-slow')
        {
          await new Promise<void>(resolve => { const timer = setTimeout(resolve, 2000); signal.addEventListener('abort', () => { bAborted = true; clearTimeout(timer); resolve(); }, { once: true }); });

          return { text: 'slow done' };
        }

        cStarted = true;

        return { text: 'c done' };
      },
      new AbortController().signal,
      new CbimModuleCompiler(),
      async () => ['core/index.ts'],
    );

    // 拒绝目录穿越与循环派发给祖先
    await expect(dispatch.DispatchBatch([{ id: 't-tr', memberId: 'emp-a', workspaceId: 'feature-a', directory: '../outside', goal: '越界' }])).rejects.toThrow(/业务相对路径/);

    await expect(dispatch.DispatchBatch([{ id: 't-cyc', memberId: 'emp-a', workspaceId: 'feature-a', directory: '.', goal: '循环' }], new AbortController().signal, ['emp-a'])).rejects.toThrow(/循环派发/);

    // 真实并行失败排空
    await expect(dispatch.DispatchBatch([
      { id: 't-bad', memberId: 'emp-a', workspaceId: 'core', directory: '.', moduleIds: ['core'], goal: '违规改 core', dependsOn: [] },
      { id: 't-slow', memberId: 'emp-b', workspaceId: 'feature-b', directory: '.', moduleIds: ['feature-b'], goal: '慢任务 B', dependsOn: [] },
      { id: 't-c', memberId: 'emp-a', workspaceId: 'feature-a', directory: '.', moduleIds: ['feature-a'], goal: '依赖两者', dependsOn: ['t-bad', 't-slow'] },
    ])).rejects.toThrow(/不得依赖|成环/);

    expect(bAborted).toBe(true);

    expect(cStarted).toBe(false);

    // 除主助理外，所有子成员与工位均已排空并释放
    expect(office.ListActiveAgents().filter(agent => agent.id !== office.mainAgentId)).toHaveLength(0);

    expect(office.ListWorkspaces()).toHaveLength(0);

    await office.Close();

    expect(office.ListActiveAgents()).toHaveLength(0);
  });
});

// 让测试按真实的异步边界放行，不依赖文件扫描或编译耗时。
function checkpoint()
{
  let resume!: () => void;

  const pending = new Promise<void>(resolve => { resume = resolve; });

  return { pending, resume };
}

async function openDispatchOffice(hooks?: Parameters<typeof createTestOffice>[2])
{
  const root = await makeTempDir('office-contract-');

  const office = createTestOffice(root, await setupLayeredProject(root), hooks);

  let commands!: Parameters<NonNullable<Parameters<Office['OpenMainAgent']>[1]>>[1];

  await office.OpenMainAgent({ parameters: new AbortController().signal, CreateEngine: async () => ({ session: () => ({}), Close: async () => { } }) }, (_engine, cmd) => { commands = cmd; return () => { }; });

  return { root, office, commands };
}

describe('OfficeDispatch 派发与工位回收契约', function ()
{
  const taskA = { memberId: 'emp-a', workspaceId: 'feature-a', directory: '.', moduleIds: ['feature-a'], goal: '修改特性 A' };

  const taskB = { memberId: 'emp-b', workspaceId: 'feature-b', directory: '.', moduleIds: ['feature-b'], goal: '修改特性 B' };

  const plan = [{ ...taskA, id: 'a' }, { ...taskB, id: 'b', dependsOn: ['a'] }];

  it.each([
    ['单项', '准备', '调用方'],
    ['批量', '准备', '主轮'],
    ['单项', '成员', '主轮'],
    ['批量', '成员', '调用方'],
    ['单项', '编译', '调用方'],
    ['批量', '编译', '主轮'],
  ])('%s派发在%s阶段被%s取消后，等待退出和工位归还才结束 Drain', async function (mode, stage, source)
  {
    const entered = checkpoint();

    const exit = checkpoint();

    const releasing = checkpoint();

    const released = checkpoint();

    const main = new AbortController();

    const caller = new AbortController();

    const starts: string[] = [];

    let activeSignal: AbortSignal | undefined;

    let includeSlow: boolean | undefined;

    let held = 0;

    let earlyRelease = false;

    let exited = false;

    async function pause(signal?: AbortSignal)
    {
      activeSignal = signal;

      entered.resume();

      await exit.pending;

      exited = true;
    }

    const { root, office, commands } = await openDispatchOffice({
      prepare: async () => { if (stage === '准备') await pause(); held++; },
      release: async () => { if (!exited) earlyRelease = true; releasing.resume(); await released.pending; held--; },
    });

    const compiler = new CbimModuleCompiler();

    compiler.CompileChanges = async function (request, signal)
    {
      includeSlow = request.includeSlow;

      await pause(signal);

      throw new Error('编译检查已退出');
    };

    const dispatch = new OfficeDispatch(
      office,
      root,
      commands,
      async function (role, _goal, _root, _taskId, signal)
      {
        starts.push(role.definition.id);

        if (stage === '成员')
          await pause(signal);

        return { text: '完成' };
      },
      main.signal,
      compiler,
      async () => ['feature-a/index.ts'],
    );

    const running = mode === '单项' ? dispatch.Operations().Dispatch(taskA, caller.signal) : dispatch.DispatchBatch(plan, caller.signal);

    const result = Promise.allSettled([running]);

    await Promise.race([entered.pending, result.then(() => { throw new Error('未到达预定取消阶段'); })]);

    (source === '主轮' ? main : caller).abort();

    let drained = false;

    const drain = dispatch.Drain().then(() => { drained = true; });

    await new Promise<void>(resolve => setImmediate(resolve));

    const drainedDuringWork = drained;

    const receivedAbort = activeSignal?.aborted;

    exit.resume();

    await Promise.race([releasing.pending, result]);

    await new Promise<void>(resolve => setImmediate(resolve));

    const drainedDuringRelease = drained;

    released.resume();

    await drain;

    expect((await result)[0].status).toBe('rejected');

    expect(drainedDuringWork).toBe(false);

    expect(drainedDuringRelease).toBe(false);

    expect(earlyRelease).toBe(false);

    expect(held).toBe(0);

    expect(starts).toEqual(stage === '准备' ? [] : ['emp-a']);

    if (stage !== '准备')
      expect(receivedAbort).toBe(true);

    if (stage === '编译')
      expect(includeSlow).toBe(true);

    expect(office.ListWorkspaces()).toHaveLength(0);

    expect(office.ListTasks().some(task => task.state === 'completed')).toBe(false);

    await office.Close();
  });

  it('拒绝重复 ID，已申请的工位一个也不能遗漏', async function ()
  {
    let held = 0;

    let started = false;

    const { root, office, commands } = await openDispatchOffice({
      prepare: async () => { held++; },
      release: async () => { held--; },
    });

    const dispatch = new OfficeDispatch(office, root, commands, async () => { started = true; return { text: '完成' }; }, new AbortController().signal, new CbimModuleCompiler());

    await expect(dispatch.DispatchBatch([{ ...taskA, id: 'same' }, { ...taskB, id: 'same' }])).rejects.toThrow();

    await dispatch.Drain();

    expect(started).toBe(false);

    expect(held).toBe(0);

    expect(office.ListWorkspaces()).toHaveLength(0);

    await office.Close();
  });

  it.each(['单项', '批量'])('%s派发拒绝未知岗位或模块，准备期间收回权限也不能启动', async function (mode)
  {
    let started = false;

    let revoke = false;

    const { root, office, commands } = await openDispatchOffice({
      prepare: async () => { if (revoke) office.permission = 'read'; },
    });

    const dispatch = new OfficeDispatch(office, root, commands, async () => { started = true; return { text: '完成' }; }, new AbortController().signal, new CbimModuleCompiler());

    const run = (task: typeof taskA) => mode === '单项' ? dispatch.Operations().Dispatch(task, new AbortController().signal) : dispatch.DispatchBatch([{ ...task, id: 'a' }]);

    await expect(run({ ...taskA, memberId: 'unknown' })).rejects.toThrow();

    await expect(run({ ...taskA, moduleIds: ['feature-a', 'unknown'] })).rejects.toThrow();

    revoke = true;

    await expect(run(taskA)).rejects.toThrow();

    expect(office.permission).toBe('read');

    expect(started).toBe(false);

    expect(office.ListWorkspaces()).toHaveLength(0);

    await office.Close();
  });

  it('成员明确报告目标未完成，不能凭正常返回文本放行后续任务', async function ()
  {
    const { root, office, commands } = await openDispatchOffice();

    const starts: string[] = [];

    const dispatch = new OfficeDispatch(
      office,
      root,
      commands,
      async role => { starts.push(role.definition.id); return { text: '已处理', goalAchieved: false }; },
      new AbortController().signal,
      new CbimModuleCompiler(),
    );

    await expect(dispatch.DispatchBatch(plan)).rejects.toThrow();

    expect(starts.length).toBeGreaterThan(0);

    expect(starts).not.toContain('emp-b');

    expect(office.ListTasks().some(task => task.state === 'completed')).toBe(false);

    await office.Close();
  });

  it('串行 DAG 的后继只交付自身改动，前置模块已经写入的文件属于基线', async function ()
  {
    const { root, office, commands } = await openDispatchOffice();

    const compiler = new CbimModuleCompiler();

    const compile = compiler.CompileChanges.bind(compiler);

    const changes: string[][] = [];

    compiler.CompileChanges = async function (request, signal)
    {
      changes.push([...request.changedFiles]);

      return compile(request, signal);
    };

    const dispatch = new OfficeDispatch(
      office,
      root,
      commands,
      async function (_role, _goal, _root, id)
      {
        await fs.appendFile(path.join(root, 'feature-' + id, 'index.ts'), '// updated\n');

        return { text: '完成' };
      },
      new AbortController().signal,
      compiler,
    );

    await dispatch.DispatchBatch(plan);

    expect(changes).toEqual([['feature-a/index.ts'], ['feature-b/index.ts']]);

    await office.Close();
  });

  it('真实 Git 工程保留既有脏文件，后续同长度改写或删除该文件均须拦截', async function ()
  {
    const { root, office, commands } = await openDispatchOffice();

    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });

    git('init', '--quiet');

    git('add', '-f', 'feature-a/index.ts', 'feature-b/index.ts', 'core/index.ts');

    git('-c', 'user.name=Office Test', '-c', 'user.email=office@example.invalid', '-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=.git/no-hooks', 'commit', '-qm', 'initial');

    const other = path.join(root, 'feature-b', 'index.ts');

    const original = await fs.readFile(other, 'utf8');

    await fs.writeFile(other, original + '// dirty 1\n');

    let change = () => fs.appendFile(path.join(root, 'feature-a', 'index.ts'), '// own work\n');

    const dispatch = new OfficeDispatch(
      office,
      root,
      commands,
      async () => { await change(); return { text: '完成' }; },
      new AbortController().signal,
      new CbimModuleCompiler(),
    );

    const run = () => dispatch.Operations().Dispatch(taskA, new AbortController().signal);

    await expect(run()).resolves.toMatchObject({ status: 'completed' });

    change = () => fs.writeFile(other, original + '// dirty 2\n');

    await expect(run()).rejects.toThrow(/授权模块范围之外/);

    change = () => fs.unlink(other);

    await expect(run()).rejects.toThrow(/授权模块范围之外/);

    await office.Close();
  });
});
