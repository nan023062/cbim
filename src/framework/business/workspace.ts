/**
 * 作用定位：Workspace 描述一个业务模块节点（虚拟程序集）的范围、来源、分层与依赖；这些静态节点构成 Project 的业务树。
 * 设计原因：以纯接口表达业务结构，兼容历史工作区字段并承载 CBIM 模块协议，使树查询无需创建工作副本或启动 Agent。
 */
import type { ModuleCheckSpec, ModuleControlMode, ModuleDependency, ModuleKnowledge, ModuleLayerRule, ModuleRiskLevel } from './module-graph';

export interface Workspace
{
  readonly kind: 'workspace';

  id: string;

  name: string;

  summary: string;

  sources:
  {
    location: string;

    scope: string
  }[];

  children: string[];

  virtual?: boolean;

  layer?: string;

  group?: string;

  mode?: ModuleControlMode;

  risk?: ModuleRiskLevel;

  public?: readonly string[];

  dependsOn?: readonly ModuleDependency[];

  checks?: readonly ModuleCheckSpec[];

  layers?: readonly ModuleLayerRule[];

  exports?: readonly string[];

  knowledge?: ModuleKnowledge;

  confirmed?: boolean;

  pendingReason?: string;
}

export interface WorkspaceTree
{
  nodes: Record<string, Workspace>;

  roots: string[];
}
