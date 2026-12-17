# CBIM 模块协议与增量编译

## 设计意图

直接读写项目目录中与 CBIM 插件（`format: 4`）同源的 `.cbim/` 虚拟程序集模块树存储，并提供宿主侧的增量编译执行器（静态跨模块依赖检查 + 模块级自动 Lint）。

本目录属于 `src/resource`，仅依赖 `src/core` 与 `src/framework/business`，不反向依赖业务逻辑层或界面层。

### 增量检查回执

取消使编译请求中止，不返回成功。任务终验执行慢检并核对结构提议。已指定授权模块时，缺失的模块声明不可当作空工程放行。命令执行失败、输入在检查中变化都阻止交付。每条实际执行的命令退出时复核本模块与直接依赖，发现输入变化就中止后续检查。整批结束时再核对先前检查过的模块。缓存只保存稳定通过的检查，校验范围包括本模块与直接依赖的文件内容和模块声明。多个编译请求在同一进程中按工程串行合并回执。

## 主要组成

| 组成 | 定位 |
| --- | --- |
| [CbimProjectStore](store.ts) | 读写 `.cbim/project.json`、`confirmed.json`、`history/` 及各模块 `.cbim/module.json`、`KNOWLEDGE.md`；支持提议、Ed25519 签认、驳回与旧业务树一次性迁移。 |
| [CbimModuleCompiler](compiler.ts) | 实现 `ModuleCompilerPort`，扫描源码跨模块引用、执行静态依赖校验与模块级缓存 Lint，产出结构化编译诊断。 |
| [index](index.ts) | 对外公开入口。 |

<!-- architecture:generated:start -->

## 架构关系

```mermaid
classDiagram
class N_fdd92c904fff["CbimModuleCompiler"]
click N_fdd92c904fff href "compiler.ts"
class N_08e641ec46d1["CbimProjectStore"]
click N_08e641ec46d1 href "store.ts"
class N_0c6eb3afc36d["ModuleCompilerPort"] {
  <<boundary>>
}
click N_0c6eb3afc36d href "../../framework/business/module-graph.ts"
class N_eebb1ba59a05["index"] {
  <<module>>
}
click N_eebb1ba59a05 href "index.ts"
N_fdd92c904fff ..> N_08e641ec46d1 : 依赖
N_0c6eb3afc36d <|.. N_fdd92c904fff
N_eebb1ba59a05 ..> N_08e641ec46d1 : 依赖
N_eebb1ba59a05 ..> N_fdd92c904fff : 依赖
```

外部继承／实现边界：[ModuleCompilerPort](../../framework/business/module-graph.ts)。

[上层设计](../ARCHITECTURE.md)

<!-- architecture:generated:end -->
