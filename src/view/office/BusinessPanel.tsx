/**
 * 作用定位：业务架构实时编辑与 CBIM 架构师工作台视图；优先呈现与 CBIM 插件一致的分层动效架构板，同时兼容旧业务树。
 * 设计原因：以分层模块板、依赖流光脉冲和状态点替代冗长文字说明，结构提议由架构师在桌面端一键确认或驳回。
 */
import { ScrollWindow, IconButton, Button, FieldLabel, Icon, Input, ListItem } from '../../framework-ui';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';

import { BusinessNodeDialog, type BusinessEdit } from './BusinessNodeDialog';

import { CbimModuleBoard } from './CbimModuleBoard';

import type { BusinessArchitecture, BusinessSnapshot, CompilationResult, ModuleTreeGraph } from '../../bridge/contracts/discovery';

import { ResourceLogo } from '../shared/ResourceLogo';


export function BusinessPanel({ project, OnBack }: { project: string; OnBack(): void })
{
  const [snapshot, setSnapshot] = useState<BusinessSnapshot>();

  const [cbimState, setCbimState] = useState<{ graph: ModuleTreeGraph; hasCbimProject: boolean }>();

  const [viewMode, setViewMode] = useState<'board' | 'tree'>('board');

  const [scopeId, setScopeId] = useState<string | null>(null);

  const [compilation, setCompilation] = useState<CompilationResult>();

  const [compiling, setCompiling] = useState(false);

  const [notice, setNotice] = useState('');

  const [edit, setEdit] = useState<BusinessEdit>();

  const tree: BusinessArchitecture | undefined = useMemo(() => snapshot && { roots: snapshot.nodes.filter(node => node.parentId === null).map(node => node.id), nodes: snapshot.nodes.map(node => ({ ...node, children: snapshot.nodes.filter(child => child.parentId === node.id).map(child => child.id) })) }, [snapshot]);

  const [selected, setSelected] = useState<string>();

  const [query, setQuery] = useState('');

  const deferredQuery = useDeferredValue(query);

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const [refresh, setRefresh] = useState(0);

  const [loading, setLoading] = useState(true);

  const [error, setError] = useState('');

  useEffect(() => { let current = true; setLoading(true); setError(''); Promise.all([window.desktopMenu.BusinessArchitecture(project), window.desktopMenu.CbimGraph?.(project).catch(() => undefined)]).then(([value, cbim]) => { if (!current) return; setSnapshot(value); setCbimState(cbim); if (cbim?.hasCbimProject) setSelected(previous => previous && cbim.graph.modules[previous] ? previous : cbim.graph.roots[0]); else setSelected(previous => value.nodes.some(node => node.id === previous) ? previous : value.nodes.find(node => node.parentId === null)?.id); }).catch(err => { if (current) setError(String(err)); }).finally(() => { if (current) setLoading(false); }); return () => { current = false; }; }, [project, refresh]);

  const nodes = useMemo(() => new Map((tree?.nodes ?? []).map(node => [node.id, node])), [tree]);

  const parents = useMemo(() => { const map = new Map<string, string>(); for (const item of nodes.values()) for (const child of item.children) map.set(child, item.id); return map; }, [nodes]);

  const keyword = deferredQuery.trim().toLocaleLowerCase();

  const { rows, visited, branches } = useMemo(() => { const matches = new Set([...nodes.values()].filter(item => (item.name + ' ' + item.id + ' ' + item.summary).toLocaleLowerCase().includes(keyword)).map(item => item.id)); const visible = new Set(matches); for (const id of matches) { const seen = new Set<string>(); for (let parent = parents.get(id); parent && !seen.has(parent); parent = parents.get(parent)) { seen.add(parent); visible.add(parent); } } const nextRows: { id: string; depth: number }[] = []; const nextVisited = new Set<string>(); const pending = (tree?.roots ?? []).map(id => ({ id, depth: 0 })).reverse(); while (pending.length) { const row = pending.pop()!; const item = nodes.get(row.id); if (!item || nextVisited.has(row.id) || !visible.has(row.id)) continue; nextVisited.add(row.id); nextRows.push(row); if (keyword || !collapsed.has(row.id)) pending.push(...item.children.map(id => ({ id, depth: row.depth + 1 })).reverse()); } return { rows: nextRows, visited: nextVisited, branches: [...nodes.values()].filter(n => n.children.length).map(n => n.id) }; }, [nodes, parents, tree, keyword, collapsed]);

  const expandedAll = !branches.some(id => collapsed.has(id));
  const node = selected && (!keyword || visited.has(selected)) ? nodes.get(selected) : undefined;

  const cbimGraph = cbimState?.hasCbimProject ? cbimState.graph : undefined;

  const selectedModule = selected && cbimGraph ? cbimGraph.modules[selected] : undefined;

  const scopeBreadcrumbs = useMemo(() => { if (!cbimGraph || !scopeId) return [] as string[]; const chain: string[] = []; const seen = new Set<string>(); for (let current: string | null = scopeId; current && !seen.has(current); current = cbimGraph.modules[current]?.parentId ?? null) { seen.add(current); chain.unshift(current); } return chain; }, [cbimGraph, scopeId]);

  const dependents = useMemo(() => { if (!cbimGraph || !selectedModule) return [] as string[]; return Object.values(cbimGraph.modules).filter(item => item.dependsOn.some(dep => dep.on === selectedModule.id)).map(item => item.id).sort(); }, [cbimGraph, selectedModule]);

  const runCompile = async (allowedModules?: string[]) => { if (!window.desktopMenu.CbimCompile) return; setCompiling(true); setError(''); try { const result = await window.desktopMenu.CbimCompile(project, { allowedModules }); setCompilation(result); setNotice(result.ok ? `编译通过 · ${result.durationMs}ms` : `发现 ${result.diagnostics.filter(d => d.severity === 'error').length} 项错误`); } catch (err) { setError(String(err)); } finally { setCompiling(false); } };

  const confirmModules = async (ids: string[]) => { if (!window.desktopMenu.CbimConfirm) return; setLoading(true); try { const next = await window.desktopMenu.CbimConfirm(project, ids); setCbimState(next); setNotice('结构已确认并签认'); setRefresh(v => v + 1); } catch (err) { setError(String(err)); } finally { setLoading(false); } };

  const rejectModule = async (id: string) => { if (!window.desktopMenu.CbimReject) return; setLoading(true); try { const next = await window.desktopMenu.CbimReject(project, id, '架构师在桌面端驳回结构提议'); setCbimState(next); setNotice(`已驳回 ${id} 提议`); setRefresh(v => v + 1); } catch (err) { setError(String(err)); } finally { setLoading(false); } };

  const migrateToCbim = async () => { if (!window.desktopMenu.CbimMigrate) return; setLoading(true); try { const result = await window.desktopMenu.CbimMigrate(project); setNotice(`已迁移 ${result.migrated.length} 个模块至 .cbim/`); setRefresh(v => v + 1); } catch (err) { setError(String(err)); } finally { setLoading(false); } };

  const breadcrumbs: string[] = [];

  const ancestry = new Set<string>();

  for (let id = node?.id; id && !ancestry.has(id); id = parents.get(id))
  {
    ancestry.add(id);

    breadcrumbs.unshift(id);
  }

  const compileErrorCount = compilation ? compilation.diagnostics.filter(d => d.severity === 'error').length : 0;

  return <section {...ScrollWindow.native} className="business-page" aria-label="业务架构">
    <header><IconButton type="button" title="返回对话" aria-label="返回对话" onClick={OnBack}><Icon name="back" /></IconButton><h2>业务架构</h2>
      {cbimGraph && <div className="cbim-view-switch" role="group" aria-label="视图切换"><button type="button" aria-pressed={viewMode === 'board'} onClick={() => setViewMode('board')}>架构板</button><button type="button" aria-pressed={viewMode === 'tree'} onClick={() => setViewMode('tree')}>树</button></div>}
      {cbimGraph && <Button type="button" disabled={compiling} title="运行 CBIM 增量编译（依赖 + Lint）" onClick={() => void runCompile()}><span className={'cbim-dot ' + (compiling ? 'is-compiling' : compileErrorCount > 0 ? 'is-error' : 'is-ok')} />{compiling ? '编译中' : compilation ? (compileErrorCount > 0 ? `${compileErrorCount} 错` : '已通过') : '编译'}</Button>}
      {cbimGraph && cbimGraph.pendingProposals.length > 0 && <Button type="button" disabled={loading} title="确认全部待审结构提议" onClick={() => void confirmModules([])}><span className="cbim-dot is-pending" />确认 {cbimGraph.pendingProposals.length}</Button>}
      {!cbimGraph && snapshot && <Button type="button" disabled={loading} title="将旧业务树迁移至标准 .cbim/ 协议" onClick={() => void migrateToCbim()}>接入 .cbim/</Button>}
      <IconButton type="button" title="新增顶层业务节点" aria-label="新增顶层业务节点" disabled={!snapshot || loading} onClick={() => setEdit({ action: 'create', parentId: null })}><Icon name="folderAdd" /></IconButton><IconButton type="button" title="刷新业务架构" aria-label="刷新业务架构" disabled={loading} onClick={() => setRefresh(value => value + 1)}><Icon name="retry" size={18} /></IconButton></header>
    <div className="cbim-toolbar">
      <FieldLabel className="org-search"><Icon name="search" size={16} /><Input type="search" aria-label="搜索业务节点" placeholder="过滤模块或层" value={query} onChange={event => setQuery(event.target.value)} /></FieldLabel>
      {cbimGraph && <span className="cbim-pill is-ok"><span className="cbim-dot is-ok" />{Object.keys(cbimGraph.modules).length} 模块</span>}
      {cbimGraph && cbimGraph.pendingProposals.length > 0 && <span className="cbim-pill is-pending"><span className="cbim-dot is-pending" />{cbimGraph.pendingProposals.length} 待确认</span>}
      {notice && <span className="cbim-toast" role="status">{notice}</span>}
    </div>
    {error && <p role="alert">读取失败：{error}{tree && '。下方保留上次读取结果。'}</p>}
    {cbimGraph && viewMode === 'board' ? <div className="cbim-board-shell">
      <div>
        {scopeBreadcrumbs.length > 0 && <nav className="business-breadcrumbs" aria-label="作用域路径"><Button type="button" onClick={() => setScopeId(null)}>{cbimGraph.name}</Button>{scopeBreadcrumbs.map(id => <span key={id}> / <Button type="button" onClick={() => setScopeId(id)}>{cbimGraph.modules[id]?.name ?? id}</Button></span>)}</nav>}
        <CbimModuleBoard graph={cbimGraph} scopeId={scopeId} selectedId={selected} compiling={compiling} compilation={compilation} keyword={deferredQuery} OnSelect={id => setSelected(id)} OnDrill={id => { setScopeId(id); setSelected(cbimGraph.modules[id]?.children[0] ?? id); }} />
      </div>
      <aside className="cbim-inspector" aria-label="模块详情">{selectedModule ? <>
        <div className="org-detail-title"><h3>{selectedModule.name}</h3><div className="org-actions">
          {!selectedModule.confirmed && <Button type="button" disabled={loading} onClick={() => void confirmModules([selectedModule.id])}>确认</Button>}
          {!selectedModule.confirmed && <Button type="button" disabled={loading} onClick={() => void rejectModule(selectedModule.id)}>驳回</Button>}
          <Button type="button" disabled={compiling} onClick={() => void runCompile([selectedModule.id])}>编本块</Button>
          {selectedModule.children.length > 0 && <Button type="button" onClick={() => { setScopeId(selectedModule.id); setSelected(selectedModule.children[0]); }}>下钻</Button>}
        </div></div>
        <p className="business-id">{selectedModule.id}</p>
        <div className="cbim-inspector-pills">
          <span className={'cbim-pill ' + (selectedModule.confirmed ? 'is-ok' : 'is-pending')}><span className={'cbim-dot ' + (selectedModule.confirmed ? 'is-ok' : 'is-pending')} />{selectedModule.confirmed ? '已确认' : '待确认'}</span>
          {selectedModule.layer && <span className="cbim-pill">{selectedModule.layer}</span>}
          {selectedModule.mode && <span className="cbim-pill">{selectedModule.mode}</span>}
          {selectedModule.risk && <span className={'cbim-pill ' + (selectedModule.risk === 'high' ? 'is-error' : 'is-pending')}>{selectedModule.risk}</span>}
        </div>
        {selectedModule.pendingReason && <p role="status">提议理由：{selectedModule.pendingReason}</p>}
        <p className="business-summary">{selectedModule.summary || '—'}</p>
        {selectedModule.dependsOn.length > 0 && <><h4>依赖（{selectedModule.dependsOn.length}）</h4><div className="cbim-chip-row">{selectedModule.dependsOn.map(dep => <button key={dep.on} type="button" title={dep.why} onClick={() => setSelected(dep.on)}>↳ {cbimGraph.modules[dep.on]?.name ?? dep.on}</button>)}</div></>}
        {dependents.length > 0 && <><h4>被依赖（{dependents.length}）</h4><div className="cbim-chip-row">{dependents.map(id => <button key={id} type="button" onClick={() => setSelected(id)}>↰ {cbimGraph.modules[id]?.name ?? id}</button>)}</div></>}
        {selectedModule.checks.length > 0 && <><h4>自动检查（{selectedModule.checks.length}）</h4><div className="cbim-chip-row">{selectedModule.checks.map(chk => <span key={chk.id} className="cbim-pill" title={chk.what}>✓ {chk.id}</span>)}</div></>}
        {selectedModule.knowledge.lessons && <details><summary>纠正过的错误</summary><p className="business-summary">{selectedModule.knowledge.lessons}</p></details>}
        {selectedModule.knowledge.contract && <details><summary>对外契约</summary><p className="business-summary">{selectedModule.knowledge.contract}</p></details>}
        {compilation && compilation.diagnostics.filter(d => d.moduleId === selectedModule.id).length > 0 && <><h4>编译诊断</h4><ul className="cbim-diag-list">{compilation.diagnostics.filter(d => d.moduleId === selectedModule.id).slice(0, 12).map((d, index) => <li key={index} className={'cbim-diag-item' + (d.severity === 'baseline' ? ' is-baseline' : '')}><strong>{d.ruleId}</strong><div>{d.message}</div></li>)}</ul></>}
      </> : <p>点击模块卡片查看契约与依赖</p>}</aside>
    </div> : !tree ? <p role="status">{loading ? '正在读取业务架构…' : '未能加载业务架构。请刷新重试。'}</p> : !tree.nodes.length ? <div className="business-empty"><p>项目还没有业务节点。</p><p>从顶部新增节点，把目录和职责归入项目业务树。</p></div> : <div className="business-layout">
      <nav className="business-navigation" aria-label="业务节点">
        <div className="business-tree-actions"><IconButton aria-expanded={expandedAll} aria-label={expandedAll ? "全部收起" : "全部展开"} title={keyword ? "搜索时保持匹配分支展开" : undefined} disabled={!!keyword || !branches.length} onClick={() => setCollapsed(new Set(expandedAll ? branches : []))}><Icon name="chevron" /></IconButton></div>
        <ul {...ScrollWindow.native} className="business-tree">{rows.map(row => { const item = nodes.get(row.id)!; return <li key={item.id} style={{ paddingInlineStart: Math.min(row.depth, 5) * 12 }}><div>{item.children.length ? <IconButton type="button" className="business-toggle" disabled={!!keyword} aria-label={(collapsed.has(item.id) && !keyword ? '展开 ' : '收起 ') + item.name} aria-expanded={!!keyword || !collapsed.has(item.id)} onClick={() => setCollapsed(previous => { const next = new Set(previous); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next; })}>{collapsed.has(item.id) && !keyword ? '▸' : '▾'}</IconButton> : <span className="business-toggle">·</span>}<ListItem type="button" className="business-node" aria-current={selected === item.id ? 'true' : undefined} onClick={() => setSelected(item.id)}><span>{item.name || item.id}</span><small>{item.children.length ? item.children.length + ' 个子节点' : '叶子节点'}</small></ListItem></div></li>; })}</ul>
        {!rows.length && <p role="status">没有匹配的业务节点。</p>}
      </nav>
      <article className="business-detail" aria-label="业务节点详情">{node ? <>
        <nav className="business-breadcrumbs" aria-label="业务层级路径">{breadcrumbs.map((id, index) => <span key={id}>{index > 0 && ' / '}<Button type="button" onClick={() => setSelected(id)}>{nodes.get(id)?.name ?? id}</Button></span>)}</nav>
        <div className="org-detail-title"><h3>{node.name}</h3><div className="org-actions"><IconButton type="button" title="编辑业务节点" aria-label="编辑业务节点" disabled={loading} onClick={() => setEdit({ action: 'update', node: snapshot!.nodes.find(item => item.id === node.id)! })}><Icon name="edit" /></IconButton><IconButton type="button" title="新增下级业务节点" aria-label="新增下级业务节点" disabled={loading} onClick={() => setEdit({ action: 'create', parentId: node.id })}><Icon name="folderAdd" /></IconButton><IconButton type="button" title={node.children.length ? '请先移除或调整下级节点' : '删除业务节点'} aria-label="删除业务节点" disabled={loading || !!node.children.length} onClick={() => setEdit({ action: 'delete', node: snapshot!.nodes.find(item => item.id === node.id)! })}><Icon name="remove" /></IconButton></div></div><p className="business-id">{node.id}</p><small>{node.virtual ? '虚拟业务节点' : '业务工作区'}</small>
        <h4>工作流</h4>{snapshot?.nodes.find(item=>item.id===node.id)?.workflows?.length ? snapshot.nodes.find(item=>item.id===node.id)?.workflows?.map((flow,i)=><details key={i}><summary><ResourceLogo kind="workflow" name={flow.name} logo={flow.logo}/> {flow.name}</summary><p>正文引用 <code>{flow.reference}</code></p></details>):<p>尚未配置工作流。</p>}
        <h4>产出物和交付标准</h4>{snapshot?.nodes.find(item=>item.id===node.id)?.outputs?.length ? snapshot.nodes.find(item=>item.id===node.id)?.outputs?.map((out,i)=><section key={i}><strong>{out.name}</strong><p>{out.description}</p>{out.path&&<code>{out.path}</code>}{out.criteria.length?<ul>{out.criteria.map((c,j)=><li key={j}>{c}</li>)}</ul>:<p>尚未填写交付标准。</p>}</section>):<p>尚未配置产出物。</p>}
        <h4>业务职责</h4><p className="business-summary">{node.summary || '尚未填写职责说明。'}</p>
        <h4>直属子节点（{node.children.length}）</h4>{node.children.length ? <ul>{node.children.map(id => <li key={id}><Button type="button" disabled={!nodes.has(id)} onClick={() => setSelected(id)}>{nodes.get(id)?.name ?? id}</Button></li>)}</ul> : <p>没有直属子节点。</p>}
        <h4>来源与范围（{node.sources.length}）</h4>{node.sources.length ? <dl className="business-sources">{node.sources.map((source, index) => <div key={index}><dt>来源</dt><dd>{source.location}</dd><dt>范围</dt><dd>{source.scope || '未填写'}</dd></div>)}</dl> : <p>尚未登记来源范围。</p>}
      </> : <p>{keyword && !rows.length ? '没有匹配项。更换关键词或清空搜索后查看详情。' : '选择节点查看业务详情。'}</p>}</article>
    </div>}
    {snapshot && edit && <BusinessNodeDialog project={project} snapshot={snapshot} edit={edit} OnClose={() => setEdit(undefined)} OnSaved={value => { const created = value.nodes.find(item => !nodes.has(item.id)); setSnapshot(value); setSelected(created?.id ?? (value.nodes.some(item => item.id === selected) ? selected : value.nodes.at(-1)?.id)); setCollapsed(new Set()); setQuery(''); setError(''); }} />}
  </section>;
}
