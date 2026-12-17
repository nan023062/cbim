/**
 * 作用定位：与 CBIM 插件视觉一致的动效优先分层模块板组件（React 组件 + 纯布局计算函数）。
 * 设计原因：用分层卡片、单向流光依赖线与状态脉冲替代冗长文字说明，支持 200+ 模块的 O(N) 布局与 GPU 合成动效。
 */
import { memo, useMemo } from 'react';

import type { CompilationResult, ModuleLayerRule, ModuleNode, ModuleTreeGraph } from '../../bridge/contracts/discovery';

export interface BoardCardPosition
{
  id: string;

  x: number;

  y: number;

  width: number;

  height: number;

  layerId: string;
}

export interface BoardLayerBand
{
  id: string;

  name: string;

  y: number;

  height: number;

  count: number;
}

export interface BoardEdgeGeometry
{
  key: string;

  fromId: string;

  toId: string;

  path: string;

  active: boolean;

  violated: boolean;
}

export interface BoardLayout
{
  width: number;

  height: number;

  bands: readonly BoardLayerBand[];

  cards: readonly BoardCardPosition[];

  edges: readonly BoardEdgeGeometry[];
}

const cardWidth = 208;

const cardHeight = 76;

const gapX = 24;

const gapY = 20;

const bandPadX = 20;

const bandPadTop = 36;

const bandPadBottom = 18;

const bandGap = 16;

const maxColumns = 4;

/** 纯 O(N) 分层看板布局算法：按当前作用域的子模块分层排布卡片并计算单向贝塞尔依赖边。 */
export function computeBoardLayout(graph: ModuleTreeGraph, scopeId: string | null, selectedId: string | undefined, compilation: CompilationResult | undefined, keyword: string): BoardLayout
{
  const scopeNode = scopeId ? graph.modules[scopeId] : undefined;

  const layers: readonly ModuleLayerRule[] = scopeNode ? scopeNode.layers : graph.layers;

  const rawIds = scopeNode ? scopeNode.children : graph.roots;

  const normalizedTerm = keyword.trim().toLocaleLowerCase();

  const visibleIds = rawIds.filter(id => { const mod = graph.modules[id]; if (!mod) return false; if (!normalizedTerm) return true; return (mod.name + ' ' + mod.id + ' ' + mod.summary + ' ' + (mod.layer ?? '')).toLocaleLowerCase().includes(normalizedTerm); });

  const grouped = new Map<string, ModuleNode[]>();

  const orderedLayerIds: string[] = [];

  for (const layer of layers)
  {
    grouped.set(layer.id, []);

    orderedLayerIds.push(layer.id);
  }

  for (const id of visibleIds)
  {
    const mod = graph.modules[id];

    const key = mod.layer && grouped.has(mod.layer) ? mod.layer : '__other__';

    let bucket = grouped.get(key);

    if (!bucket)
    {
      bucket = [];

      grouped.set(key, bucket);

      orderedLayerIds.push(key);
    }

    bucket.push(mod);
  }

  const layerNames = new Map<string, string>(layers.map(layer => [layer.id, layer.name]));

  const bands: BoardLayerBand[] = [];

  const cards: BoardCardPosition[] = [];

  const cardById = new Map<string, BoardCardPosition>();

  let cursorY = 16;

  let maxRight = 680;

  for (const layerId of orderedLayerIds)
  {
    const bucket = grouped.get(layerId) ?? [];

    if (!bucket.length)
      continue;

    const cols = Math.min(maxColumns, Math.max(1, bucket.length));

    const rows = Math.ceil(bucket.length / cols);

    const bandHeight = bandPadTop + rows * cardHeight + Math.max(0, rows - 1) * gapY + bandPadBottom;

    bands.push({ id: layerId, name: layerNames.get(layerId) ?? (layerId === '__other__' ? '平铺模块' : layerId), y: cursorY, height: bandHeight, count: bucket.length });

    for (let index = 0; index < bucket.length; index++)
    {
      const mod = bucket[index];

      const col = index % cols;

      const row = Math.floor(index / cols);

      const x = bandPadX + col * (cardWidth + gapX);

      const y = cursorY + bandPadTop + row * (cardHeight + gapY);

      const pos: BoardCardPosition = { id: mod.id, x, y, width: cardWidth, height: cardHeight, layerId };

      cards.push(pos);

      cardById.set(mod.id, pos);

      maxRight = Math.max(maxRight, x + cardWidth + bandPadX);
    }

    cursorY += bandHeight + bandGap;
  }

  const violatedPairs = new Set<string>();

  for (const diag of compilation?.diagnostics ?? [])
  {
    if (diag.severity === 'error' && (diag.kind === 'layer' || diag.kind === 'cycle' || diag.kind === 'undeclared' || diag.kind === 'private_access'))
      violatedPairs.add(diag.moduleId);
  }

  const edges: BoardEdgeGeometry[] = [];

  const visibleSet = new Set(visibleIds);

  const edgeLimit = visibleIds.length > 60 ? 120 : 400;

  for (const fromCard of cards)
  {
    const mod = graph.modules[fromCard.id];

    if (!mod)
      continue;

    for (const dep of mod.dependsOn)
    {
      if (!visibleSet.has(dep.on))
        continue;

      const toCard = cardById.get(dep.on);

      if (!toCard || toCard.id === fromCard.id)
        continue;

      const active = selectedId === fromCard.id || selectedId === toCard.id;

      const violated = violatedPairs.has(fromCard.id);

      if (!active && !violated && edges.length >= edgeLimit)
        continue;

      const x1 = fromCard.x + fromCard.width / 2;

      const y1 = fromCard.y + fromCard.height;

      const x2 = toCard.x + toCard.width / 2;

      const y2 = toCard.y;

      const midY = (y1 + y2) / 2;

      const path = y2 >= y1 ? `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}` : `M ${x1} ${fromCard.y} C ${x1} ${fromCard.y - 36}, ${x2} ${toCard.y + toCard.height + 36}, ${x2} ${toCard.y + toCard.height}`;

      edges.push({ key: `${fromCard.id}->${toCard.id}`, fromId: fromCard.id, toId: toCard.id, path, active, violated });
    }
  }

  return { width: maxRight, height: Math.max(220, cursorY + 12), bands, cards, edges };
}

interface CardProps
{
  node: ModuleNode;

  pos: BoardCardPosition;

  selected: boolean;

  compiling: boolean;

  errorCount: number;

  OnSelect(id: string): void;

  OnDrill(id: string): void;
}

const ModuleBoardCard = memo(function ModuleBoardCard({ node, pos, selected, compiling, errorCount, OnSelect, OnDrill }: CardProps)
{
  const status = compiling ? 'compiling' : errorCount > 0 ? 'error' : !node.confirmed ? 'pending' : 'ok';

  return <div className={'cbim-card is-' + status + (selected ? ' is-selected' : '')} style={{ transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`, width: pos.width, height: pos.height }} role="button" tabIndex={0} aria-pressed={selected} aria-label={`${node.name}（${node.id}）`} onClick={() => OnSelect(node.id)} onDoubleClick={() => { if (node.children.length > 0) OnDrill(node.id); }} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); OnSelect(node.id); } }}>
    {(selected || compiling) && <svg className="cbim-card-streak" viewBox={`0 0 ${pos.width} ${pos.height}`} aria-hidden="true"><rect x="1.5" y="1.5" width={pos.width - 3} height={pos.height - 3} rx="9" pathLength="100" /></svg>}
    <div className="cbim-card-head">
      <span className={'cbim-dot is-' + status} aria-hidden="true" />
      <strong className="cbim-card-title">{node.name}</strong>
      {node.risk && <span className={'cbim-glyph is-risk-' + node.risk} title={`风险：${node.risk}`}>{node.risk === 'high' ? '◆' : node.risk === 'medium' ? '◇' : '·'}</span>}
    </div>
    <div className="cbim-card-meta" aria-hidden="true">
      <span title={`依赖 ${node.dependsOn.length} 个模块`}>↳ {node.dependsOn.length}</span>
      <span title={`自动检查 ${node.checks.length} 项`}>✓ {node.checks.length}</span>
      {node.children.length > 0 ? <button type="button" className="cbim-drill-chip" title="下钻查看子模块" onClick={event => { event.stopPropagation(); OnDrill(node.id); }}>⊞ {node.children.length}</button> : <span title={`文件数 ${node.fileCount ?? 0}`}>{node.fileCount ?? 0}f</span>}
    </div>
  </div>;
});

export function CbimModuleBoard({ graph, scopeId, selectedId, compiling, compilation, keyword, OnSelect, OnDrill }: { graph: ModuleTreeGraph; scopeId: string | null; selectedId: string | undefined; compiling: boolean; compilation: CompilationResult | undefined; keyword: string; OnSelect(id: string): void; OnDrill(id: string): void })
{
  const layout = useMemo(() => computeBoardLayout(graph, scopeId, selectedId, compilation, keyword), [graph, scopeId, selectedId, compilation, keyword]);

  const errorByModule = useMemo(() => { const map = new Map<string, number>(); for (const diag of compilation?.diagnostics ?? []) if (diag.severity === 'error') map.set(diag.moduleId, (map.get(diag.moduleId) ?? 0) + 1); return map; }, [compilation]);

  if (!layout.cards.length)
    return <div className="cbim-board-empty" role="status">当前视图无匹配模块</div>;

  return <div className="cbim-board-viewport" role="region" aria-label="CBIM 分层模块架构板">
    <div className="cbim-board-stage" style={{ width: layout.width, height: layout.height }}>
      {layout.bands.map(band => <div key={band.id} className="cbim-layer-band" style={{ transform: `translate3d(0, ${band.y}px, 0)`, width: layout.width, height: band.height }}><span className="cbim-layer-pill">{band.name}<em>{band.count}</em></span></div>)}
      <svg className="cbim-edge-layer" width={layout.width} height={layout.height} aria-hidden="true">
        <defs>
          <marker id="cbim-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 7 4 L 0 7 z" /></marker>
          <marker id="cbim-arrow-active" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 7 4 L 0 7 z" /></marker>
        </defs>
        {layout.edges.map(edge => <g key={edge.key}>
          <path d={edge.path} className={'cbim-edge' + (edge.violated ? ' is-violated' : edge.active ? ' is-active' : '')} markerEnd={edge.active || edge.violated ? 'url(#cbim-arrow-active)' : 'url(#cbim-arrow)'} />
          {(edge.active || edge.violated || compiling) && <path d={edge.path} className={'cbim-edge-signal' + (edge.violated ? ' is-violated' : '')} />}
        </g>)}
      </svg>
      {layout.cards.map(pos => { const node = graph.modules[pos.id]; return node ? <ModuleBoardCard key={pos.id} node={node} pos={pos} selected={selectedId === pos.id} compiling={compiling} errorCount={errorByModule.get(pos.id) ?? 0} OnSelect={OnSelect} OnDrill={OnDrill} /> : null; })}
    </div>
  </div>;
}
