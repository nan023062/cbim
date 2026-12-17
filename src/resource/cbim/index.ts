/**
 * 作用定位：CBIM .cbim/ 协议存储与增量编译器的公开入口。
 * 设计原因：集中导出协议读写、架构师签认、旧项目迁移与增量编译实现，供业务层按端口装配。
 */
export { CbimProjectStore, type ArchitectSigner, type CbimModuleProposal, type LoadedCbimProject } from './store';

export { CbimModuleCompiler } from './compiler';
