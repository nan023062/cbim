/**
 * 作用定位：桌面菜单通信接口及项目、队列和架构快照的公开类型入口。
 * 设计原因：集中重导出页面所需的数据契约，宿主服务和平台句柄不进入渲染进程。
 */
export type { NavigationSnapshot, NavigationChange, NavigationProject, NavigationSession } from '../../logic/projects/navigation-contract';

export type { OfficeQueueAction, OfficeQueueSnapshot, OfficeQueueItem } from '../../logic/projects/office-queue-contract';

export type { BusinessSnapshot, BusinessChange, CbimModuleProposal, CompilationResult, CompileDiagnostic, ModuleCheckSpec, ModuleControlMode, ModuleDependency, ModuleKnowledge, ModuleLayerRule, ModuleNode, ModuleRiskLevel, ModuleTreeGraph, StructureProposalSummary } from '../../logic/projects/business-contract';

/** 新桌面菜单只公开显示字段及原生目录选择操作。 */
export { SkillCommands } from '../../logic/projects/agent-configuration';

export type { AgentConfiguration, AgentSettingsTarget } from '../../logic/projects/agent-configuration';

export type { OrganizationNode, OrganizationSnapshot, OrganizationChange, PortableOrganizationNode, PortableOrganizationPackage } from '../../logic/projects/organization-contract';

export type DiscoveryPage = 'engines' | 'connectors' | 'talent' | 'templates';

export interface ProjectItem
{
  id: string;

  name: string;

  path: string
}

export interface DiscoveryResult
{
  source: string;

  items:
  {
    id: string;

    name: string;

    kind: string;

    summary: string
  }[]
}

export interface RuntimeLoad
{
  total: number;

  threshold: number;

  weights:
  {
    agents: number;

    engines: number;

    workspaces: number;

    connectors: number
  }
}

export interface MonitorResult
{
  load: RuntimeLoad;

  tokensPerSecond: number;

  counts:
  {
    offices: number;

    agents: number;

    engines: number;

    workspaces: number;

    connectors: number
  };

  offices:
  {
    id: string;

    workspaceId: string;

    totalTokens: number;

    tokensPerSecond: number
  }[];

  host?:
  {
    pid: number;

    rssBytes: number;

    cpuMicros: number
  };
}

export type DesktopModelAction = 'models.list' | 'models.save' | 'models.select' | 'models.remove' | 'models.testConnection' | 'models.discoverDetails';

export interface OfficeSelection
{
  engine?: string;

  profileId?: string;

  modelId?: string
}

export interface TransferState
{
  identity: string;

  name: string;

  phase: 'queued' | 'downloading' | 'verifying';

  bytes: number;

  total: number;
}

export interface RegistryKey {kind:'engine'|'connector'|'talent'|'business';id:string;version:string}
export interface RegistryPublication extends RegistryKey {metadata?:{name?:string;logo?:string;summary?:string;developer?:string;changes?:string;preview?:string;priceCnyFen?:number}}
export interface RegistryVersion extends RegistryPublication {sha256:string;size:number}

export interface PendingOfficeApproval {
  id: string;
  tool: string;
  root: string;
  scope: string;
  detail: string;
}
export type OfficeApprovalChoice = 'deny' | 'once' | 'always';

export interface DesktopMenu
{
  RegistryList():Promise<RegistryVersion[]>;
  RegistryHistory():Promise<{row:RegistryVersion;removed:boolean}[]>;
  RegistryInventory():Promise<{kind:'engine'|'connector';id:string;installed:{version:string;identity:string}[];candidate?:string}[]>;
  RegistryPublish(key:RegistryPublication):Promise<RegistryVersion|null>;
  RegistryPull(version:RegistryVersion):Promise<string>;
  RegistryImport(version:RegistryVersion, project:string,mode?:'import'|'preview'|'merge',choice?:{instance:string;revision:number;fields:string[]}):Promise<{revision:number;instances:{id:string;name:string;version:string}[];changes:{id:string;label:string;before:string;after:string}[]}>;
  RegistryPlugin(project:string|undefined,version:RegistryVersion,action:'install'|'remove'|'read'):Promise<{installed:boolean;referenced:boolean;candidate:boolean;removed:boolean}>;
  Navigation(change?: import('../../logic/projects/navigation-contract').NavigationChange): Promise<import('../../logic/projects/navigation-contract').NavigationSnapshot>;

  RevealProject(project: string): Promise<void>;

  Organization(project: string, change?: import('../../logic/projects/organization-contract').OrganizationChange): Promise<import('../../logic/projects/organization-contract').OrganizationSnapshot>;

  OrganizationExport(project: string): Promise<import('../../logic/projects/organization-contract').PortableOrganizationPackage>;

  OrganizationImport(project: string, pkg: import('../../logic/projects/organization-contract').PortableOrganizationPackage, replace?: boolean): Promise<import('../../logic/projects/organization-contract').OrganizationSnapshot>;

  BusinessArchitecture(project: string, change?: import('../../logic/projects/business-contract').BusinessChange): Promise<import('../../logic/projects/business-contract').BusinessSnapshot>;

  CbimGraph(project: string): Promise<{ graph: import('../../logic/projects/business-contract').ModuleTreeGraph; hasCbimProject: boolean }>;

  CbimPropose(project: string, proposal: import('../../logic/projects/business-contract').CbimModuleProposal): Promise<{ graph: import('../../logic/projects/business-contract').ModuleTreeGraph; hasCbimProject: boolean }>;

  CbimConfirm(project: string, moduleIds: string[], architectName?: string): Promise<{ graph: import('../../logic/projects/business-contract').ModuleTreeGraph; hasCbimProject: boolean }>;

  CbimReject(project: string, moduleId: string, why: string): Promise<{ graph: import('../../logic/projects/business-contract').ModuleTreeGraph; hasCbimProject: boolean }>;

  CbimCompile(project: string, options?: { changedFiles?: string[]; allowedModules?: string[]; includeSlow?: boolean; gate?: boolean }): Promise<import('../../logic/projects/business-contract').CompilationResult>;

  CbimMigrate(project: string): Promise<{ migrated: string[]; skipped: string[]; graph: import('../../logic/projects/business-contract').ModuleTreeGraph }>;

  OfficeApprovals(project: string, session: string): Promise<PendingOfficeApproval[]>;
  DecideOfficeApproval(project: string, session: string, id: string, choice: OfficeApprovalChoice): Promise<void>;
  OfficeQueue(project: string, session: string, action?: import('../../logic/projects/office-queue-contract').OfficeQueueAction): Promise<import('../../logic/projects/office-queue-contract').OfficeQueueSnapshot>;

  InsertOffice(project: string, session: string, text: string): Promise<{ id: string; status: 'queued' }>;

  AgentMembers(project: string): Promise<{ id: string; name: string; position: string; revision: number; configuration: import('../../logic/projects/agent-configuration').AgentConfiguration }[]>;

  AgentSettings(project: string, target: import('../../logic/projects/agent-configuration').AgentSettingsTarget, save?: { revision: number; configuration: import('../../logic/projects/agent-configuration').AgentConfiguration }): Promise<{ revision: number; configuration: import('../../logic/projects/agent-configuration').AgentConfiguration }>;

  AgentConnectors(): Promise<{ id: string; name: string; available: boolean; logo?: string }[]>;

  EngineCatalog(): Promise<{ id: string; label: string; logo: string; businessTypes: readonly string[]; supportedApis: readonly string[] }[]>;

  Engines(action: 'list' | 'check' | 'install' | 'configure', target?: { kind: string; revision: number; identity: string } | { kind: string; revision: number; action: 'enable' | 'disable' | 'remove' }): Promise<import('./desktop-engines').EnginePackageSettings>;

  Model<K extends DesktopModelAction>(action: K, ...args: K extends 'models.list' ? [] : [import('./desktop-models').ModelActionInput<K>]): Promise<import('./desktop-models').ModelActionResults[K]>;

  ReadOfficeTurn(project: string, session: string, file: string): Promise<OfficeMessage[]>;

  Transfers(): Promise<TransferState[]>;

  WatchTransfers(listener: () => void): () => void;

  CancelTransfer(identity: string): Promise<void>;

  Connector(id: string, install: boolean,digest:string): Promise<{ installed: boolean; identity: string }>;

  Update(action: 'status' | 'check' | 'download' | 'install'): Promise<{ phase: string; progress?: number; error?: string; version?: string }>;

  OpenOffice(project: string, action: 'latest' | 'create' | 'select', session?: string): Promise<OfficeConversation>;

  WatchOffice(listener: (event: OfficeProgress) => void): () => void;

  StopOffice(project: string, session: string): Promise<void>;

  SendOffice(project: string, session: string, text: string, permission: 'read' | 'ask' | 'execute', selection: Required<OfficeSelection>): Promise<OfficeMessage[]>;

  OpenMonitor(): Promise<void>;

  Projects(): Promise<ProjectItem[]>;

  PickProject(): Promise<{ attempt: string; name: string } | null>;

  AddProject(attempt: string): Promise<ProjectItem>;

  ProjectDisplayed(attempt: string, at: number): Promise<void>;


  Monitor(): Promise<MonitorResult>;
}

/** 业务树只读快照，不包含运行时或文件访问能力。 */
export interface BusinessArchitecture
{
  roots: string[];

  nodes:
  {
    id: string;

    name: string;

    summary: string;

    children: string[];

    sources:
    {
      location: string;

      scope: string
    }[];

    virtual: boolean
  }[];
}

export interface OfficeActivity
{
  /** 本次沟通的另一方和业务工作区，随历史消息保存。 */
  recipient?: string;

  /** 成员交接时单列的过程问题。 */
  issues?: string[];

  workspace?: string;

  /** 仅对已中止的工具记录触发来源。 */
  cancelSource?: string;

  toolState?: 'running' | 'returned' | 'stopped';

  actor?: string;

  summary?: string;

  id: string;

  label: string;

  input?: string;

  result?: string;

  alert?: string;
}

export interface OfficeProgress
{
  runningAction?: { actor: string; action: string; since: number };
  workLog?: OfficeActivity[];

  text?: string;

  project: string;

  session: string;

  phase: 'thinking' | 'connecting' | 'writing';

  model: string;

  rate?: number;

  estimated?: boolean
}

export interface OfficeMessage
{
  workLog?: OfficeActivity[];

  metrics?:
  {
    elapsed: number;

    model: string;

    capacity: number;

    used?: number;

    cost?: number;

    output?: number
  };

  role: 'user' | 'assistant';

  id: string;

  created: number;

  text: string
}

export interface OfficeConversation
{
  earlier?: string[];

  earlierUsage?:
  {
    elapsed: number;

    cost: number;

    complete: boolean
  };

  id: string;

  officeId: string;

  sessions:
  {
    id: string;

    title: string
  }[];

  messages: OfficeMessage[]
}

export interface ProcessRow
{
  logo?: string;

  id: string;

  name: string;

  detail?: string;

  pid?: number;

  cpu?: number;

  memoryKiB?: number;
}

export type ProcessGroup =
  {
    group: 'app';

    rows: ProcessRow[]
  } |
  {
    group: 'runtime';

    agents: ProcessRow[];

    engines: ProcessRow[];

    disks: ProcessRow[];

    peripherals: ProcessRow[];

    load: RuntimeLoad;

    traffic: number;
  };

declare global
{
  interface Window
  {
    WatchProcesses(listener: (group: ProcessGroup) => void): () => void
  }
}

declare global
{
  interface Window
  {
    desktopMenu: DesktopMenu
  }
}

export { failureText, failureSummary, isAbortedReceipt } from '../../core/utility';
