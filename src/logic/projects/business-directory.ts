/**
 * 作用定位：业务架构实时编辑服务：原子保存定义、更新项目共享树，再向所有活动助理发布变化。
 * 设计原因：定义持久化、共享运行树与通知按提交顺序衔接，结构修改不以任务空闲为前提。
 */
import fs from 'node:fs/promises';

import path from 'node:path';

import { describeBusiness } from './project-trees';

import type { ProjectAccess } from './project-access';

import type { CompilationResult, ModuleTreeGraph, WorkspaceTree } from '../../framework/business';

import { CbimModuleCompiler, CbimProjectStore, type ArchitectSigner, type CbimModuleProposal } from '../../resource/cbim';

import { atomic } from '../../core/io/text-files';

import { businessSnapshotSchema, businessChangeSchema, type BusinessSnapshot, type BusinessChange } from './business-contract';

import { ArchitectureUpdate } from './architecture-update';

export class BusinessDirectory
{
  private readonly _writing = new Set<string>();

  private readonly _applied = new Map<string, number>();

  public constructor(private readonly _projects: ProjectAccess, private readonly _notify: (project: string, text: string) => void = () => { })
  {
  }

  public async Read(projectId: string): Promise<BusinessSnapshot>
  {
    return (await this._projects.Open(projectId)).trees.Business();
  }

  /** 用与页面编辑相同的项目锁，一次校验和提交商城实例的整棵子树。 */
  public async EditMarketNodes(projectId:string,revision:number,edit:(nodes:BusinessSnapshot['nodes'])=>void)
  {
    if(this._writing.has(projectId))throw Error('项目正在保存，请重试');
    this._writing.add(projectId);
    try{
      const project=await this._projects.Open(projectId),before=await this.Read(projectId);
      if(before.revision!==revision)throw Error('项目已更改，请重新预览差异');
      const nodes=structuredClone(before.nodes);
      edit(nodes);
      const result=businessSnapshotSchema.parse({revision:revision+1,nodes});
      const tree=this.Tree(result);
      await project.trees.SaveBusiness(result);
      project.runtime.project!.UpdateTree(tree);this._applied.set(projectId,result.revision);
      this._notify(projectId,ArchitectureUpdate.Describe('business',result.revision,before.nodes,result.nodes));
    }finally{this._writing.delete(projectId)}
  }

  /** 保存前后身份固定；删除仅移除架构定义，既有工作树与任务实例继续保留。 */
  public async Change(projectId: string, input: BusinessChange): Promise<BusinessSnapshot>
  {
    const change = businessChangeSchema.parse(input);

    if (this._writing.has(projectId))
      throw Error('业务架构正在保存，请稍后重试');

    this._writing.add(projectId);

    try
    {
      const project = await this._projects.Open(projectId);

      const previous = await this.Read(projectId);

      if (change.revision !== previous.revision)
        throw Error('业务架构已更新，请刷新后重试');

      let nodes = structuredClone(previous.nodes);

      if (change.action === 'create')
        nodes.push({ ...change.definition, id: 'business:' + crypto.randomUUID() });
      else
      {
        const index = nodes.findIndex(node => node.id === change.id);

        if (index < 0)
          throw Error('业务节点不存在');

        if (change.action === 'delete')
        {
          if (nodes.some(node => node.parentId === change.id))
            throw Error('请先移除或调整下级节点');

          nodes = nodes.filter(node => node.id !== change.id);
        }
        else
          nodes[index] = { ...nodes[index], ...change.definition, id: change.id };
      }

      const result = businessSnapshotSchema.parse({ revision: previous.revision + 1, nodes });

      await project.trees.SaveBusiness(result);

      project.runtime.project!.UpdateTree(this.Tree(result));

      this._applied.set(projectId, result.revision);

      this._notify(projectId, ArchitectureUpdate.Describe('business', result.revision, previous.nodes, result.nodes));

      return result;
    }
    finally
    {
      this._writing.delete(projectId);
    }
  }

  /** 页面与执行共享相同的最新定义。 */
  public Tree(snapshot: BusinessSnapshot): WorkspaceTree
  {
    return describeBusiness(snapshot);
  }

  public async Apply(projectId: string): Promise<void>
  {
    const project = await this._projects.Open(projectId);

    for (; ;)
    {
      const snapshot = await this.Read(projectId);

      if ((await this.Read(projectId)).revision !== snapshot.revision)
        continue;

      if ((this._applied.get(projectId) ?? -1) > snapshot.revision)
        continue;

      project.runtime.project!.UpdateTree(this.Tree(snapshot));

      this._applied.set(projectId, snapshot.revision);

      return;
    }
  }

  /** 直接读取项目目录 .cbim/ 的虚拟程序集模块图、分层规则与待确认提议。 */
  public async ReadCbimGraph(projectId: string): Promise<{ graph: ModuleTreeGraph; hasCbimProject: boolean }>
  {
    const project = await this._projects.Open(projectId);

    const loaded = await CbimProjectStore.Load(project.entry.path);

    if (loaded.hasCbimProject)
      project.runtime.project!.UpdateTree(CbimProjectStore.ToWorkspaceTree(loaded.graph), loaded.graph);

    return { graph: loaded.graph, hasCbimProject: loaded.hasCbimProject };
  }

  /** 提交一条 CBIM 模块结构提议（不修改 confirmed.json），同步更新运行时模块图。 */
  public async ProposeCbimModule(projectId: string, proposal: CbimModuleProposal): Promise<{ graph: ModuleTreeGraph; hasCbimProject: boolean }>
  {
    if (this._writing.has(projectId))
      throw Error('业务架构正在保存，请稍后重试');

    this._writing.add(projectId);

    try
    {
      const project = await this._projects.Open(projectId);

      const loaded = await CbimProjectStore.ProposeChange(project.entry.path, proposal);

      project.runtime.project!.UpdateTree(CbimProjectStore.ToWorkspaceTree(loaded.graph), loaded.graph);

      this._notify(projectId, `模块结构提议已写入：${proposal.id}（${proposal.why}），待架构师确认`);

      return { graph: loaded.graph, hasCbimProject: loaded.hasCbimProject };
    }
    finally
    {
      this._writing.delete(projectId);
    }
  }

  /** 由架构师在桌面端签认指定模块（或全部待确认提议），写入 confirmed.json 与 history/。 */
  public async ConfirmCbimModules(projectId: string, moduleIds: readonly string[], architectName = 'architect'): Promise<{ graph: ModuleTreeGraph; hasCbimProject: boolean }>
  {
    if (this._writing.has(projectId))
      throw Error('业务架构正在保存，请稍后重试');

    this._writing.add(projectId);

    try
    {
      const project = await this._projects.Open(projectId);

      const signer = await this.LoadOrCreateSigner(project.entry.path, architectName);

      const loaded = await CbimProjectStore.Confirm(project.entry.path, moduleIds, signer);

      project.runtime.project!.UpdateTree(CbimProjectStore.ToWorkspaceTree(loaded.graph), loaded.graph);

      this._notify(projectId, `架构师 ${signer.name} 已确认模块结构（${moduleIds.length ? moduleIds.join('、') : '全部待确认项'}）`);

      return { graph: loaded.graph, hasCbimProject: loaded.hasCbimProject };
    }
    finally
    {
      this._writing.delete(projectId);
    }
  }

  /** 架构师驳回结构提议并回滚 module.json 至最近确认快照。 */
  public async RejectCbimModule(projectId: string, moduleId: string, why: string, architectName = 'architect'): Promise<{ graph: ModuleTreeGraph; hasCbimProject: boolean }>
  {
    if (this._writing.has(projectId))
      throw Error('业务架构正在保存，请稍后重试');

    this._writing.add(projectId);

    try
    {
      const project = await this._projects.Open(projectId);

      const loaded = await CbimProjectStore.Reject(project.entry.path, moduleId, why, architectName);

      project.runtime.project!.UpdateTree(CbimProjectStore.ToWorkspaceTree(loaded.graph), loaded.graph);

      this._notify(projectId, `架构师已驳回模块 ${moduleId} 结构提议：${why}`);

      return { graph: loaded.graph, hasCbimProject: loaded.hasCbimProject };
    }
    finally
    {
      this._writing.delete(projectId);
    }
  }

  /** 对项目或指定变更文件运行 CBIM 增量编译（静态依赖 + 模块级 Lint）。 */
  public async CompileCbim(projectId: string, options: { changedFiles?: readonly string[]; allowedModules?: readonly string[]; includeSlow?: boolean; gate?: boolean } = {}, signal = new AbortController().signal): Promise<CompilationResult>
  {
    const project = await this._projects.Open(projectId);

    const compiler = new CbimModuleCompiler();

    return compiler.CompileChanges({ root: project.entry.path, changedFiles: options.changedFiles ?? [], allowedModules: options.allowedModules, includeSlow: options.includeSlow, gate: options.gate }, signal);
  }

  /** 将旧版 .cbim/bussinss/business.json 一次性迁移至标准 .cbim/ 模块树协议。 */
  public async MigrateToCbim(projectId: string): Promise<{ migrated: string[]; skipped: string[]; graph: ModuleTreeGraph }>
  {
    if (this._writing.has(projectId))
      throw Error('业务架构正在保存，请稍后重试');

    this._writing.add(projectId);

    try
    {
      const project = await this._projects.Open(projectId);

      const legacy = await this.Read(projectId);

      const outcome = await CbimProjectStore.MigrateLegacyBusiness(project.entry.path, legacy.nodes);

      const loaded = await CbimProjectStore.Load(project.entry.path);

      project.runtime.project!.UpdateTree(CbimProjectStore.ToWorkspaceTree(loaded.graph), loaded.graph);

      return { ...outcome, graph: loaded.graph };
    }
    finally
    {
      this._writing.delete(projectId);
    }
  }

  private async LoadOrCreateSigner(root: string, name: string): Promise<ArchitectSigner>
  {
    const file = path.join(root, '.cbim', 'local', 'architect-signer.json');

    try
    {
      const existing = JSON.parse(await fs.readFile(file, 'utf8')) as ArchitectSigner;

      if (existing.publicKeyBase64 && existing.privateKeyPem)
        return { ...existing, name: name.trim() || existing.name };
    }
    catch
    {
      // 初次确认时生成本机架构师签认密钥对并存入不入库的 .cbim/local/。
    }

    const created = CbimProjectStore.GenerateArchitectKeyPair(name);

    await fs.mkdir(path.dirname(file), { recursive: true });

    await atomic(file, JSON.stringify(created, null, 2));

    return created;
  }
}
