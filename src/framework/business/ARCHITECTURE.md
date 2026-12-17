# 业务架构

## 设计意图

业务与能力是对偶视图：能力树组织团队和角色，业务树以 Project 为根，其余节点均为 Workspace。每个 Workspace 在拥有子工作区的同时，承载自身业务描述及来源。Logic 从已校验的正式知识快照读取这棵树。

工作区通过 Project.ResolveWorkflows 沿实际父子关系读取本节点和逐级祖先声明的 Workflow，保留原始定义节点。

模块图按最近目录识别文件归属。任务显式传入授权列表时，只有已登记模块及其子树可写，空列表没有写权限。未指定列表表示手动检查，不限制到某个任务。项目级声明不属于任务模块，本机缓存跳过。路径必须相对工程根，拒绝越界片段。

## 主要组成

| 组成 | 定位 |
| --- | --- |
| [WorkflowScope](workflow.ts) | 按工作区的组织关系解析可用 Workflow 和各项来源。 |
| [Project](project.ts) | 业务树唯一根，提供直属工作区与按身份查询。 |
| [WorkspaceInstance](workspace-instance.ts) | 私有持有 Git worktree 使用权，解析实际业务目录，并在关闭或打开失败时释放使用权。 |
| [WorkspaceInstanceFactory](workspace-instance.ts) | 按办公室和仓库打开 worktree 使用权。 |
| [Workspace](workspace.ts) | 内部节点和叶子均承载业务；children 指向下级工作区。 |
| [WorkspaceTree](workspace.ts) | 项目直属模块与按身份索引的模块节点。 |
| [ModuleGraphPlanner](module-graph.ts) | CBIM 虚拟程序集模块图的纯领域规划器：归属判定、增量编译范围计算、静态结构校验与最小上下文装配。 |

<!-- architecture:generated:start -->

## 架构关系

### 关系组 1：Project

```mermaid
classDiagram
class N_ee8d75ac0790["Project"]
click N_ee8d75ac0790 href "project.ts"
class N_6f43b8a6a14d["WorkspaceTree"] {
  <<interface>>
}
click N_6f43b8a6a14d href "workspace.ts"
class N_66c4069025a2["ModuleGraphPlanner"]
click N_66c4069025a2 href "module-graph.ts"
class N_85e77893bfd9["Workspace"] {
  <<interface>>
}
click N_85e77893bfd9 href "workspace.ts"
class N_958990e17266["WorkflowScope"]
click N_958990e17266 href "workflow.ts"
class N_c26b7944d23b["WorkspaceInstanceFactory"] {
  <<interface>>
}
click N_c26b7944d23b href "workspace-instance.ts"
N_958990e17266 ..> N_6f43b8a6a14d : 依赖
N_ee8d75ac0790 ..> N_6f43b8a6a14d : 依赖
N_ee8d75ac0790 ..> N_66c4069025a2 : 依赖
N_ee8d75ac0790 ..> N_85e77893bfd9 : 依赖
N_ee8d75ac0790 ..> N_958990e17266 : 依赖
N_ee8d75ac0790 ..> N_c26b7944d23b : 依赖
N_6f43b8a6a14d ..> N_85e77893bfd9 : 依赖
```

### 关系组 2：WorkspaceInstance

```mermaid
classDiagram
class N_ae8ab1ec117e["WorkspaceInstance"]
click N_ae8ab1ec117e href "workspace-instance.ts"
```

### 跨图协作

按引用方归并目标，保留全部跨图关系；分图只用于阅读，不表示新增模块或依赖边界。

| 引用方 | 关系 | 目标 |
| --- | --- | --- |
| [Project](project.ts)（图 1） | 依赖 | [WorkspaceInstance](workspace-instance.ts)（图 2） |
| [WorkspaceInstance](workspace-instance.ts)（图 2） | 依赖 | [Workspace](workspace.ts)（图 1）、[WorkspaceInstanceFactory](workspace-instance.ts)（图 1） |

[上层设计](../ARCHITECTURE.md)

<!-- architecture:generated:end -->
