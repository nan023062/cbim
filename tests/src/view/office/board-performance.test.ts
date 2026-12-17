/**
 * 作用定位：CBIM 分层架构板大工程渲染布局性能与零重叠压测。
 * 设计原因：验证在 240+ 模块、6 层、400+ 依赖边的巨型项目下，纯布局计算和过滤保持在单帧预算内且边数受控。
 */
import { describe, expect, it } from 'vitest';

import type { ModuleNode, ModuleTreeGraph } from '../../../../src/bridge/contracts/discovery';

import { computeBoardLayout } from '../../../../src/view/office/CbimModuleBoard';

function buildMegaGraph(moduleCount: number): ModuleTreeGraph
{
  const layers = [
    { id: 'view', name: '界面', summary: '', uses: ['app', 'domain', 'infra', 'data', 'core'], within: true, free: false, observe: false },
    { id: 'app', name: '应用', summary: '', uses: ['domain', 'infra', 'data', 'core'], within: true, free: false, observe: false },
    { id: 'domain', name: '领域', summary: '', uses: ['data', 'core'], within: true, free: false, observe: false },
    { id: 'infra', name: '设施', summary: '', uses: ['data', 'core'], within: true, free: false, observe: false },
    { id: 'data', name: '数据', summary: '', uses: ['core'], within: true, free: false, observe: false },
    { id: 'core', name: '核心', summary: '', uses: [], within: true, free: false, observe: false },
  ];

  const modules: Record<string, ModuleNode> = {};

  const roots: string[] = [];

  for (let index = 0; index < moduleCount; index++)
  {
    const layerIndex = index % layers.length;

    const id = `mod-${String(index).padStart(3, '0')}`;

    const dependsOn = [];

    if (layerIndex < layers.length - 1 && index >= layers.length)
    {
      dependsOn.push({ on: `mod-${String(index - (index % layers.length) + layerIndex + 1 - layers.length).padStart(3, '0')}`, why: '下层依赖' });

      dependsOn.push({ on: `mod-${String(Math.min(moduleCount - 1, layers.length - 1)).padStart(3, '0')}`, why: '核心依赖' });
    }

    modules[id] = { id, parentId: null, name: `模块 ${index}`, summary: `第 ${layerIndex + 1} 层职责封装`, layer: layers[layerIndex].id, public: ['index.ts'], dependsOn, checks: [{ id: 'lint', what: '检查', run: 'echo ok' }], layers: [], arrange: '', exports: [], mode: 'strict', risk: index % 7 === 0 ? 'high' : 'low', children: [], knowledge: { duty: '单一职责' }, confirmed: index % 11 !== 0, fileCount: 12, codeLines: 640 };

    roots.push(id);
  }

  return { name: 'mega-project', summary: '240 模块压测工程', format: 4, architects: [], layers, modules, roots, pendingProposals: [] };
}

describe('CbimModuleBoard 大工程布局性能与几何正确性', () =>
{
  it('240 模块 6 层巨型项目下：布局、选中流光聚焦与关键词过滤均在单帧预算内完成且卡片零重叠', () =>
  {
    const graph = buildMegaGraph(240);

    const t0 = performance.now();

    const layout = computeBoardLayout(graph, null, 'mod-012', undefined, '');

    const fullMs = performance.now() - t0;

    expect(layout.cards).toHaveLength(240);

    expect(layout.bands).toHaveLength(6);

    // 大树边数自限流（活跃选中边仍完整保留，总边数保持流畅）
    expect(layout.edges.length).toBeLessThanOrEqual(140);

    expect(layout.edges.some(edge => edge.active)).toBe(true);

    // 验证所有 240 张卡片几何零重叠
    for (let i = 0; i < layout.cards.length; i++)
    {
      const a = layout.cards[i];

      for (let j = i + 1; j < layout.cards.length; j++)
      {
        const b = layout.cards[j];

        const overlap = a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

        expect(overlap).toBe(false);
      }
    }

    const t1 = performance.now();

    const filtered = computeBoardLayout(graph, null, undefined, undefined, 'mod-12');

    const filterMs = performance.now() - t1;

    expect(filtered.cards.length).toBeGreaterThan(0);

    expect(filtered.cards.length).toBeLessThan(20);

    // 性能门禁：即使在 CI/虚拟化环境下，240 模块布局与过滤均须远快于 50ms（典型 < 5ms）
    expect(fullMs).toBeLessThan(50);

    expect(filterMs).toBeLessThan(25);
  });
});
