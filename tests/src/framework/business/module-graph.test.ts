/**
 * 作用定位：验证 CBIM 虚拟程序集模块图的纯领域规则、增量编译范围计算与静态结构校验。
 * 设计原因：不依赖磁盘或进程即可全覆盖分层、无环、公开面、父级上限、风险规格与最小上下文装配。
 */
import { describe, expect, it } from 'vitest';

import { ModuleGraphPlanner, type ModuleTreeGraph } from '../../../../src/framework/business';

function buildGameGraph(): ModuleTreeGraph
{
  return {
    name: 'rpg-game',
    summary: '多模块分层游戏工程',
    format: 4,
    architects: [{ name: 'linan', key: 'pub-key' }],
    layers: [
      { id: 'ui', name: '界面层', summary: '', uses: ['combat', 'anim', 'config'], within: true, free: false, observe: false },
      { id: 'combat', name: '战斗层', summary: '', uses: ['anim', 'config'], within: true, free: false, observe: false },
      { id: 'anim', name: '动画层', summary: '', uses: ['config'], within: true, free: false, observe: false },
      { id: 'config', name: '配置层', summary: '', uses: [], within: true, free: false, observe: false },
    ],
    roots: ['src', 'config'],
    pendingProposals: [],
    modules: {
      config: { id: 'config', parentId: null, name: '配置表', summary: '技能与数值配置', layer: 'config', public: ['index.ts'], dependsOn: [], checks: [], layers: [], arrange: '', exports: [], mode: 'strict', risk: 'low', children: [], knowledge: { duty: '提供只读配置数据' }, confirmed: true },
      src: {
        id: 'src',
        parentId: null,
        name: '游戏源码',
        summary: '核心玩法源码容器',
        layer: 'combat',
        public: ['**'],
        dependsOn: [{ on: 'config', why: '读取配置表' }],
        checks: [],
        layers: [
          { id: 'ui', name: '界面', summary: '', uses: ['combat', 'anim'], within: true, free: false, observe: false },
          { id: 'combat', name: '战斗', summary: '', uses: ['anim'], within: true, free: false, observe: false },
          { id: 'anim', name: '动画', summary: '', uses: [], within: true, free: false, observe: false },
        ],
        arrange: '',
        exports: ['ui', 'combat'],
        mode: 'strict',
        risk: '',
        children: ['src/ui', 'src/combat', 'src/anim'],
        knowledge: { duty: '游戏源码容器' },
        confirmed: true,
      },
      'src/anim': { id: 'src/anim', parentId: 'src', name: '动画系统', summary: '命中帧与动作导出', layer: 'anim', public: ['index.ts'], dependsOn: [{ on: 'config', why: '读取动作配置' }], checks: [], layers: [], arrange: '', exports: [], mode: '', risk: 'medium', children: [], knowledge: { duty: '导出命中帧事件', intent: '隔离骨骼细节', contract: 'export HitFrameEvent' }, confirmed: true },
      'src/combat': { id: 'src/combat', parentId: 'src', name: '战斗系统', summary: '伤害判定与状态机', layer: 'combat', public: ['index.ts'], dependsOn: [{ on: 'src/anim', why: '监听命中帧' }, { on: 'config', why: '读取技能表' }], checks: [{ id: 'unit', what: '战斗单测', run: 'node -e "process.exit(0)"' }], layers: [], arrange: '', exports: [], mode: '', risk: 'high', children: [], knowledge: { duty: '计算伤害', boundary: '不直接渲染画面', intent: '统一战斗判定', contract: 'export ResolveHit()', lessons: '命中帧名称必须与动画一致', verify: '战斗单测通过' }, confirmed: true },
      'src/ui': { id: 'src/ui', parentId: 'src', name: '战斗界面', summary: '血条与伤害飘字', layer: 'ui', public: ['index.ts'], dependsOn: [{ on: 'src/combat', why: '订阅伤害事件' }], checks: [], layers: [], arrange: '', exports: [], mode: '', risk: 'low', children: [], knowledge: { duty: '展示战斗状态' }, confirmed: true },
    },
  };
}

describe('ModuleGraphPlanner 领域规则与增量编译规划', () =>
{
  it('按最近祖先归属文件并计算自底向上增量编译范围与越界写文件', () =>
  {
    const graph = buildGameGraph();

    expect(ModuleGraphPlanner.OwnerModule(graph, 'src/combat/damage.ts')).toBe('src/combat');

    expect(ModuleGraphPlanner.OwnerModule(graph, 'config/skills.json')).toBe('config');

    expect(ModuleGraphPlanner.OwnerModule(graph, '.cbim/project.json')).toBeNull();

    // 修改 src/combat/index.ts（命中公开面）+ 越界修改 src/ui/hud.ts
    const scope = ModuleGraphPlanner.PlanIncrementalScope(graph, ['src/combat/index.ts', 'src/ui/hud.ts'], ['src/combat']);

    expect(scope.changedModules).toEqual(['src/combat', 'src/ui']);

    expect(scope.ancestorModules).toEqual(['src']);

    expect(scope.outOfScopeFiles).toEqual(['src/ui/hud.ts']);

    // 仅修改 src/combat/index.ts（公开面）时，src/ui 自动进入 downstreamModules
    const publicScope = ModuleGraphPlanner.PlanIncrementalScope(graph, ['src/combat/index.ts'], ['src/combat']);

    expect(publicScope.downstreamModules).toEqual(['src/ui']);

    expect(publicScope.orderedTargets).toEqual(['src/combat', 'src', 'src/ui']);
  });

  it('只装配目标模块完整知识与直接依赖模块公开面，不暴露内部实现', () =>
  {
    const graph = buildGameGraph();

    const pack = ModuleGraphPlanner.BuildModuleContext(graph, ['src/combat']);

    expect(pack.targets).toHaveLength(1);

    expect(pack.targets[0].knowledge.lessons).toContain('命中帧名称');

    expect(pack.dependencies.map(dep => dep.id)).toEqual(['config', 'src/anim']);

    expect(pack.dependencies.find(dep => dep.id === 'src/anim')?.contract).toBe('export HitFrameEvent');
  });

  it('精准拦截跨层反向依赖、循环依赖、绕过公开面、未声明依赖与高风险规格缺口', () =>
  {
    const graph = buildGameGraph();

    const violations = ModuleGraphPlanner.ValidateStaticRules(graph, [
      { fromModule: 'src/anim', toModule: 'src/combat', file: 'src/anim/bad.ts', target: 'src/combat/internal.ts', line: 3 },
      { fromModule: 'config', toModule: 'src/anim', file: 'config/bad.ts', target: 'src/anim/index.ts', line: 1 },
    ]);

    const kinds = new Set(violations.filter(item => item.severity === 'error').map(item => item.kind));

    expect(kinds.has('layer')).toBe(true);

    expect(kinds.has('cycle')).toBe(true);

    expect(kinds.has('undeclared')).toBe(true);

    expect(kinds.has('private_access')).toBe(true);

    expect(kinds.has('unexported_child')).toBe(true);
  });

  it('遵守 improve 基线降级与 observe 仅告警语义', () =>
  {
    const graph = buildGameGraph();

    graph.modules['src/anim'] = { ...graph.modules['src/anim'], mode: 'improve' };

    graph.modules['src/ui'] = { ...graph.modules['src/ui'], mode: 'observe' };

    const known = new Set(['undeclared:src/anim>src/combat', 'layer:src/anim>src/combat', 'private:src/anim>src/combat', 'cycle:src/anim+src/combat']);

    const diagnostics = ModuleGraphPlanner.ValidateStaticRules(graph, [
      { fromModule: 'src/anim', toModule: 'src/combat', file: 'src/anim/legacy.ts', target: 'src/combat/internal.ts', line: 1 },
      { fromModule: 'src/ui', toModule: 'config', file: 'src/ui/x.ts', target: 'config/index.ts', line: 2 },
    ], known);

    expect(diagnostics.filter(d => d.moduleId === 'src/anim').every(d => d.severity === 'baseline')).toBe(true);

    expect(diagnostics.filter(d => d.moduleId === 'src/ui').every(d => d.severity === 'warning')).toBe(true);
  });
});

it('授权路径拒绝目录穿越、项目级声明和未登记模块，只有本机缓存免检', () =>
{
  const graph = buildGameGraph();
  const escape = 'src/combat/../ui/index.ts';
  const result = ModuleGraphPlanner.PlanIncrementalScope(graph, [escape, '.cbim/project.json', '.cbim/local/compile-cache.json', 'src/combat/ok.ts'], ['src/combat']);
  expect(result.outOfScopeFiles).toEqual(['.cbim/project.json', escape]);
  expect(ModuleGraphPlanner.OwnerModule(graph, escape)).toBeNull();
  expect(ModuleGraphPlanner.PlanIncrementalScope(graph, ['fake/a.ts'], ['fake']).outOfScopeFiles).toEqual(['fake/a.ts']);
  expect(ModuleGraphPlanner.PlanIncrementalScope(graph, ['src/ui/index.ts'], []).outOfScopeFiles).toEqual(['src/ui/index.ts']);
});

it('同一批修改中，父模块即使也有文件变更，仍排在所有需要检查的后代之后', () =>
{
  const graph = buildGameGraph();
  const result = ModuleGraphPlanner.PlanIncrementalScope(graph, ['src/entry.ts', 'src/combat/index.ts']);
  expect(result.orderedTargets).toEqual(['src/combat', 'src', 'src/ui']);
});
