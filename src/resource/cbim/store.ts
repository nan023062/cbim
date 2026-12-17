/**
 * 作用定位：直接读写项目目录中与 CBIM 插件（format: 4）完全同源的 .cbim/ 模块树存储协议。
 * 设计原因：消除客户端业务树与 CBIM 插件之间的双源漂移；结构提议、架构师 Ed25519 签认、演进历史与旧项目一次性迁移全部集中于本模块。
 */
import crypto from 'node:crypto';

import fs from 'node:fs/promises';

import path from 'node:path';

import { atomic } from '../../core/io/text-files';

import type { ModuleArrange, ModuleCheckSpec, ModuleControlMode, ModuleDependency, ModuleKnowledge, ModuleLayerRule, ModuleNode, ModuleRiskLevel, ModuleTreeGraph, StructureProposalSummary, Workspace, WorkspaceTree } from '../../framework/business';

interface RawProjectFile
{
  name?: string;

  summary?: string;

  roots?: string[];

  ignore?: string[];

  loose?:
  {
    path: string;

    why?: string
  }[];

  resolvers?: unknown[];

  format?: number;

  architects?:
  {
    name: string;

    key: string
  }[];

  layers?: Partial<ModuleLayerRule>[];
}

interface RawModuleFile
{
  name?: string;

  summary?: string;

  kind?: string;

  layer?: string;

  group?: string;

  public?: string[];

  dependsOn?:
  {
    on: string;

    why?: string
  }[];

  checks?: ModuleCheckSpec[];

  checkGap?: string;

  layers?: Partial<ModuleLayerRule>[];

  arrange?: ModuleArrange;

  exports?: string[];

  mode?: ModuleControlMode;

  risk?: ModuleRiskLevel;
}

interface ConfirmedEntry
{
  body?: Record<string, unknown>;

  known?: string[];

  by?: string;

  key?: string;

  at?: string;

  sig?: string;
}

interface ConfirmedFile
{
  format?: number;

  structure?: ConfirmedEntry;

  modules?: Record<string, ConfirmedEntry>;
}

interface PendingReasonRecord
{
  moduleId: string;

  summary: string;

  why: string;

  at: string;
}

/** 提交结构提议的统一请求载荷（与 CBIM 插件 change 语义一致）。 */
export interface CbimModuleProposal
{
  action: 'create' | 'update' | 'delete';

  id: string;

  why: string;

  name?: string;

  summary?: string;

  kind?: string;

  layer?: string;

  group?: string;

  public?: readonly string[];

  dependsOn?: readonly ModuleDependency[];

  checks?: readonly ModuleCheckSpec[];

  checkGap?: string;

  layers?: readonly ModuleLayerRule[];

  arrange?: ModuleArrange;

  exports?: readonly string[];

  mode?: ModuleControlMode;

  risk?: ModuleRiskLevel;

  knowledge?: Partial<ModuleKnowledge>;
}

/** 架构师签认凭据，与 CBIM 插件共用 Ed25519 公私钥对。 */
export interface ArchitectSigner
{
  name: string;

  publicKeyBase64: string;

  privateKeyPem: string;
}

/** 加载 .cbim/ 后返回的完整模块图与已确认基线集合。 */
export interface LoadedCbimProject
{
  graph: ModuleTreeGraph;

  confirmedKnown: ReadonlySet<string>;

  hasCbimProject: boolean;

  lintBaseline: Record<string, Record<string, string[]>>;
}

const skippedDirs = new Set(['.git', '.cbim', 'node_modules', 'dist', 'build', 'out', '.vite', 'test-results', '.worktrees', '.cindy-worktrees', '__pycache__']);

const knowledgeTitles: readonly [keyof Omit<ModuleKnowledge, 'extra'>, string][] = [
  ['duty', '职责'],
  ['boundary', '不负责'],
  ['intent', '设计意图'],
  ['contract', '契约'],
  ['deliberate', '刻意行为'],
  ['standard', '标准'],
  ['workflow', '工作流'],
  ['decisions', '决策记录'],
  ['lessons', '纠正过的错误'],
  ['verify', '验证'],
];

const titleToField = new Map<string, keyof Omit<ModuleKnowledge, 'extra'>>(knowledgeTitles.map(([field, title]) => [title, field]));

function slash(value: string): string
{
  return value.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

function normalizeLayers(raw?: readonly Partial<ModuleLayerRule>[]): ModuleLayerRule[]
{
  return (raw ?? []).filter(item => !!item.id).map(item => ({ id: String(item.id), name: String(item.name ?? item.id), summary: String(item.summary ?? ''), uses: [...(item.uses ?? []).map(String)], within: item.within !== false, free: !!item.free, observe: !!item.observe }));
}

async function readJsonOptional<T>(file: string): Promise<T | undefined>
{
  try
  {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  }
  catch (error)
  {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return undefined;

    throw error;
  }
}

async function readTextOptional(file: string): Promise<string>
{
  try
  {
    return await fs.readFile(file, 'utf8');
  }
  catch (error)
  {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return '';

    throw error;
  }
}

function parseKnowledgeMarkdown(markdown: string): ModuleKnowledge
{
  const result: ModuleKnowledge = {};

  const extra: Record<string, string> = {};

  let currentHeading: string | undefined;

  let buffer: string[] = [];

  function flush(): void
  {
    if (!currentHeading)
      return;

    const text = buffer.join('\n').trim();

    if (!text)
      return;

    const field = titleToField.get(currentHeading);

    if (field)
      result[field] = text;
    else
      extra[currentHeading] = text;
  }

  for (const line of markdown.replace(/\r\n/g, '\n').split('\n'))
  {
    const heading = line.match(/^##\s+(.+?)\s*$/);

    if (heading)
    {
      flush();

      currentHeading = heading[1];

      buffer = [];
    }
    else if (currentHeading)
      buffer.push(line);
  }

  flush();

  if (Object.keys(extra).length > 0)
    result.extra = extra;

  return result;
}

function formatKnowledgeMarkdown(name: string, knowledge: ModuleKnowledge): string
{
  const parts: string[] = [`# ${name}`];

  for (const [field, title] of knowledgeTitles)
  {
    const text = knowledge[field]?.trim();

    if (text)
      parts.push(`\n## ${title}\n\n${text}`);
  }

  for (const [heading, text] of Object.entries(knowledge.extra ?? {}))
  {
    if (text.trim())
      parts.push(`\n## ${heading}\n\n${text.trim()}`);
  }

  return parts.join('\n') + '\n';
}

function canonicalModuleBody(node: Pick<ModuleNode, 'name' | 'summary' | 'kind' | 'layer' | 'group' | 'public' | 'dependsOn' | 'checks' | 'checkGap' | 'layers' | 'arrange' | 'exports' | 'mode' | 'risk'>): Record<string, unknown>
{
  return {
    name: node.name,
    summary: node.summary,
    kind: node.kind ?? '',
    layer: node.layer ?? '',
    group: node.group ?? '',
    public: [...node.public],
    dependsOn: node.dependsOn.map(dep => ({ on: slash(dep.on), why: dep.why })),
    checks: node.checks.map(check => ({ id: check.id, what: check.what, run: check.run, ...(check.timeout !== undefined ? { timeout: check.timeout } : {}), ...(check.slow ? { slow: true } : {}) })),
    checkGap: node.checkGap ?? '',
    layers: node.layers.map(layer => ({ id: layer.id, name: layer.name, summary: layer.summary, uses: [...layer.uses], within: layer.within, free: layer.free, observe: layer.observe })),
    arrange: node.arrange ?? '',
    exports: [...node.exports],
    mode: node.mode ?? '',
    risk: node.risk ?? '',
  };
}

function canonicalStringify(value: unknown): string
{
  if (Array.isArray(value))
    return '[' + value.map(canonicalStringify).join(',') + ']';

  if (value && typeof value === 'object')
    return '{' + Object.keys(value as Record<string, unknown>).sort().map(key => JSON.stringify(key) + ':' + canonicalStringify((value as Record<string, unknown>)[key])).join(',') + '}';

  return JSON.stringify(value);
}

function isBodyConfirmed(node: ModuleNode, entry?: ConfirmedEntry): boolean
{
  if (!entry?.body)
    return false;

  const current = canonicalModuleBody(node);

  const keys = ['name', 'summary', 'kind', 'group', 'layer', 'public', 'dependsOn', 'checks', 'checkGap', 'layers', 'arrange', 'exports', 'mode', 'risk'] as const;

  for (const key of keys)
  {
    const currentValue = current[key];

    const confirmedValue = key === 'checks' && Array.isArray(entry.body.checks) ? entry.body.checks.map(({ id, what, run, timeout, slow }: ModuleCheckSpec) => ({ id, what, run, ...(timeout !== undefined ? { timeout } : {}), ...(slow ? { slow: true } : {}) })) : entry.body[key];

    if (canonicalStringify(currentValue ?? '') !== canonicalStringify(confirmedValue ?? (Array.isArray(currentValue) ? [] : '')))
      return false;
  }

  return true;
}

/** 面向磁盘 .cbim/ 协议的无状态存储工具类。 */
export class CbimProjectStore
{
  private constructor()
  {
  }

  /** 生成一对与 CBIM 插件兼容的 Ed25519 架构师签认密钥。 */
  public static GenerateArchitectKeyPair(name: string): ArchitectSigner
  {
    const pair = crypto.generateKeyPairSync('ed25519');

    const spki = pair.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;

    const privateKeyPem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

    return { name: name.trim() || 'architect', publicKeyBase64: spki.toString('base64'), privateKeyPem };
  }

  /** 检查目录是否已存在标准 .cbim/project.json。 */
  public static async HasProject(root: string): Promise<boolean>
  {
    return (await readJsonOptional<RawProjectFile>(path.join(root, '.cbim', 'project.json'))) !== undefined;
  }

  /** 初始化新项目的标准 .cbim/ 目录结构（format: 4）。 */
  public static async InitProject(root: string, options: { name?: string; summary?: string; layers?: readonly ModuleLayerRule[]; architects?: readonly { name: string; key: string }[] } = {}): Promise<void>
  {
    const cbimDir = path.join(root, '.cbim');

    await fs.mkdir(cbimDir, { recursive: true });

    await fs.mkdir(path.join(cbimDir, 'history'), { recursive: true });

    await fs.mkdir(path.join(cbimDir, 'local'), { recursive: true });

    const gitignoreFile = path.join(cbimDir, '.gitignore');

    if (!(await readTextOptional(gitignoreFile)))
      await atomic(gitignoreFile, 'local/\n');

    const projectFile = path.join(cbimDir, 'project.json');

    const existing = await readJsonOptional<RawProjectFile>(projectFile);

    if (!existing)
    {
      const body: RawProjectFile = {
        name: options.name?.trim() || path.basename(path.resolve(root)),
        summary: options.summary?.trim() || '',
        roots: [],
        ignore: [],
        loose: [{ path: '.cbim/cability/**', why: '能力维度员工组织树' }, { path: '.cbim/client/**', why: '客户端项目扩展配置' }],
        resolvers: [],
        format: 4,
        architects: [...(options.architects ?? [])],
        layers: [...(options.layers ?? [])],
      };

      await atomic(projectFile, JSON.stringify(body, null, 2) + '\n');
    }
  }

  /** 扫描并加载整个项目的 .cbim/ 虚拟程序集模块树、签认基线与待处理提议。 */
  public static async Load(root: string): Promise<LoadedCbimProject>
  {
    const projectJson = await readJsonOptional<RawProjectFile>(path.join(root, '.cbim', 'project.json'));

    const confirmedJson = await readJsonOptional<ConfirmedFile>(path.join(root, '.cbim', 'confirmed.json'));

    const lintBaseline = (await readJsonOptional<Record<string, Record<string, string[]>>>(path.join(root, '.cbim', 'lint-baseline.json'))) ?? {};

    const pendingReasons = (await readJsonOptional<Record<string, PendingReasonRecord>>(path.join(root, '.cbim', 'local', 'pending-proposals.json'))) ?? {};

    const hasCbimProject = projectJson !== undefined;

    const modules: Record<string, ModuleNode> = {};

    const confirmedKnown = new Set<string>();

    for (const entry of Object.values(confirmedJson?.modules ?? {}))
      for (const item of entry.known ?? [])
        confirmedKnown.add(item);

    if (hasCbimProject)
    {
      const discovered = await CbimProjectStore.DiscoverModuleIds(root);

      const idSet = new Set(discovered);

      for (const id of discovered)
      {
        const raw = (await readJsonOptional<RawModuleFile>(path.join(root, id, '.cbim', 'module.json'))) ?? {};

        const knowledgeText = await readTextOptional(path.join(root, id, '.cbim', 'KNOWLEDGE.md'));

        const parentId = CbimProjectStore.FindParentModule(id, idSet);

        const stats = await CbimProjectStore.CountModuleFiles(root, id, idSet);

        const node: ModuleNode = {
          id,
          parentId,
          name: raw.name?.trim() || path.basename(id),
          summary: raw.summary?.trim() || '',
          kind: raw.kind,
          layer: raw.layer,
          group: raw.group,
          public: [...(raw.public ?? ['**'])],
          dependsOn: (raw.dependsOn ?? []).map(dep => ({ on: slash(dep.on), why: dep.why ?? '' })),
          checks: [...(raw.checks ?? [])],
          checkGap: raw.checkGap,
          layers: normalizeLayers(raw.layers),
          arrange: raw.arrange ?? '',
          exports: [...(raw.exports ?? [])],
          mode: raw.mode ?? '',
          risk: raw.risk ?? '',
          children: [],
          knowledge: parseKnowledgeMarkdown(knowledgeText),
          confirmed: false,
          fileCount: stats.files,
          codeLines: stats.lines,
        };

        const confirmedEntry = confirmedJson?.modules?.[id];

        node.confirmed = isBodyConfirmed(node, confirmedEntry);

        if (!node.confirmed && pendingReasons[id])
          node.pendingReason = pendingReasons[id].why;

        modules[id] = node;
      }

      for (const node of Object.values(modules))
      {
        if (node.parentId && modules[node.parentId])
          modules[node.parentId] = { ...modules[node.parentId], children: [...modules[node.parentId].children, node.id].sort() };
      }
    }

    const roots = Object.values(modules).filter(node => node.parentId === null).map(node => node.id).sort();

    const pendingProposals: StructureProposalSummary[] = Object.values(modules).filter(node => !node.confirmed).map(node => ({ id: 'proposal:' + node.id, moduleId: node.id, summary: pendingReasons[node.id]?.summary ?? (confirmedJson?.modules?.[node.id] ? '结构声明与已确认版本存在差异' : '新提议模块，待架构师确认'), why: pendingReasons[node.id]?.why ?? '未填写理由', at: pendingReasons[node.id]?.at }));

    const graph: ModuleTreeGraph = {
      name: projectJson?.name?.trim() || path.basename(path.resolve(root)),
      summary: projectJson?.summary?.trim() || '',
      format: projectJson?.format ?? 4,
      architects: [...(projectJson?.architects ?? [])],
      layers: normalizeLayers(projectJson?.layers),
      modules,
      roots,
      pendingProposals,
    };

    return { graph, confirmedKnown, hasCbimProject, lintBaseline };
  }

  /** 将 CBIM 模块图投影为兼容旧接口的 WorkspaceTree。 */
  public static ToWorkspaceTree(graph: ModuleTreeGraph): WorkspaceTree
  {
    const nodes: Record<string, Workspace> = {};

    for (const mod of Object.values(graph.modules))
    {
      nodes[mod.id] = {
        kind: 'workspace',
        id: mod.id,
        name: mod.name,
        summary: mod.summary,
        sources: [{ location: mod.id, scope: mod.summary || mod.name }],
        children: [...mod.children],
        virtual: mod.children.length > 0 && (mod.fileCount ?? 0) === 0,
        layer: mod.layer,
        group: mod.group,
        mode: mod.mode,
        risk: mod.risk,
        public: mod.public,
        dependsOn: mod.dependsOn,
        checks: mod.checks,
        layers: mod.layers,
        exports: mod.exports,
        knowledge: mod.knowledge,
        confirmed: mod.confirmed,
        pendingReason: mod.pendingReason,
      };
    }

    return { roots: [...graph.roots], nodes };
  }

  /** 写入一条结构提议（不修改 confirmed.json，架构师确认前仅作提议）。 */
  public static async ProposeChange(root: string, proposal: CbimModuleProposal): Promise<LoadedCbimProject>
  {
    const id = slash(proposal.id);

    if (!id || id.startsWith('..') || path.isAbsolute(id) || id.split('/').some(part => part === '..' || part === '.cbim'))
      throw new Error('模块路径无效：' + proposal.id);

    if (!proposal.why.trim())
      throw new Error('结构提议必须填写理由 why');

    if (!(await CbimProjectStore.HasProject(root)))
      await CbimProjectStore.InitProject(root);

    const moduleDir = path.join(root, id);

    const cbimDir = path.join(moduleDir, '.cbim');

    const pendingFile = path.join(root, '.cbim', 'local', 'pending-proposals.json');

    const pending = (await readJsonOptional<Record<string, PendingReasonRecord>>(pendingFile)) ?? {};

    if (proposal.action === 'delete')
    {
      await fs.rm(path.join(cbimDir, 'module.json'), { force: true });

      await fs.rm(path.join(cbimDir, 'KNOWLEDGE.md'), { force: true });

      delete pending[id];
    }
    else
    {
      await fs.mkdir(cbimDir, { recursive: true });

      const existing = (await readJsonOptional<RawModuleFile>(path.join(cbimDir, 'module.json'))) ?? {};

      const existingKnowledge = parseKnowledgeMarkdown(await readTextOptional(path.join(cbimDir, 'KNOWLEDGE.md')));

      const nextModule: RawModuleFile = {
        ...existing,
        ...(proposal.name !== undefined ? { name: proposal.name.trim() } : { name: existing.name ?? path.basename(id) }),
        ...(proposal.summary !== undefined ? { summary: proposal.summary.trim() } : { summary: existing.summary ?? '' }),
        ...(proposal.kind !== undefined ? { kind: proposal.kind } : {}),
        ...(proposal.layer !== undefined ? { layer: proposal.layer } : {}),
        ...(proposal.group !== undefined ? { group: proposal.group } : {}),
        ...(proposal.public !== undefined ? { public: [...proposal.public] } : { public: existing.public ?? ['**'] }),
        ...(proposal.dependsOn !== undefined ? { dependsOn: proposal.dependsOn.map(dep => ({ on: slash(dep.on), why: dep.why })) } : {}),
        ...(proposal.checks !== undefined ? { checks: [...proposal.checks] } : {}),
        ...(proposal.checkGap !== undefined ? { checkGap: proposal.checkGap } : {}),
        ...(proposal.layers !== undefined ? { layers: [...proposal.layers] } : {}),
        ...(proposal.arrange !== undefined ? { arrange: proposal.arrange } : {}),
        ...(proposal.exports !== undefined ? { exports: [...proposal.exports] } : {}),
        ...(proposal.mode !== undefined ? { mode: proposal.mode } : {}),
        ...(proposal.risk !== undefined ? { risk: proposal.risk } : {}),
      };

      const nextKnowledge: ModuleKnowledge = { ...existingKnowledge, ...(proposal.knowledge ?? {}) };

      await atomic(path.join(cbimDir, 'module.json'), JSON.stringify(nextModule, null, 2) + '\n');

      await atomic(path.join(cbimDir, 'KNOWLEDGE.md'), formatKnowledgeMarkdown(nextModule.name || path.basename(id), nextKnowledge));

      pending[id] = { moduleId: id, summary: proposal.action === 'create' ? `新建模块 ${nextModule.name}` : `更新模块 ${nextModule.name} 结构声明`, why: proposal.why.trim(), at: new Date().toISOString() };
    }

    await fs.mkdir(path.dirname(pendingFile), { recursive: true });

    await atomic(pendingFile, JSON.stringify(pending, null, 2) + '\n');

    return CbimProjectStore.Load(root);
  }

  /** 架构师确认指定模块（或全部待确认模块），以 Ed25519 签名写入 confirmed.json 并记录历史。 */
  public static async Confirm(root: string, moduleIds: readonly string[], signer: ArchitectSigner): Promise<LoadedCbimProject>
  {
    const loaded = await CbimProjectStore.Load(root);

    if (!loaded.hasCbimProject)
      throw new Error('项目尚未接入 CBIM');

    const targets = moduleIds.length ? moduleIds.map(slash) : loaded.graph.pendingProposals.map(item => item.moduleId);

    const projectFile = path.join(root, '.cbim', 'project.json');

    const rawProject = (await readJsonOptional<RawProjectFile>(projectFile)) ?? {};

    const architects = [...(rawProject.architects ?? [])];

    if (!architects.some(item => item.key === signer.publicKeyBase64))
    {
      architects.push({ name: signer.name, key: signer.publicKeyBase64 });

      rawProject.architects = architects;

      await atomic(projectFile, JSON.stringify(rawProject, null, 2) + '\n');
    }

    const confirmedFile = path.join(root, '.cbim', 'confirmed.json');

    const confirmed = (await readJsonOptional<ConfirmedFile>(confirmedFile)) ?? { format: 4, modules: {} };

    confirmed.format = 4;

    confirmed.modules = confirmed.modules ?? {};

    const date = new Date().toISOString().slice(0, 10);

    const pendingFile = path.join(root, '.cbim', 'local', 'pending-proposals.json');

    const pending = (await readJsonOptional<Record<string, PendingReasonRecord>>(pendingFile)) ?? {};

    const privateKey = crypto.createPrivateKey(signer.privateKeyPem);

    for (const id of targets)
    {
      const node = loaded.graph.modules[id];

      if (!node)
        continue;

      const body = canonicalModuleBody(node);

      const payload = Buffer.from(canonicalStringify({ id, body, by: signer.name, at: date }), 'utf8');

      const sig = crypto.sign(null, payload, privateKey).toString('base64');

      confirmed.modules[id] = { body, known: confirmed.modules[id]?.known ?? [], by: signer.name, key: signer.publicKeyBase64, at: date, sig };

      const why = pending[id]?.why ?? '架构师确认当前结构';

      delete pending[id];

      const historyName = `${date}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.md`;

      await fs.mkdir(path.join(root, '.cbim', 'history'), { recursive: true });

      await atomic(path.join(root, '.cbim', 'history', historyName), `## ${date} 确认 ${id}\n\n- 架构师：${signer.name}\n- 理由：${why}\n`);
    }

    await atomic(confirmedFile, JSON.stringify(confirmed, null, 2) + '\n');

    await fs.mkdir(path.dirname(pendingFile), { recursive: true });

    await atomic(pendingFile, JSON.stringify(pending, null, 2) + '\n');

    return CbimProjectStore.Load(root);
  }

  /** 架构师驳回结构提议：已确认模块回滚至确认快照，未确认新模块移除 .cbim 声明。 */
  public static async Reject(root: string, moduleId: string, why: string, architectName = 'architect'): Promise<LoadedCbimProject>
  {
    const id = slash(moduleId);

    if (!why.trim())
      throw new Error('驳回结构提议必须填写理由');

    const confirmed = await readJsonOptional<ConfirmedFile>(path.join(root, '.cbim', 'confirmed.json'));

    const previous = confirmed?.modules?.[id]?.body;

    const cbimDir = path.join(root, id, '.cbim');

    if (previous)
      await atomic(path.join(cbimDir, 'module.json'), JSON.stringify(previous, null, 2) + '\n');
    else
    {
      await fs.rm(path.join(cbimDir, 'module.json'), { force: true });

      await fs.rm(path.join(cbimDir, 'KNOWLEDGE.md'), { force: true });
    }

    const pendingFile = path.join(root, '.cbim', 'local', 'pending-proposals.json');

    const pending = (await readJsonOptional<Record<string, PendingReasonRecord>>(pendingFile)) ?? {};

    delete pending[id];

    await fs.mkdir(path.dirname(pendingFile), { recursive: true });

    await atomic(pendingFile, JSON.stringify(pending, null, 2) + '\n');

    const date = new Date().toISOString().slice(0, 10);

    const historyName = `${date}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.md`;

    await fs.mkdir(path.join(root, '.cbim', 'history'), { recursive: true });

    await atomic(path.join(root, '.cbim', 'history', historyName), `## ${date} 驳回 ${id}\n\n- 架构师：${architectName}\n- 理由：${why.trim()}\n`);

    return CbimProjectStore.Load(root);
  }

  /** 一次性迁移旧版 .cbim/bussinss/business.json 节点至标准目录 .cbim/module.json（不做双写）。 */
  public static async MigrateLegacyBusiness(root: string, legacyNodes: readonly { id: string; name: string; summary: string; sources: readonly { location: string; scope: string }[]; workflows?: readonly { name: string; reference: string }[] }[]): Promise<{ migrated: string[]; skipped: string[] }>
  {
    if (!(await CbimProjectStore.HasProject(root)))
      await CbimProjectStore.InitProject(root);

    const migrated: string[] = [];

    const skipped: string[] = [];

    for (const node of legacyNodes)
    {
      const targetDir = slash(node.sources[0]?.location || '');

      if (!targetDir || targetDir === '.' || path.isAbsolute(targetDir) || targetDir.split('/').some(part => part === '..' || part === '.cbim'))
      {
        skipped.push(node.id);

        continue;
      }

      const existing = await readJsonOptional<RawModuleFile>(path.join(root, targetDir, '.cbim', 'module.json'));

      if (existing)
      {
        skipped.push(node.id);

        continue;
      }

      const workflowText = node.workflows?.length ? node.workflows.map(item => `- ${item.name}：${item.reference}`).join('\n') : undefined;

      await CbimProjectStore.ProposeChange(root, { action: 'create', id: targetDir, name: node.name, summary: node.summary, public: ['**'], knowledge: { duty: node.summary || node.name, ...(workflowText ? { workflow: workflowText } : {}) }, why: `从旧版业务树节点 ${node.id} 一次性迁移至标准 .cbim/ 模块协议` });

      migrated.push(targetDir);
    }

    const legacyFile = path.join(root, '.cbim', 'bussinss', 'business.json');

    const archivedFile = path.join(root, '.cbim', 'bussinss', 'business.migrated.json');

    if (migrated.length > 0 && (await readJsonOptional(legacyFile)) !== undefined)
      await fs.rename(legacyFile, archivedFile).catch(() => { });

    return { migrated, skipped };
  }

  private static async DiscoverModuleIds(root: string): Promise<string[]>
  {
    const found: string[] = [];

    async function visit(relativeDir: string): Promise<void>
    {
      const absolute = relativeDir ? path.join(root, relativeDir) : root;

      let entries;

      try
      {
        entries = await fs.readdir(absolute, { withFileTypes: true });
      }
      catch
      {
        return;
      }

      if (relativeDir && entries.some(entry => entry.isDirectory() && entry.name === '.cbim'))
      {
        const hasModule = await readJsonOptional<RawModuleFile>(path.join(absolute, '.cbim', 'module.json'));

        if (hasModule)
          found.push(slash(relativeDir));
      }

      for (const entry of entries)
      {
        if (!entry.isDirectory() || skippedDirs.has(entry.name))
          continue;

        if (entry.name === '.cbim')
          continue;

        const child = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;

        await visit(child);
      }
    }

    await visit('');

    return found.sort();
  }

  private static FindParentModule(id: string, idSet: ReadonlySet<string>): string | null
  {
    const parts = slash(id).split('/');

    for (let length = parts.length - 1; length >= 1; length--)
    {
      const candidate = parts.slice(0, length).join('/');

      if (idSet.has(candidate))
        return candidate;
    }

    return null;
  }

  private static async CountModuleFiles(root: string, moduleId: string, allModules: ReadonlySet<string>): Promise<{ files: number; lines: number }>
  {
    let files = 0;

    let lines = 0;

    const codePattern = /\.(?:[cm]?[jt]sx?|css|scss|html|py|cs|go|rs|java|lua|sql|json|yaml|yml)$/i;

    async function visit(relativeDir: string): Promise<void>
    {
      let entries;

      try
      {
        entries = await fs.readdir(path.join(root, relativeDir), { withFileTypes: true });
      }
      catch
      {
        return;
      }

      for (const entry of entries)
      {
        if (skippedDirs.has(entry.name) || entry.name === '.cbim')
          continue;

        const child = `${relativeDir}/${entry.name}`;

        if (entry.isDirectory())
        {
          if (!allModules.has(child))
            await visit(child);
        }
        else if (entry.isFile())
        {
          files++;

          if (codePattern.test(entry.name))
          {
            const text = await readTextOptional(path.join(root, child));

            if (text)
              lines += text.split(/\r?\n/).length;
          }
        }
      }
    }

    await visit(moduleId);

    return { files, lines };
  }
}
