/**
 * 作用定位：项目组织的持久编辑服务：保留节点身份，以版本化单文件提交整棵树。
 * 设计原因：稳定身份与版本化提交保护实时编辑，保存更新共享目录并通知助理，已运行角色仍保留快照。
 */
import { describeOrganization } from './project-trees';

import type { ProjectAccess } from './project-access';

import { ArchitectureUpdate } from './architecture-update';

import { PortableTeamTools, type PortableOrganizationPackage, type TeamDescription } from '../../framework/cability/team';

import { organizationChangeSchema, organizationSnapshotSchema, type OrganizationSnapshot, type OrganizationChange, type OrganizationNode } from './organization-contract';

export class OrganizationDirectory
{
  private readonly _writing = new Set<string>();

  public constructor(private readonly _projects: ProjectAccess, private readonly _prepare: (project: string, snapshot: OrganizationSnapshot) => Promise<() => void> = async () => () => { }, private readonly _notify: (project: string, text: string) => void = () => { }, private readonly _defaultModel: () => Promise<NonNullable<OrganizationNode['configuration']>['model']> = async () => undefined)
  {
  }

  public IsWriting(project: string): boolean
  {
    return this._writing.has(project);
  }

  public async Read(projectId: string): Promise<OrganizationSnapshot>
  {
    const project = await this._projects.Open(projectId);

    return project.trees.Organization();
  }

  /** 用与页面编辑相同的项目锁，一次校验和提交商城实例的整棵子树。 */
  public async EditMarketNodes(projectId:string,revision:number,edit:(nodes:OrganizationSnapshot['nodes'])=>void)
  {
    if(this._writing.has(projectId))throw Error('项目正在保存，请重试');
    this._writing.add(projectId);
    try{
      const project=await this._projects.Open(projectId),before=await this.Read(projectId);
      if(before.revision!==revision)throw Error('项目已更改，请重新预览差异');
      const nodes=structuredClone(before.nodes);
      edit(nodes);
      const result=organizationSnapshotSchema.parse({revision:revision+1,nodes});
      const names=new Set<string>();for(const node of nodes){const k=JSON.stringify([node.parentId,node.name.toLocaleLowerCase()]);if(names.has(k))throw Error('同级节点名称重复');names.add(k);} const apply=await this._prepare(projectId,result);
      await project.trees.SaveOrganization(result);
      apply();
      this._notify(projectId,ArchitectureUpdate.Describe('organization',result.revision,before.nodes,result.nodes));
    }finally{this._writing.delete(projectId)}
  }

  public async Change(projectId: string, input: OrganizationChange): Promise<OrganizationSnapshot>
  {
    const change = organizationChangeSchema.parse(input);

    if (this._writing.has(projectId))
      throw Error('组织正在保存，请稍后重试');

    this._writing.add(projectId);

    try
    {
      const project = await this._projects.Open(projectId);

      const previous = await this.Read(projectId);

      if (previous.revision !== change.revision)
        throw Error('组织已被其他操作更新，请刷新后重试');

      let nodes = structuredClone(previous.nodes);

      if (change.action !== 'delete' && change.teamSkills && (change.action === 'create' ? change.kind : nodes.find(n=>n.id===change.id)?.kind) !== 'team') throw Error('团队技能仅适用于团队');

      if (change.action === 'create')
        nodes.push({ id: 'org:' + crypto.randomUUID(), kind: change.kind, ...(change.teamSkills && {teamSkills:change.teamSkills}), ...(change.kind === 'agent' && { configuration: { model: await this._defaultModel(), skills: [], connectorIds: [] } }), parentId: change.parentId, name: change.name, position: change.position });
      else
      {
        const node = nodes.find(node => node.id === change.id);

        if (!node)
          throw Error('组织节点不存在');

        if (change.action === 'delete')
        {
          if (nodes.some(child => child.parentId === node.id))
            throw Error('不能删除非空团队，请先移除或调整下级节点');

          nodes = nodes.filter(item => item.id !== node.id);
        }
        else
        {
          node.name = change.name;

          node.position = change.position;
          if(change.teamSkills)node.teamSkills=change.teamSkills;

          node.parentId = change.parentId;
        }
      }

      if (change.action !== 'delete' && nodes.filter(node => node.parentId === change.parentId && node.name.toLocaleLowerCase() === change.name.toLocaleLowerCase()).length > 1)
        throw Error('同一团队下已存在同名节点');

      const result = organizationSnapshotSchema.parse({ revision: previous.revision + 1, nodes });

      const apply = await this._prepare(projectId, result);

      await project.trees.SaveOrganization(result);

      apply();

      this._notify(projectId, ArchitectureUpdate.Describe('organization', result.revision, previous.nodes.map(({ configuration, ...node }) => node), result.nodes.map(({ configuration, ...node }) => node)));

      return result;
    }
    finally
    {
      this._writing.delete(projectId);
    }
  }

  /** 转换只改变组织视图；能力配置随后由 AgentSettings 装配。 */
  public Describe(snapshot: OrganizationSnapshot): TeamDescription['children']
  {
    return describeOrganization(snapshot);
  }

  /** 导出剥离项目记忆与本机凭据的可移植员工组织包。 */
  public async ExportPortable(projectId: string, sourceLabel?: string): Promise<PortableOrganizationPackage>
  {
    const snapshot = await this.Read(projectId);

    return PortableTeamTools.Export(snapshot.nodes, sourceLabel);
  }

  /** 将跨项目员工组织包导入当前项目，自动按目标机器默认模型绑定岗位，不携带源项目记忆。 */
  public async ImportPortable(projectId: string, pkg: PortableOrganizationPackage, replace = false): Promise<OrganizationSnapshot>
  {
    const validated = PortableTeamTools.Validate(pkg);

    if (this._writing.has(projectId))
      throw Error('组织正在保存，请稍后重试');

    this._writing.add(projectId);

    try
    {
      const project = await this._projects.Open(projectId);

      const previous = await this.Read(projectId);

      const defaultModel = await this._defaultModel();

      const idMap = new Map<string, string>();

      for (const node of validated.nodes)
        idMap.set(node.id, 'org:' + crypto.randomUUID());

      const imported: OrganizationNode[] = validated.nodes.map(node => ({
        id: idMap.get(node.id)!,
        kind: node.kind,
        parentId: node.parentId ? idMap.get(node.parentId) ?? null : null,
        name: node.name,
        position: node.position,
        ...(node.kind === 'team' && node.skills.length ? { teamSkills: [...node.skills] } : {}),
        ...(node.kind === 'agent' ? { configuration: { ...(defaultModel ? { model: defaultModel } : {}), skills: [...node.skills], connectorIds: [...node.connectorIds] } } : {}),
      }));

      const nodes = replace ? imported : [...structuredClone(previous.nodes), ...imported];

      const result = organizationSnapshotSchema.parse({ revision: previous.revision + 1, nodes });

      const apply = await this._prepare(projectId, result);

      await project.trees.SaveOrganization(result);

      apply();

      this._notify(projectId, `已导入跨项目员工组织（${imported.length} 个节点，仅携带专业能力与技能）`);

      return result;
    }
    finally
    {
      this._writing.delete(projectId);
    }
  }
}
