/**
 * 作用定位：CBIM 虚拟程序集模块树的纯领域模型、静态结构校验器与增量编译范围规划器。
 * 设计原因：把分层、兄弟单向依赖、公开面、风险规格与增量编译规划沉淀为无磁盘依赖的纯规则，使客户端与插件共享同一语义。
 */
export type ModuleControlMode = 'strict' | 'improve' | 'observe' | '';

export type ModuleRiskLevel = 'low' | 'medium' | 'high' | '';

export type ModuleArrange = '' | 'group';

/** 单级容器内的一条分层声明，控制子模块间允许的依赖方向。 */
export interface ModuleLayerRule
{
  id: string;

  name: string;

  summary: string;

  uses: readonly string[];

  within: boolean;

  free: boolean;

  observe: boolean;
}

/** 模块声明的一条对外依赖及其业务理由。 */
export interface ModuleDependency
{
  on: string;

  why: string;
}

/** 挂在模块上的自动检查命令定义。 */
export interface ModuleCheckSpec
{
  id: string;

  what: string;

  run: string;

  timeout?: number;

  slow?: boolean;
}

/** 模块知识文档（KNOWLEDGE.md）按标准小节拆分后的结构化视图。 */
export interface ModuleKnowledge
{
  duty?: string;

  boundary?: string;

  intent?: string;

  contract?: string;

  verify?: string;

  deliberate?: string;

  standard?: string;

  workflow?: string;

  decisions?: string;

  lessons?: string;

  extra?: Record<string, string>;
}

/** 尚未由架构师签认的一条结构提议摘要。 */
export interface StructureProposalSummary
{
  id: string;

  moduleId: string;

  summary: string;

  why: string;

  at?: string;
}

/** 单个虚拟程序集模块节点的完整只读快照。 */
export interface ModuleNode
{
  id: string;

  parentId: string | null;

  name: string;

  summary: string;

  kind?: string;

  layer?: string;

  group?: string;

  public: readonly string[];

  dependsOn: readonly ModuleDependency[];

  checks: readonly ModuleCheckSpec[];

  checkGap?: string;

  layers: readonly ModuleLayerRule[];

  arrange: ModuleArrange;

  exports: readonly string[];

  mode: ModuleControlMode;

  risk: ModuleRiskLevel;

  children: readonly string[];

  knowledge: ModuleKnowledge;

  confirmed: boolean;

  pendingReason?: string;

  fileCount?: number;

  codeLines?: number;
}

/** 整棵 CBIM 工程模块树的只读图快照。 */
export interface ModuleTreeGraph
{
  name: string;

  summary: string;

  format: number;

  architects: readonly
  {
    name: string;

    key: string
  }[];

  layers: readonly ModuleLayerRule[];

  modules: Record<string, ModuleNode>;

  roots: readonly string[];

  pendingProposals: readonly StructureProposalSummary[];
}

/** 源码或产物中静态扫描得到的一条实际跨模块引用。 */
export interface ObservedModuleDependency
{
  fromModule: string;

  toModule: string;

  file: string;

  target: string;

  line?: number;
}

export type CompileViolationKind = 'layer' | 'cycle' | 'undeclared' | 'private_access' | 'unexported_child' | 'parent_dep_limit' | 'risk_spec_gap' | 'lint_failed' | 'unconfirmed_structure' | 'out_of_scope_write' | 'execution_error';

/** 统一编译诊断项，既用于界面呈现，也用于失败后回灌 Agent 返修。 */
export interface CompileDiagnostic
{
  kind: CompileViolationKind;

  severity: 'error' | 'baseline' | 'warning';

  moduleId: string;

  ruleId: string;

  file?: string;

  line?: number;

  target?: string;

  message: string;

  actual?: string;

  expected?: string;

  suggestion?: string;
}

/** 按真实改动计算出的增量编译计划范围。 */
export interface CompileScope
{
  changedFiles: readonly string[];

  changedModules: readonly string[];

  ancestorModules: readonly string[];

  downstreamModules: readonly string[];

  orderedTargets: readonly string[];

  outOfScopeFiles: readonly string[];
}

/** 单次增量编译的完整结果回执。 */
export interface CompilationResult
{
  ok: boolean;

  blockedByStructure: boolean;

  scope: CompileScope;

  diagnostics: readonly CompileDiagnostic[];

  baselineCount: number;

  durationMs: number;

  checkedAt: string;
}

/** 成员 Agent 派发前按目标模块装配的最小上下文包。 */
export interface ModuleContextPack
{
  targets: readonly
  {
    id: string;

    name: string;

    summary: string;

    layer?: string;

    mode: ModuleControlMode;

    risk: ModuleRiskLevel;

    public: readonly string[];

    dependsOn: readonly ModuleDependency[];

    knowledge: ModuleKnowledge;
  }[];

  dependencies: readonly
  {
    id: string;

    name: string;

    summary: string;

    public: readonly string[];

    contract?: string;
  }[];
}

/** 增量编译执行端口，由资源层接入真实磁盘与命令检查。 */
export interface ModuleCompilerPort
{
  CompileChanges(request: { root: string; allowedModules?: readonly string[]; changedFiles: readonly string[]; includeSlow?: boolean; gate?: boolean }, signal: AbortSignal): Promise<CompilationResult>;
}

/** 统一路径斜杠与前导前缀，确保跨平台比较一致。 */
function normalizePath(value: string): string
{
  return value.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

/** 简单通配符匹配，支持 **、* 与 ?。 */
function matchGlob(pattern: string, target: string): boolean
{
  const normalizedPattern = normalizePath(pattern);

  const normalizedTarget = normalizePath(target);

  if (normalizedPattern === '**' || normalizedPattern === '*')
    return true;

  const escaped = normalizedPattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '::DOUBLE_STAR::').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/::DOUBLE_STAR::/g, '.*');

  return new RegExp('^' + escaped + '$').test(normalizedTarget);
}

/** 无状态模块图与增量编译规划工具类。 */
export class ModuleGraphPlanner
{
  private constructor()
  {
  }

  /** 将项目相对文件路径归属到最近祖先模块；未命中返回 null。 */
  public static OwnerModule(graph: ModuleTreeGraph, relativeFile: string): string | null
  {
    const file = normalizePath(relativeFile);

    if (!file || file.startsWith('.cbim/') || file.split('/').includes('..'))
      return null;

    let matched: string | null = null;

    for (const id of Object.keys(graph.modules))
    {
      const prefix = normalizePath(id);

      if (!prefix)
        continue;

      if (file === prefix || file.startsWith(prefix + '/'))
      {
        if (!matched || prefix.length > matched.length)
          matched = id;
      }
    }

    return matched;
  }

  /** 读取模块生效的管控严格度（未显式声明时沿父链继承，根默认 strict）。 */
  public static EffectiveMode(graph: ModuleTreeGraph, moduleId: string): 'strict' | 'improve' | 'observe'
  {
    let current: string | null = moduleId;

    const seen = new Set<string>();

    while (current && !seen.has(current))
    {
      seen.add(current);

      const node: ModuleNode | undefined = graph.modules[current];

      if (!node)
        break;

      if (node.mode === 'strict' || node.mode === 'improve' || node.mode === 'observe')
        return node.mode;

      current = node.parentId;
    }

    return 'strict';
  }

  /** 读取模块生效的风险等级（未显式声明时沿父链继承）。 */
  public static EffectiveRisk(graph: ModuleTreeGraph, moduleId: string): ModuleRiskLevel
  {
    let current: string | null = moduleId;

    const seen = new Set<string>();

    while (current && !seen.has(current))
    {
      seen.add(current);

      const node: ModuleNode | undefined = graph.modules[current];

      if (!node)
        break;

      if (node.risk)
        return node.risk;

      current = node.parentId;
    }

    return '';
  }

  /** 返回模块从自身到顶层的祖先链（不含自身）。 */
  public static Ancestors(graph: ModuleTreeGraph, moduleId: string): string[]
  {
    const list: string[] = [];

    const seen = new Set<string>([moduleId]);

    let parent = graph.modules[moduleId]?.parentId ?? null;

    while (parent && !seen.has(parent))
    {
      seen.add(parent);

      if (graph.modules[parent])
        list.push(parent);

      parent = graph.modules[parent]?.parentId ?? null;
    }

    return list;
  }

  /** 判断某路径是否属于指定模块自身或其任意子模块。 */
  public static IsWithinModule(moduleId: string, candidateId: string): boolean
  {
    const base = normalizePath(moduleId);

    const target = normalizePath(candidateId);

    return target === base || target.startsWith(base + '/');
  }

  /** 检查文件是否命中目标模块的公开面声明。 */
  public static MatchesPublicSurface(node: ModuleNode, relativeFile: string): boolean
  {
    const file = normalizePath(relativeFile);

    const prefix = normalizePath(node.id) + '/';

    const inner = file.startsWith(prefix) ? file.slice(prefix.length) : file;

    if (inner.startsWith('.cbim/'))
      return true;

    if (!node.public.length)
      return true;

    return node.public.some(pattern => matchGlob(pattern, inner));
  }

  /** 根据真实变更文件与任务授权模块列表计算增量编译范围与自底向上顺序。 */
  public static PlanIncrementalScope(graph: ModuleTreeGraph, changedFiles: readonly string[], allowedModules?: readonly string[]): CompileScope
  {
    const normalizedFiles = [...new Set(changedFiles.map(normalizePath).filter(Boolean))].sort();

    const changedModuleSet = new Set<string>();

    const publicChangedModules = new Set<string>();

    const outOfScopeFiles: string[] = [];

    const normalizedAllowed = allowedModules?.map(normalizePath).filter(id => Object.hasOwn(graph.modules, id));

    for (const file of normalizedFiles)
    {
      if (file.split('/').includes('..') || file.startsWith('/') || /^[A-Za-z]:/.test(file))
      {
        outOfScopeFiles.push(file);

        continue;
      }

      if (file.startsWith('.cbim/local/'))
        continue;

      const owner = ModuleGraphPlanner.OwnerModule(graph, file);

      if (owner)
      {
        changedModuleSet.add(owner);

        const node = graph.modules[owner];

        if (node && ModuleGraphPlanner.MatchesPublicSurface(node, file))
          publicChangedModules.add(owner);
      }

      if (normalizedAllowed)
      {
        const permitted = owner && normalizedAllowed.some(allowed => ModuleGraphPlanner.IsWithinModule(allowed, owner));

        if (!permitted)
          outOfScopeFiles.push(file);
      }
    }

    const ancestorSet = new Set<string>();

    for (const id of changedModuleSet)
    {
      for (const ancestor of ModuleGraphPlanner.Ancestors(graph, id))
      {
        if (!changedModuleSet.has(ancestor))
          ancestorSet.add(ancestor);
      }
    }

    const downstreamSet = new Set<string>();

    if (publicChangedModules.size > 0)
    {
      for (const candidate of Object.values(graph.modules))
      {
        if (changedModuleSet.has(candidate.id) || ancestorSet.has(candidate.id))
          continue;

        const dependsOnChanged = candidate.dependsOn.some(dep => { const target = normalizePath(dep.on); return [...publicChangedModules].some(changed => changed === target || changed.startsWith(target + '/')); });

        if (dependsOnChanged)
          downstreamSet.add(candidate.id);
      }
    }

    const depth = (id: string) => normalizePath(id).split('/').length;

    const changedModules = [...changedModuleSet].sort((a, b) => depth(b) - depth(a) || a.localeCompare(b));

    const ancestorModules = [...ancestorSet].sort((a, b) => depth(b) - depth(a) || a.localeCompare(b));

    const downstreamModules = [...downstreamSet].sort((a, b) => depth(b) - depth(a) || a.localeCompare(b));

    const orderedTargets = [...changedModules, ...ancestorModules, ...downstreamModules];

    return { changedFiles: normalizedFiles, changedModules, ancestorModules, downstreamModules, orderedTargets, outOfScopeFiles };
  }

  /** 为员工 Agent 装配最小模块上下文：目标模块完整知识 + 直接依赖模块公开面与契约。 */
  public static BuildModuleContext(graph: ModuleTreeGraph, moduleIds: readonly string[]): ModuleContextPack
  {
    const targetIds = [...new Set(moduleIds.map(normalizePath).filter(id => !!graph.modules[id]))];

    const targetSet = new Set(targetIds);

    const targets = targetIds.map(id => { const node = graph.modules[id]; return { id: node.id, name: node.name, summary: node.summary, layer: node.layer, mode: ModuleGraphPlanner.EffectiveMode(graph, node.id), risk: ModuleGraphPlanner.EffectiveRisk(graph, node.id), public: [...node.public], dependsOn: node.dependsOn.map(dep => ({ ...dep })), knowledge: { ...node.knowledge } }; });

    const depIds = new Set<string>();

    for (const id of targetIds)
    {
      for (const dep of graph.modules[id].dependsOn)
      {
        const depId = normalizePath(dep.on);

        if (graph.modules[depId] && !targetSet.has(depId))
          depIds.add(depId);
      }
    }

    const dependencies = [...depIds].sort().map(id => { const node = graph.modules[id]; return { id: node.id, name: node.name, summary: node.summary, public: [...node.public], contract: node.knowledge.contract }; });

    return { targets, dependencies };
  }

  /** 按 CBIM 规则执行静态结构校验（分层、无环、声明、公开面、上级上限与风险规格）。 */
  public static ValidateStaticRules(graph: ModuleTreeGraph, observedDeps: readonly ObservedModuleDependency[], confirmedKnown?: ReadonlySet<string>): CompileDiagnostic[]
  {
    const diagnostics: CompileDiagnostic[] = [];

    const emittedKeys = new Set<string>();

    const severityFor = (moduleId: string, knownKey: string): 'error' | 'baseline' | 'warning' => { const mode = ModuleGraphPlanner.EffectiveMode(graph, moduleId); if (mode === 'observe') return 'warning'; if (mode === 'improve' && confirmedKnown?.has(knownKey)) return 'baseline'; return 'error'; };

    const pushDiagnostic = (knownKey: string, item: Omit<CompileDiagnostic, 'severity'>) => { const dedupe = `${knownKey}|${item.moduleId}|${item.file ?? ''}|${item.target ?? ''}`; if (emittedKeys.has(dedupe)) return; emittedKeys.add(dedupe); diagnostics.push({ ...item, severity: severityFor(item.moduleId, knownKey) }); };

    const findCommonScope = (fromId: string, toId: string): { scopeId: string | null; fromBranch: string; toBranch: string; layers: readonly ModuleLayerRule[]; arrange: ModuleArrange } => { const fromChain = [...ModuleGraphPlanner.Ancestors(graph, fromId).reverse(), fromId]; const toChain = [...ModuleGraphPlanner.Ancestors(graph, toId).reverse(), toId]; let commonIndex = -1; for (let index = 0; index < Math.min(fromChain.length, toChain.length); index++) { if (fromChain[index] === toChain[index]) commonIndex = index; else break; } const scopeId = commonIndex >= 0 ? fromChain[commonIndex] : null; const fromBranch = fromChain[commonIndex + 1] ?? fromId; const toBranch = toChain[commonIndex + 1] ?? toId; const layers = scopeId ? graph.modules[scopeId].layers : graph.layers; const arrange = scopeId ? graph.modules[scopeId].arrange : ''; return { scopeId, fromBranch, toBranch, layers, arrange }; };

    const isDeclared = (fromNode: ModuleNode, toId: string): boolean => fromNode.dependsOn.some(dep => { const target = normalizePath(dep.on); return toId === target || toId.startsWith(target + '/'); });

    const edgeGraph = new Map<string, Set<string>>();

    const addEdge = (from: string, to: string) => { if (from === to) return; let next = edgeGraph.get(from); if (!next) { next = new Set<string>(); edgeGraph.set(from, next); } next.add(to); };

    for (const node of Object.values(graph.modules))
    {
      for (const dep of node.dependsOn)
      {
        const target = normalizePath(dep.on);

        if (graph.modules[target])
          addEdge(node.id, target);
      }
    }

    for (const obs of observedDeps)
    {
      const fromNode = graph.modules[obs.fromModule];

      const toNode = graph.modules[obs.toModule];

      if (!fromNode || !toNode || fromNode.id === toNode.id)
        continue;

      addEdge(fromNode.id, toNode.id);

      const { scopeId, fromBranch, toBranch, layers, arrange } = findCommonScope(fromNode.id, toNode.id);

      if (!isDeclared(fromNode, toNode.id))
        pushDiagnostic(`undeclared:${fromNode.id}>${toNode.id}`, { kind: 'undeclared', moduleId: fromNode.id, ruleId: 'cbim/declared-dependency', file: obs.file, line: obs.line, target: obs.target, message: `${fromNode.id} 使用了 ${toNode.id}，但未在 dependsOn 中声明`, actual: obs.target, expected: `在 ${fromNode.id}/.cbim/module.json 声明依赖或消除引用`, suggestion: `若属合理依赖请提交结构提议并说明 why，否则移至允许模块或通过公开端口注入` });

      if (layers.length > 0 && arrange !== 'group')
      {
        const fromBranchNode = graph.modules[fromBranch];

        const toBranchNode = graph.modules[toBranch];

        const fromLayer = layers.find(layer => layer.id === fromBranchNode?.layer);

        const toLayer = layers.find(layer => layer.id === toBranchNode?.layer);

        if (fromLayer && toLayer && !fromLayer.free && !fromLayer.observe)
        {
          const sameLayerAllowed = fromLayer.id === toLayer.id && fromLayer.within;

          const crossLayerAllowed = fromLayer.uses.includes(toLayer.id);

          if (!sameLayerAllowed && !crossLayerAllowed)
            pushDiagnostic(`layer:${fromBranch}>${toBranch}`, { kind: 'layer', moduleId: fromNode.id, ruleId: 'cbim/layer-direction', file: obs.file, line: obs.line, target: obs.target, message: `${fromBranch}（${fromLayer.name}）不得依赖 ${toBranch}（${toLayer.name}）`, actual: `${fromBranch} -> ${toBranch}`, expected: `${fromLayer.name} 仅允许依赖：${fromLayer.uses.length ? fromLayer.uses.join('、') : '无'}`, suggestion: '调整实现归属或经由下层端口反转依赖，禁止跨层反向引用' });
        }
      }

      if (!ModuleGraphPlanner.MatchesPublicSurface(toNode, obs.target))
        pushDiagnostic(`private:${fromNode.id}>${toNode.id}`, { kind: 'private_access', moduleId: fromNode.id, ruleId: 'cbim/public-surface', file: obs.file, line: obs.line, target: obs.target, message: `${fromNode.id} 绕过了 ${toNode.id} 的公开面直接引用内部文件 ${obs.target}`, actual: obs.target, expected: `${toNode.id} 公开面：${toNode.public.join(', ')}`, suggestion: `改从 ${toNode.id} 的公开入口导入，或提议扩展其 public 公开面` });

      if (toNode.parentId && toNode.parentId !== fromNode.parentId && !ModuleGraphPlanner.IsWithinModule(toNode.parentId, fromNode.id))
      {
        const toParent = graph.modules[toNode.parentId];

        if (toParent && toParent.exports.length > 0 && !toParent.exports.includes('*') && !toParent.exports.includes(toNode.id) && !toParent.exports.includes(toNode.id.slice(toParent.id.length + 1)))
          pushDiagnostic(`unexported:${fromNode.id}>${toNode.id}`, { kind: 'unexported_child', moduleId: fromNode.id, ruleId: 'cbim/exported-children', file: obs.file, line: obs.line, target: obs.target, message: `${toNode.id} 未被上级 ${toParent.id} 通过 exports 对外公开`, actual: toNode.id, expected: `${toParent.id} 公开子模块：${toParent.exports.join(', ')}`, suggestion: `改用 ${toParent.id} 对外公开的入口模块` });
      }

      if (fromNode.parentId && scopeId !== fromNode.parentId)
      {
        const parentNode = graph.modules[fromNode.parentId];

        if (parentNode && !ModuleGraphPlanner.IsWithinModule(parentNode.id, toNode.id) && !isDeclared(parentNode, toNode.id))
          pushDiagnostic(`parent-limit:${fromNode.id}>${toNode.id}`, { kind: 'parent_dep_limit', moduleId: fromNode.id, ruleId: 'cbim/parent-dependency-limit', file: obs.file, line: obs.line, target: obs.target, message: `子模块 ${fromNode.id} 跨出上级 ${parentNode.id} 依赖 ${toNode.id}，超出了上级声明的依赖上限`, actual: toNode.id, expected: `上级 ${parentNode.id} 的 dependsOn 覆盖 ${toNode.id}`, suggestion: `先向架构师提议为 ${parentNode.id} 增加对 ${toNode.id} 的依赖或消除跨界引用` });
      }
    }

    const cycleNodes = ModuleGraphPlanner.FindCycles(edgeGraph);

    for (const cycle of cycleNodes)
    {
      const key = 'cycle:' + [...cycle].sort().join('+');

      const chain = [...cycle, cycle[0]].join(' → ');

      for (const member of cycle)
        pushDiagnostic(key, { kind: 'cycle', moduleId: member, ruleId: 'cbim/no-cycles', message: `模块依赖成环：${chain}`, actual: chain, expected: '兄弟与跨层依赖保持单向无环', suggestion: '提取共享契约至更低层模块或通过端口反转打断循环' });
    }

    const requiredByRisk: Record<'low' | 'medium' | 'high', readonly (keyof Omit<ModuleKnowledge, 'extra'>)[]> = {
      low: ['duty'],
      medium: ['duty', 'intent'],
      high: ['duty', 'boundary', 'intent', 'contract', 'verify'],
    };

    const labels: Record<string, string> = { duty: '职责', boundary: '不负责', intent: '设计意图', contract: '契约', verify: '验证' };

    for (const node of Object.values(graph.modules))
    {
      const risk = ModuleGraphPlanner.EffectiveRisk(graph, node.id);

      if (!risk)
        continue;

      for (const field of requiredByRisk[risk])
      {
        if (!node.knowledge[field]?.trim())
          pushDiagnostic(`spec:${node.id}:${field}`, { kind: 'risk_spec_gap', moduleId: node.id, ruleId: 'cbim/risk-spec', message: `${node.id} 为 ${risk} 风险模块，缺少「${labels[field] ?? field}」说明`, expected: `在 ${node.id}/.cbim/KNOWLEDGE.md 补齐「${labels[field] ?? field}」`, suggestion: '补充真实契约与验证信息，勿为过检编造' });
      }

      if (risk === 'high' && !node.checks.length)
        pushDiagnostic(`spec:${node.id}:checks`, { kind: 'risk_spec_gap', moduleId: node.id, ruleId: 'cbim/risk-lint', message: `${node.id} 为高风险模块，缺少自动 lint 检查`, expected: `在 ${node.id}/.cbim/module.json 配置 checks`, suggestion: '挂载至少一条可执行自动检查' });
    }

    return diagnostics;
  }

  /** 在有向依赖图中查找强连通循环组件，返回归一化环列表。 */
  private static FindCycles(edges: ReadonlyMap<string, ReadonlySet<string>>): string[][]
  {
    let index = 0;

    const indices = new Map<string, number>();

    const lowlink = new Map<string, number>();

    const stack: string[] = [];

    const onStack = new Set<string>();

    const cycles: string[][] = [];

    function visit(node: string): void
    {
      indices.set(node, index);

      lowlink.set(node, index);

      index++;

      stack.push(node);

      onStack.add(node);

      for (const next of edges.get(node) ?? [])
      {
        if (!indices.has(next))
        {
          visit(next);

          lowlink.set(node, Math.min(lowlink.get(node)!, lowlink.get(next)!));
        }
        else if (onStack.has(next))
          lowlink.set(node, Math.min(lowlink.get(node)!, indices.get(next)!));
      }

      if (lowlink.get(node) === indices.get(node))
      {
        const component: string[] = [];

        for (; ;)
        {
          const item = stack.pop()!;

          onStack.delete(item);

          component.push(item);

          if (item === node)
            break;
        }

        if (component.length > 1)
          cycles.push(component.reverse());
      }
    }

    for (const node of [...edges.keys()].sort())
      if (!indices.has(node))
        visit(node);

    return cycles;
  }
}
