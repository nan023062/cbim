/**
 * 作用定位：岗位与主会话采用同一种能力配置；账号凭据和执行授权不属于此数据。
 * 设计原因：统一助理与成员的能力数据形状，配置声明不混入凭据、运行句柄或授权状态。
 */
export interface AgentConfiguration
{
  model?:
  {
    engine: string;

    profileId: string;

    modelId: string
  };

  skills?: readonly
  {
    id: string;

    name: string;

    logo?: string;

    content: string
  }[];

  connectorIds?: readonly string[];
}

export interface TeamDescription
{
  readonly name?: string;

  readonly position?: string;

  readonly id: string;

  readonly kind: 'team';

  readonly children: readonly (TeamDescription | TeamMember)[];
}

/** 办公室按工作区岗位登记构造组织视图；同一角色可在不同团队任职。 */
export interface TeamMember extends AgentConfiguration
{
  id: string;

  name: string;

  readonly kind: 'agent';

  agentId: string;

  position: string;

  model: NonNullable<AgentConfiguration['model']>;

  available: boolean;

  reason?: string;
}

/** 团队的直属下级可以是子团队，也可以是具体岗位上的 Agent。 */
export class Team
{
  public readonly kind = 'team' as const;

  public readonly children: readonly (Team | TeamMember)[];

  public constructor(public readonly id: string, children: readonly (Team | TeamMember)[], public readonly name?: string, public readonly position?: string)
  {
    this.children = Object.freeze(children.map(child => child.kind === 'team' ? child : Object.freeze({ ...child, model: Object.freeze({ ...child.model }) })));

    Object.freeze(this);
  }

  /** 按岗位实例查询；同一角色可以在不同岗位任职。 */
  public FindMember(memberId: string): TeamMember | undefined
  {
    for (const child of this.children)
    {
      if (child.kind === 'team')
      {
        const found = child.FindMember(memberId);

        if (found)
          return found;
      }
      else if (child.id === memberId)
        return child;
    }

    return undefined;
  }
}

/** 剥离项目记忆与本机凭据后可跨项目移植的组织员工节点。 */
export interface PortableOrganizationNode
{
  id: string;

  parentId: string | null;

  kind: 'team' | 'agent';

  name: string;

  position: string;

  skills: readonly
  {
    id: string;

    name: string;

    logo?: string;

    content: string
  }[];

  connectorIds: readonly string[];

  lessons?: readonly string[];
}

/** 可跨项目导入导出的员工组织包，不含项目历史、工作树或模型凭据。 */
export interface PortableOrganizationPackage
{
  format: 1;

  exportedAt: string;

  sourceLabel?: string;

  nodes: readonly PortableOrganizationNode[];
}

/** 员工组织跨项目移植工具类：显式剥离项目记忆与本机模型凭据，校验结构无环。 */
export class PortableTeamTools
{
  private constructor()
  {
  }

  /** 将组织节点列表清洗为可跨项目移植的员工包（剥离模型账号与项目运行态）。 */
  public static Export(nodes: readonly { id: string; parentId: string | null; kind: 'team' | 'agent'; name: string; position: string; teamSkills?: readonly { id: string; name: string; logo?: string; content: string }[]; configuration?: { skills?: readonly { id: string; name: string; logo?: string; content: string }[]; connectorIds?: readonly string[] }; lessons?: readonly string[] }[], sourceLabel?: string): PortableOrganizationPackage
  {
    const cleaned: PortableOrganizationNode[] = nodes.map(node => ({ id: node.id, parentId: node.parentId, kind: node.kind, name: node.name.trim(), position: node.position.trim(), skills: [...((node.kind === 'team' ? node.teamSkills : node.configuration?.skills) ?? []).map(skill => ({ id: skill.id, name: skill.name, ...(skill.logo ? { logo: skill.logo } : {}), content: skill.content }))], connectorIds: [...(node.configuration?.connectorIds ?? [])], ...(node.lessons?.length ? { lessons: [...node.lessons] } : {}), }));

    return PortableTeamTools.Validate({ format: 1, exportedAt: new Date().toISOString(), ...(sourceLabel ? { sourceLabel } : {}), nodes: cleaned });
  }

  /** 校验跨项目员工包完整性、无环归属及零模型凭据泄漏。 */
  public static Validate(pkg: PortableOrganizationPackage): PortableOrganizationPackage
  {
    if (!pkg || pkg.format !== 1 || !Array.isArray(pkg.nodes))
      throw new Error('无效的跨项目员工组织包');

    const byId = new Map<string, PortableOrganizationNode>();

    for (const node of pkg.nodes)
    {
      if (!node.id || byId.has(node.id))
        throw new Error('员工组织包节点 ID 缺失或重复：' + node.id);

      if ('model' in node || 'apiKey' in node || 'history' in node)
        throw new Error('跨项目员工组织包不得携带模型凭据或项目记忆');

      byId.set(node.id, node);
    }

    for (const node of pkg.nodes)
    {
      const seen = new Set<string>([node.id]);

      let parent = node.parentId;

      while (parent !== null)
      {
        const ancestor = byId.get(parent);

        if (!ancestor || ancestor.kind !== 'team' || seen.has(parent) || seen.size >= 64)
          throw new Error('员工组织包存在无效归属或循环层级：' + node.id);

        seen.add(parent);

        parent = ancestor.parentId;
      }
    }

    return pkg;
  }
}
