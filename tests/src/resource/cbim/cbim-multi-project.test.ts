/**
 * 作用定位：多项目 CBIM .cbim/ 存储协议与增量编译器端到端集成测试。
 * 设计原因：在真实本仓、分层游戏项目、旧版迁移项目与空白项目四种工程形态下验证协议互通与编译拦截。
 */
import fs from 'node:fs/promises';

import os from 'node:os';

import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { CbimModuleCompiler, CbimProjectStore } from '../../../../src/resource/cbim';

const tempDirs: string[] = [];

async function makeTempProject(prefix: string): Promise<string>
{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));

  tempDirs.push(dir);

  return dir;
}

afterEach(async () =>
{
  while (tempDirs.length)
  {
    const dir = tempDirs.pop()!;

    await fs.rm(dir, { recursive: true, force: true }).catch(() => { });
  }
});

describe('CBIM 多项目 .cbim/ 统一协议与增量编译覆盖', () =>
{
  it('项目 1（本仓 dogfooding）：直读当前 CBIM 工程 .cbim/，与插件结构图完全一致', async () =>
  {
    const loaded = await CbimProjectStore.Load(process.cwd());

    expect(loaded.hasCbimProject).toBe(true);

    expect(loaded.graph.format).toBe(4);

    expect(loaded.graph.name).toBe('cbim');

    expect(Object.keys(loaded.graph.modules).length).toBeGreaterThanOrEqual(21);

    expect(loaded.graph.modules['src']?.layers.length).toBe(9);

    expect(loaded.graph.modules['src/logic']?.parentId).toBe('src');

    expect(loaded.graph.modules['src/logic']?.confirmed).toBe(true);

    expect(loaded.graph.modules['src/framework']?.confirmed).toBe(true);
  });

  it('项目 2（多模块分层游戏工程）：合法编译通过、跨层/成环/私密访问/Lint 失败拦截、提议与 Ed25519 签认闭环', async () =>
  {
    const root = await makeTempProject('cbim-game-');

    const signer = CbimProjectStore.GenerateArchitectKeyPair('linan');

    await CbimProjectStore.InitProject(root, {
      name: 'action-game',
      summary: '动作游戏多模块测试工程',
      architects: [{ name: signer.name, key: signer.publicKeyBase64 }],
      layers: [
        { id: 'combat', name: '战斗', summary: '', uses: ['anim', 'config'], within: true, free: false, observe: false },
        { id: 'anim', name: '动画', summary: '', uses: ['config'], within: true, free: false, observe: false },
        { id: 'config', name: '配置', summary: '', uses: [], within: true, free: false, observe: false },
      ],
    });

    await CbimProjectStore.ProposeChange(root, { action: 'create', id: 'config', name: '配置', summary: '技能配置表', layer: 'config', public: ['index.ts'], mode: 'strict', risk: 'low', knowledge: { duty: '提供技能参数' }, why: '初始化配置模块' });

    await CbimProjectStore.ProposeChange(root, { action: 'create', id: 'anim', name: '动画', summary: '命中帧导出', layer: 'anim', public: ['index.ts'], dependsOn: [{ on: 'config', why: '读取动作表' }], mode: 'strict', risk: 'low', knowledge: { duty: '管理动画命中帧' }, why: '初始化动画模块' });

    const lintScript = `node -e "const fs=require('fs');const t=fs.readFileSync('index.ts','utf8');if(t.includes('BROKEN_LINT')){console.error('Found BROKEN_LINT');process.exit(1)}"`;

    await CbimProjectStore.ProposeChange(root, { action: 'create', id: 'combat', name: '战斗', summary: '伤害判定', layer: 'combat', public: ['index.ts'], dependsOn: [{ on: 'anim', why: '监听命中帧' }, { on: 'config', why: '读取伤害公式' }], checks: [{ id: 'rule-check', what: '校验禁止标记', run: lintScript }], mode: 'strict', risk: 'low', knowledge: { duty: '伤害结算' }, why: '初始化战斗模块' });

    await fs.writeFile(path.join(root, 'config', 'index.ts'), 'export const hitMultiplier = 1.5;\n', 'utf8');

    await fs.writeFile(path.join(root, 'anim', 'index.ts'), `import { hitMultiplier } from '../config/index';\nexport const hitEvent = 'heavy_hit_' + hitMultiplier;\n`, 'utf8');

    await fs.writeFile(path.join(root, 'anim', 'internal.ts'), 'export const secretBone = 42;\n', 'utf8');

    await fs.writeFile(path.join(root, 'combat', 'index.ts'), `import { hitEvent } from '../anim/index';\nimport { hitMultiplier } from '../config/index';\nexport const hit = () => hitEvent + hitMultiplier;\n`, 'utf8');

    const compiler = new CbimModuleCompiler();

    // 1. 未确认时 gate=true 拦截
    const gatedBefore = await compiler.CompileChanges({ root, changedFiles: ['combat/index.ts'], gate: true }, new AbortController().signal);

    expect(gatedBefore.ok).toBe(false);

    expect(gatedBefore.blockedByStructure).toBe(true);

    expect(gatedBefore.diagnostics.some(d => d.kind === 'unconfirmed_structure')).toBe(true);

    // 2. 架构师签认全部模块
    const confirmed = await CbimProjectStore.Confirm(root, [], signer);

    expect(confirmed.graph.pendingProposals).toHaveLength(0);

    expect(confirmed.graph.modules['combat'].confirmed).toBe(true);

    const historyFiles = await fs.readdir(path.join(root, '.cbim', 'history'));

    expect(historyFiles.length).toBeGreaterThanOrEqual(3);

    // 3. 合法修改通过增量编译
    const cleanRun = await compiler.CompileChanges({ root, allowedModules: ['combat'], changedFiles: ['combat/index.ts'], gate: true }, new AbortController().signal);

    expect(cleanRun.ok).toBe(true);

    expect(cleanRun.blockedByStructure).toBe(false);

    // 4. 触发模块 Lint 失败（非结构阻塞，允许 Agent 返修）
    await fs.writeFile(path.join(root, 'combat', 'index.ts'), `import { hitEvent } from '../anim/index';\nexport const bad = 'BROKEN_LINT' + hitEvent;\n`, 'utf8');

    const lintFail = await compiler.CompileChanges({ root, allowedModules: ['combat'], changedFiles: ['combat/index.ts'] }, new AbortController().signal);

    expect(lintFail.ok).toBe(false);

    expect(lintFail.blockedByStructure).toBe(false);

    expect(lintFail.diagnostics.some(d => d.kind === 'lint_failed' && d.moduleId === 'combat')).toBe(true);

    // 5. 修复后再次编译通过
    await fs.writeFile(path.join(root, 'combat', 'index.ts'), `import { hitEvent } from '../anim/index';\nexport const fixed = 'OK_' + hitEvent;\n`, 'utf8');

    const lintFixed = await compiler.CompileChanges({ root, allowedModules: ['combat'], changedFiles: ['combat/index.ts'] }, new AbortController().signal);

    expect(lintFixed.ok).toBe(true);

    // 6. 绕过公开面引用 anim/internal.ts → private_access 阻断
    await fs.writeFile(path.join(root, 'combat', 'index.ts'), `import { secretBone } from '../anim/internal';\nexport const leak = secretBone;\n`, 'utf8');

    const privateFail = await compiler.CompileChanges({ root, allowedModules: ['combat'], changedFiles: ['combat/index.ts'] }, new AbortController().signal);

    expect(privateFail.ok).toBe(false);

    expect(privateFail.blockedByStructure).toBe(true);

    expect(privateFail.diagnostics.some(d => d.kind === 'private_access')).toBe(true);

    // 7. 引入反向跨层与环：config 引用 combat → layer + cycle 阻断
    await fs.writeFile(path.join(root, 'combat', 'index.ts'), `import { hitMultiplier } from '../config/index';\nexport const damage = hitMultiplier;\n`, 'utf8');

    await fs.writeFile(path.join(root, 'config', 'index.ts'), `import { damage } from '../combat/index';\nexport const hitMultiplier = damage + 1;\n`, 'utf8');

    const cycleFail = await compiler.CompileChanges({ root, changedFiles: ['config/index.ts'] }, new AbortController().signal);

    expect(cycleFail.ok).toBe(false);

    expect(cycleFail.blockedByStructure).toBe(true);

    expect(cycleFail.diagnostics.some(d => d.kind === 'layer')).toBe(true);

    expect(cycleFail.diagnostics.some(d => d.kind === 'cycle')).toBe(true);

    // 8. 架构师驳回未确认提议，回滚至 confirmed.json 版本
    await CbimProjectStore.ProposeChange(root, { action: 'update', id: 'combat', summary: '临时变更摘要', why: '测试驳回' });

    const beforeReject = await CbimProjectStore.Load(root);

    expect(beforeReject.graph.modules['combat'].confirmed).toBe(false);

    const afterReject = await CbimProjectStore.Reject(root, 'combat', '不符合边界', signer.name);

    expect(afterReject.graph.modules['combat'].confirmed).toBe(true);

    expect(afterReject.graph.modules['combat'].summary).toBe('伤害判定');
  });

  it('项目 3（旧版 .cbim/bussinss/ 项目）与项目 4（空白新项目）：支持一次性迁移且不双写', async () =>
  {
    const legacyRoot = await makeTempProject('cbim-legacy-');

    await fs.mkdir(path.join(legacyRoot, '.cbim', 'bussinss'), { recursive: true });

    await fs.mkdir(path.join(legacyRoot, 'gameplay', 'skills'), { recursive: true });

    const legacyNodes = [{ id: 'business:1', name: '技能系统', summary: '负责技能配置与结算', sources: [{ location: 'gameplay/skills', scope: '技能模块' }], workflows: [{ name: '入库检查', reference: 'docs/skill-check.md' }] }];

    await fs.writeFile(path.join(legacyRoot, '.cbim', 'bussinss', 'business.json'), JSON.stringify({ revision: 2, nodes: legacyNodes }), 'utf8');

    const migrated = await CbimProjectStore.MigrateLegacyBusiness(legacyRoot, legacyNodes);

    expect(migrated.migrated).toEqual(['gameplay/skills']);

    const loadedLegacy = await CbimProjectStore.Load(legacyRoot);

    expect(loadedLegacy.hasCbimProject).toBe(true);

    expect(loadedLegacy.graph.modules['gameplay/skills']?.name).toBe('技能系统');

    expect(loadedLegacy.graph.modules['gameplay/skills']?.knowledge.workflow).toContain('入库检查');

    await expect(fs.access(path.join(legacyRoot, '.cbim', 'bussinss', 'business.migrated.json'))).resolves.toBeUndefined();

    // 空白新项目初始化
    const freshRoot = await makeTempProject('cbim-fresh-');

    await CbimProjectStore.InitProject(freshRoot, { name: 'blank-studio' });

    const loadedFresh = await CbimProjectStore.Load(freshRoot);

    expect(loadedFresh.hasCbimProject).toBe(true);

    expect(loadedFresh.graph.name).toBe('blank-studio');

    expect(loadedFresh.graph.roots).toEqual([]);
  });

  it('增量编译缓存稳定性：同字节快速修复必失效、上游变更使下游缓存失效、失败/超时绝不缓存且并发写缓存安全', async () =>
  {
    const root = await makeTempProject('cbim-cache-');

    const signer = CbimProjectStore.GenerateArchitectKeyPair('linan');

    await CbimProjectStore.InitProject(root, {
      name: 'cache-stability',
      architects: [{ name: signer.name, key: signer.publicKeyBase64 }],
      layers: [
        { id: 'app', name: '应用', summary: '', uses: ['core'], within: true, free: false, observe: false },
        { id: 'core', name: '核心', summary: '', uses: [], within: true, free: false, observe: false },
      ],
    });

    const counterFile = path.join(root, 'runs.log').replaceAll('\\', '/');

    const appLint = `node -e "const fs=require('fs');fs.appendFileSync('${counterFile}','app\\n');const s=fs.readFileSync('index.ts','utf8');const c=fs.readFileSync('../core/index.ts','utf8');if(s.includes('BAD_1')||c.includes('BAD_C')){console.error('bad');process.exit(1)}"`;

    await CbimProjectStore.ProposeChange(root, { action: 'create', id: 'core', name: '核心', summary: '核心', layer: 'core', public: ['index.ts'], mode: 'strict', risk: 'low', knowledge: { duty: '核心' }, why: 'init' });

    await CbimProjectStore.ProposeChange(root, { action: 'create', id: 'app', name: '应用', summary: '应用', layer: 'app', public: ['index.ts'], dependsOn: [{ on: 'core', why: '依赖核心' }], checks: [{ id: 'content', what: '内容与依赖校验', run: appLint }], mode: 'strict', risk: 'low', knowledge: { duty: '应用' }, why: 'init' });

    await fs.writeFile(path.join(root, 'core', 'index.ts'), 'export const val = "OK__C";\n', 'utf8');

    // 等长字符：BAD_1 与 OK__1 长度完全一致，验证内容 SHA-1 而非 size+mtime
    await fs.writeFile(path.join(root, 'app', 'index.ts'), `import { val } from '../core/index';\nexport const out = "BAD_1" + val;\n`, 'utf8');

    await CbimProjectStore.Confirm(root, [], signer);

    const compiler = new CbimModuleCompiler();

    // 1. 失败检查绝不缓存
    const firstFail = await compiler.CompileChanges({ root, changedFiles: ['app/index.ts'] }, new AbortController().signal);

    expect(firstFail.ok).toBe(false);

    const secondFail = await compiler.CompileChanges({ root, changedFiles: ['app/index.ts'] }, new AbortController().signal);

    expect(secondFail.ok).toBe(false);

    const runsAfterFails = (await fs.readFile(counterFile, 'utf8')).trim().split('\n').length;

    expect(runsAfterFails).toBe(2);

    // 2. 同字节长快速修复立即生效，随后再次编译命中缓存
    await fs.writeFile(path.join(root, 'app', 'index.ts'), `import { val } from '../core/index';\nexport const out = "OK__1" + val;\n`, 'utf8');

    const pass1 = await compiler.CompileChanges({ root, changedFiles: ['app/index.ts'] }, new AbortController().signal);

    expect(pass1.ok).toBe(true);

    const pass2 = await compiler.CompileChanges({ root, changedFiles: ['app/index.ts'] }, new AbortController().signal);

    expect(pass2.ok).toBe(true);

    const runsAfterCacheHit = (await fs.readFile(counterFile, 'utf8')).trim().split('\n').length;

    expect(runsAfterCacheHit).toBe(3);

    // 3. 上游 core 变更后，下游 app 缓存立即失效并重跑检出错误
    await fs.writeFile(path.join(root, 'core', 'index.ts'), 'export const val = "BAD_C";\n', 'utf8');

    const depInvalidated = await compiler.CompileChanges({ root, changedFiles: ['core/index.ts'] }, new AbortController().signal);

    expect(depInvalidated.ok).toBe(false);

    expect(depInvalidated.diagnostics.some(d => d.kind === 'lint_failed' && d.moduleId === 'app')).toBe(true);

    // 4. 恢复后并发跑 4 次编译，无文件锁冲突且全部通过
    await fs.writeFile(path.join(root, 'core', 'index.ts'), 'export const val = "OK__C";\n', 'utf8');

    const parallel = await Promise.all([1, 2, 3, 4].map(() => compiler.CompileChanges({ root, changedFiles: ['app/index.ts'] }, new AbortController().signal)));

    expect(parallel.every(item => item.ok)).toBe(true);

    // 5. 超时命令返回 execution_error（非 lint_failed），且不写入成功缓存
    await CbimProjectStore.ProposeChange(root, { action: 'update', id: 'app', checks: [{ id: 'hang', what: '模拟超时', run: 'node -e "setTimeout(()=>{}, 5000)"', timeout: 80 }], why: '测试超时' });

    const timedOut = await compiler.CompileChanges({ root, changedFiles: ['app/index.ts'] }, new AbortController().signal);

    expect(timedOut.ok).toBe(false);

    expect(timedOut.diagnostics.some(d => d.kind === 'execution_error' && d.moduleId === 'app')).toBe(true);
  });
});

describe('增量编译现场和进程生命周期', function ()
{
  async function fixture(run: string, slow = false)
  {
    const root = await makeTempProject('cbim-lifecycle-');
    const signer = CbimProjectStore.GenerateArchitectKeyPair('test');
    await CbimProjectStore.InitProject(root);
    await CbimProjectStore.ProposeChange(root, { action: 'create', id: 'core', name: '基础', why: '测试' });
    await CbimProjectStore.ProposeChange(root, { action: 'create', id: 'app', name: '业务', why: '测试', dependsOn: [{ on: 'core', why: '读取基础' }], checks: [{ id: 'verify', what: '测试校验', run, slow }] });
    await fs.writeFile(path.join(root, 'core/index.ts'), 'good');
    await fs.writeFile(path.join(root, 'app/index.ts'), 'good');
    await CbimProjectStore.Confirm(root, [], signer);
    const compiler = new CbimModuleCompiler();
    const request = { root, changedFiles: ['app/index.ts'], allowedModules: ['app'] };
    const cache = path.join(root, '.cbim/local/compile-cache.json');
    return { compiler, root, request, cache, signal: new AbortController().signal };
  }

  it.each(['index.ts', '../core/index.ts'])('检查期间改写 %s，退出码 0 也不能放行或缓存', async file =>
  {
    const { compiler, request, cache, signal } = await fixture(`node -e "require('fs').writeFileSync('${file}', 'oops')"`);
    const result = await compiler.CompileChanges(request, signal);
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ kind: 'execution_error', ruleId: 'cbim/unstable-input', moduleId: file === 'index.ts' ? 'app' : 'core' }));
    expect(await fs.readFile(cache, 'utf8').catch(() => '')).not.toContain('app::verify');
  });

  it.each(['index.ts', '../core/index.ts'])('多条检查间临时改写再恢复 %s 也不得复用或写入成功缓存', async file =>
  {
    const { compiler, root, request, cache, signal } = await fixture('node -v');
    const checks = [
      { id: 'alter', what: '临时改写', run: `node -e "require('fs').writeFileSync('${file}', 'temp')"` },
      { id: 'check', what: '读取临时版本', run: `node -e "const fs=require('fs');fs.writeFileSync('../ran','yes');process.exit(fs.readFileSync('${file}','utf8')==='temp'?0:1)"` },
      { id: 'restore', what: '恢复原文', run: `node -e "require('fs').writeFileSync('${file}', 'good')"` },
    ];
    await CbimProjectStore.ProposeChange(root, { action: 'update', id: 'app', checks, why: '检查间输入变化' });
    const result = await compiler.CompileChanges(request, signal);
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ kind: 'execution_error', ruleId: 'cbim/unstable-input' }));
    await expect(fs.stat(path.join(root, 'ran'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(cache)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('运行中取消，等待真实 Lint 子进程退出，不缓存已通过的前序检查', async () =>
  {
    const command = `node -e "require('fs').writeFileSync('../started',String(process.pid));setTimeout(()=>{},10000)"`;
    const { compiler, root, request, cache } = await fixture('node -v');
    await CbimProjectStore.ProposeChange(root, { action: 'update', id: 'app', checks: [{ id: 'pass', what: '先通过', run: 'node -v' }, { id: 'wait', what: '等待取消', run: command }], why: '测试取消' });
    const stop = new AbortController();
    const reason = Error('stop');
    const result = compiler.CompileChanges(request, stop.signal);
    const finished = result.then(() => 'returned', error => error);
    let pid = 0;
    try
    {
      for (let i = 0; i < 250 && !pid; i++)
      {
        pid = Number(await fs.readFile(path.join(root, 'started'), 'utf8').catch(() => ''));
        if (!pid) await new Promise(resolve => setTimeout(resolve, 20));
      }
    }
    finally
    {
      stop.abort(reason);
    }
    expect(await finished).toBe(reason);
    expect(pid).toBeGreaterThan(0);
    expect(() => process.kill(pid, 0)).toThrow();
    await expect(fs.stat(cache)).rejects.toMatchObject({ code: 'ENOENT' });
  }, 15000);

  it('缺少 Lint 命令是执行故障，观察模式也不能作为通过回执', async () =>
  {
    const { compiler, root, request, signal } = await fixture('cbim-nonexistent-lint-d54772');
    await CbimProjectStore.ProposeChange(root, { action: 'update', id: 'app', mode: 'observe', why: '工具失败始终阻断' });
    const result = await compiler.CompileChanges(request, signal);
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ severity: 'error', kind: 'execution_error' }));
  });

  it('调用前已取消，绝不产生通过回执', async () =>
  {
    const { compiler, request } = await fixture('node -v');
    const reason = Error('stop');
    await expect(compiler.CompileChanges(request, AbortSignal.abort(reason))).rejects.toBe(reason);
  });

  it('模块清单消失时不能按空项目放行', async () =>
  {
    const { compiler, root, request, signal } = await fixture('node -v');
    await fs.unlink(path.join(root, 'app/.cbim/module.json'));
    const result = await compiler.CompileChanges(request, signal);
    expect(result).toMatchObject({ ok: false, blockedByStructure: true });
  });

  it('门禁强制执行慢检，未确认的命令更改不执行', async () =>
  {
    const { compiler, root, request, signal } = await fixture('node -e "process.exit(1)"', true);
    expect((await compiler.CompileChanges(request, signal)).ok).toBe(true);
    expect((await compiler.CompileChanges({ ...request, gate: true }, signal)).ok).toBe(false);
    await CbimProjectStore.ProposeChange(root, { action: 'update', id: 'app', checks: [{ id: 'verify', what: '新命令', run: `node -e "require('fs').writeFileSync('../marker','started')"` }], why: '调整检查' });
    const result = await compiler.CompileChanges({ ...request, gate: true }, signal);
    expect(result.blockedByStructure).toBe(true);
    await expect(fs.stat(path.join(root, 'marker'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('冷缓存并发写入保留所有独立模块，损坏缓存会重建', async () =>
  {
    const { compiler, root, request, cache, signal } = await fixture('node -v');
    await fs.mkdir(path.dirname(cache), { recursive: true });
    await fs.writeFile(cache, 'null');
    const ids = Array.from({ length: 8 }, (_, index) => 'unit-' + index);
    for (const id of ids)
      await CbimProjectStore.ProposeChange(root, { action: 'create', id, name: id, checks: [{ id: 'cold', what: '冷启动', run: 'node -v' }], why: '多路冷编译' });
    const results = await Promise.all(ids.map(id => compiler.CompileChanges({ ...request, allowedModules: [id], changedFiles: [id + '/index.ts'] }, signal)));
    expect(results.every(result => result.ok)).toBe(true);
    expect(Object.keys(JSON.parse(await fs.readFile(cache, 'utf8'))).sort()).toEqual(ids.map(id => id + '::cold::node -v'));
  }, 20000);

  it('超过 2 MiB 的同长度同时间戳文件改动不能命中旧缓存', async () =>
  {
    const { compiler, root, request, signal } = await fixture(`node -e "process.exit(require('fs').readFileSync('data.bin')[0])"`);
    const file = path.join(root, 'app/data.bin');
    const data = Buffer.alloc(2 * 1024 * 1024 + 1);
    for (const byte of [0, 1])
    {
      data[0] = byte;
      await fs.writeFile(file, data);
      await fs.utimes(file, 1700000000, 1700000000);
      expect((await compiler.CompileChanges(request, signal)).ok).toBe(byte === 0);
    }
  });
});
