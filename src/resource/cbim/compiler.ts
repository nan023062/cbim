/**
 * 作用定位：CBIM 业务模块树的增量编译器，执行静态跨模块依赖检查与模块/祖先自动 Lint 门禁。
 * 设计原因：把“依赖关系 + 模块 Lint”落成宿主可控的增量编译闭环，支持基线放行、内容哈希缓存与结构化返修诊断。
 */
import crypto from 'node:crypto';

import fs from 'node:fs/promises';

import { createReadStream } from 'node:fs';

import path from 'node:path';

import { spawn, execFile } from 'node:child_process';

import { atomic } from '../../core/io/text-files';

import { SerialQueue } from '../../core/utility';

import { ModuleGraphPlanner, type CompilationResult, type CompileDiagnostic, type ModuleCheckSpec, type ModuleCompilerPort, type ModuleTreeGraph, type ObservedModuleDependency } from '../../framework/business';

import { CbimProjectStore } from './store';

interface CheckCacheEntry
{
  hash: string;

  ok: boolean;

  output: string;
}

/** 只在写缓存时持有工程队列，最后一个写入者退出后释放工程引用。 */
const cacheQueues = new Map<string,
  {
    queue: SerialQueue;

    writers: number
  }>();

async function readCache(file: string): Promise<Record<string, CheckCacheEntry>>
{
  try
  {
    const data = JSON.parse(await fs.readFile(file, 'utf8'));

    if (data && typeof data === 'object' && !Array.isArray(data))
      return data;
  }
  catch (error)
  {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw error;
  }

  return {};
}

async function mergeCache(file: string, entries: Map<string, CheckCacheEntry>, signal: AbortSignal)
{
  const key = path.resolve(file);

  const current = cacheQueues.get(key) ?? { queue: new SerialQueue(), writers: 0 };

  current.writers++;

  cacheQueues.set(key, current);

  async function write()
  {
    const latest = await readCache(file);

    for (const [id, entry] of entries)
      latest[id] = entry;

    await fs.mkdir(path.dirname(file), { recursive: true });

    signal.throwIfAborted();

    await atomic(file, JSON.stringify(latest, null, 2));
  }

  try
  {
    await current.queue.Run(write);
  }
  finally
  {
    if (!--current.writers)
      cacheQueues.delete(key);
  }
}

const skippedDirs = new Set(['.git', '.cbim', 'node_modules', 'dist', 'build', 'out', '.vite', 'test-results', '.worktrees', '.cindy-worktrees', '__pycache__']);

const scannableCode = /\.(?:[cm]?[jt]sx?|html|css|scss)$/i;

const resolveExtensions = ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.json', '/index.ts', '/index.tsx', '/index.js', '/index.mjs', '/index.cjs'];

const structuralKinds = new Set(['layer', 'cycle', 'undeclared', 'private_access', 'unexported_child', 'parent_dep_limit', 'unconfirmed_structure', 'out_of_scope_write']);

function slash(value: string): string
{
  return value.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

async function fileExists(file: string): Promise<boolean>
{
  try
  {
    const stat = await fs.stat(file);

    return stat.isFile();
  }
  catch
  {
    return false;
  }
}

async function resolveRelativeImport(root: string, fromFile: string, specifier: string): Promise<string | undefined>
{
  if (!specifier.startsWith('.'))
    return undefined;

  const clean = specifier.split(/[?#]/)[0];

  const base = path.resolve(path.dirname(path.join(root, fromFile)), clean);

  for (const suffix of resolveExtensions)
  {
    const candidate = base + suffix;

    if (await fileExists(candidate))
    {
      const relative = slash(path.relative(root, candidate));

      if (!relative.startsWith('..'))
        return relative;
    }
  }

  return undefined;
}

function extractRelativeSpecifiers(file: string, content: string): { specifier: string; line: number }[]
{
  const found:
    {
      specifier: string;

      line: number
    }[] = [];

  const isHtml = /\.html?$/i.test(file);

  const lines = content.replace(/\r\n/g, '\n').split('\n');

  const codePattern = /(?:import\s+(?:type\s+)?(?:[^'"`]+?\s+from\s+)?|export\s+(?:type\s+)?(?:[^'"`]+?\s+from\s+)|require\s*\(\s*|import\s*\(\s*)['"]([^'"]+)['"]/g;

  const htmlPattern = /\b(?:src|href)\s*=\s*['"]([^'"]+)['"]/gi;

  for (let index = 0; index < lines.length; index++)
  {
    const line = lines[index];

    if (line.trim().startsWith('//') || line.trim().startsWith('*'))
      continue;

    const pattern = isHtml ? htmlPattern : codePattern;

    pattern.lastIndex = 0;

    for (const match of line.matchAll(pattern))
    {
      const specifier = match[1];

      if (specifier.startsWith('.'))
        found.push({ specifier, line: index + 1 });
    }
  }

  return found;
}

/** 中止 shell 及其检查进程，等到管道关闭再交还工位。 */
async function runShellCommand(command: string, cwd: string, timeoutMs: number, signal: AbortSignal)
{
  signal.throwIfAborted();

  const windows = process.platform === 'win32';

  const child = spawn(command, { cwd, shell: true, windowsHide: true, detached: !windows });

  const chunks: Buffer[] = [];

  let bytes = 0;

  let timedOut = false;

  let stopping = false;

  let spawnError = false;

  function stop()
  {
    if (stopping || !child.pid)
      return;

    stopping = true;

    if (windows)
      execFile(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, timeout: 5000 }, error => { if (error && child.exitCode === null) child.kill(); });
    else
    {
      try
      {
        process.kill(-child.pid, 'SIGKILL');
      }
      catch
      {
        child.kill('SIGKILL');
      }
    }
  }

  function collect(chunk: Buffer)
  {
    const room = 256 * 1024 - bytes;

    if (room > 0)
    {
      chunks.push(chunk.subarray(0, room));

      bytes += chunks[chunks.length - 1].length;
    }
  }

  child.stdout.on('data', collect);

  child.stderr.on('data', collect);

  child.on('error', error => { spawnError = true; collect(Buffer.from('\n' + String(error))); });

  const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);

  signal.addEventListener('abort', stop, { once: true });

  try
  {
    const code = await new Promise<number | null>(resolve => child.once('close', resolve));

    signal.throwIfAborted();

    const data = Buffer.concat(chunks);

    const utf8 = data.toString('utf8');

    // 中文 cmd.exe 默认用系统代码页报告命令缺失，退出码与普通 Lint 错误一样都是 1。
    const output = windows && utf8.includes('\uFFFD') ? new TextDecoder('gbk').decode(data) : utf8;

    const missingCommand = windows && code === 1 && /^'[^'\r\n]+'\s+(?:不是内部或外部命令|is not recognized as an internal or external command)/im.test(output);

    return { code: code ?? 1, output: output.trim(), timedOut, spawnError: spawnError || missingCommand || code === null || code === 126 || code === 127 || code === 9009 };
  }
  finally
  {
    clearTimeout(timer);

    signal.removeEventListener('abort', stop);
  }
}

/** CBIM 增量编译器实现：执行依赖扫描、静态结构校验与模块级自动 Lint。 */
export class CbimModuleCompiler implements ModuleCompilerPort
{
  /** 对指定变更文件集合执行增量编译，返回结构化诊断与停机门禁判定。 */
  public async CompileChanges(request: { root: string; allowedModules?: readonly string[]; changedFiles: readonly string[]; includeSlow?: boolean; gate?: boolean }, signal: AbortSignal): Promise<CompilationResult>
  {
    signal.throwIfAborted();

    const started = performance.now();

    const loaded = await CbimProjectStore.Load(request.root);

    const scope = ModuleGraphPlanner.PlanIncrementalScope(loaded.graph, request.changedFiles, request.allowedModules);

    const diagnostics: CompileDiagnostic[] = [];

    signal.throwIfAborted();

    for (const id of request.allowedModules ?? [])
      if (!Object.hasOwn(loaded.graph.modules, id))
        diagnostics.push({ kind: 'unconfirmed_structure', severity: 'error', moduleId: id, ruleId: 'cbim/missing-module', message: '工作树缺少授权模块声明：' + id });

    for (const file of scope.outOfScopeFiles)
      diagnostics.push({ kind: 'out_of_scope_write', severity: 'error', moduleId: ModuleGraphPlanner.OwnerModule(loaded.graph, file) ?? '.', ruleId: 'cbim/task-write-boundary', file, message: `任务修改了授权模块范围之外的文件：${file}`, actual: file, expected: `仅修改授权模块：${(request.allowedModules ?? []).join(', ')}`, suggestion: '撤销越界修改或向主助理申请扩大任务授权模块列表' });

    if (loaded.hasCbimProject)
    {
      const observed = await this.ScanObservedDependencies(request.root, loaded.graph, signal);

      const relevant = scope.orderedTargets.length > 0 ? new Set(scope.orderedTargets) : undefined;

      const staticDiagnostics = ModuleGraphPlanner.ValidateStaticRules(loaded.graph, observed, loaded.confirmedKnown);

      for (const item of staticDiagnostics)
      {
        if (!relevant || relevant.has(item.moduleId) || item.kind === 'cycle')
          diagnostics.push(item);
      }

      if (request.gate && loaded.graph.pendingProposals.length > 0)
      {
        for (const proposal of loaded.graph.pendingProposals)
          diagnostics.push({ kind: 'unconfirmed_structure', severity: 'error', moduleId: proposal.moduleId, ruleId: 'cbim/architect-confirm-gate', message: `模块 ${proposal.moduleId} 存在待架构师确认的结构改动：${proposal.summary}`, actual: proposal.why, expected: '架构师确认或驳回该结构提议', suggestion: '提交架构师在桌面工作台或 CLI 中确认后再合入' });
      }

      const targetsToLint = scope.orderedTargets.length > 0 ? scope.orderedTargets : Object.keys(loaded.graph.modules).sort();

      if (!diagnostics.some(item => item.kind === 'unconfirmed_structure' || item.kind === 'out_of_scope_write'))
        diagnostics.push(...await this.RunModuleChecks(request.root, loaded.graph, targetsToLint, loaded.lintBaseline, !!request.includeSlow || !!request.gate, signal));
    }

    signal.throwIfAborted();

    const errors = diagnostics.filter(item => item.severity === 'error');

    const baselineCount = diagnostics.filter(item => item.severity === 'baseline').length;

    const blockedByStructure = errors.some(item => structuralKinds.has(item.kind));

    return { ok: errors.length === 0, blockedByStructure, scope, diagnostics, baselineCount, durationMs: Math.round(performance.now() - started), checkedAt: new Date().toISOString() };
  }

  private async ScanObservedDependencies(root: string, graph: ModuleTreeGraph, signal: AbortSignal): Promise<ObservedModuleDependency[]>
  {
    const observed: ObservedModuleDependency[] = [];

    async function visit(relativeDir: string): Promise<void>
    {
      signal.throwIfAborted();

      const entries = await fs.readdir(path.join(root, relativeDir), { withFileTypes: true });

      for (const entry of entries)
      {
        if (skippedDirs.has(entry.name))
          continue;

        const child = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;

        if (entry.isDirectory())
          await visit(child);
        else if (entry.isFile() && scannableCode.test(entry.name))
        {
          const fromModule = ModuleGraphPlanner.OwnerModule(graph, child);

          if (!fromModule)
            continue;

          const text = await fs.readFile(path.join(root, child), { encoding: 'utf8', signal });

          for (const ref of extractRelativeSpecifiers(child, text))
          {
            const target = await resolveRelativeImport(root, child, ref.specifier);

            if (!target)
              continue;

            const toModule = ModuleGraphPlanner.OwnerModule(graph, target);

            if (toModule && toModule !== fromModule)
              observed.push({ fromModule, toModule, file: child, target, line: ref.line });
          }
        }
      }
    }

    await visit('');

    return observed;
  }

  private async RunModuleChecks(root: string, graph: ModuleTreeGraph, moduleIds: readonly string[], lintBaseline: Record<string, Record<string, string[]>>, includeSlow: boolean, signal: AbortSignal): Promise<CompileDiagnostic[]>
  {
    const diagnostics: CompileDiagnostic[] = [];

    const cacheFile = path.join(root, '.cbim', 'local', 'compile-cache.json');

    const cache = await readCache(cacheFile);

    const passedUpdates = new Map<string, CheckCacheEntry>();

    const moduleHashCache = new Map<string, string>();

    const getDirectoryHash = async (id: string): Promise<string> => { const hit = moduleHashCache.get(id); if (hit) return hit; const computed = await this.HashModuleDirectory(root, id, signal); moduleHashCache.set(id, computed); return computed; };

    const hashDirectory = this.HashModuleDirectory.bind(this);

    async function inputsChanged(ids: Iterable<string>): Promise<boolean>
    {
      for (const id of ids)
      {
        if (moduleHashCache.get(id) === await hashDirectory(root, id, signal))
          continue;

        diagnostics.push({ kind: 'execution_error', severity: 'error', moduleId: id, ruleId: 'cbim/unstable-input', message: '编译期间输入发生变化，需重新检查：' + id });

        return true;
      }

      return false;
    }

    for (const moduleId of moduleIds)
    {
      if (signal.aborted)
        break;

      const node = graph.modules[moduleId];

      if (!node || !node.checks.length)
        continue;

      const dependencies = node.dependsOn.map(dep => dep.on).filter(id => Object.hasOwn(graph.modules, id)).sort();

      const inputs = new Set([moduleId, ...dependencies]);

      const parts: string[] = [];

      for (const id of inputs)
        parts.push(id + '=' + await getDirectoryHash(id));

      const preHash = crypto.createHash('sha1').update(parts.join('\n')).digest('hex');

      const mode = ModuleGraphPlanner.EffectiveMode(graph, moduleId);

      for (const check of node.checks)
      {
        if (signal.aborted)
          break;

        if (check.slow && !includeSlow)
          continue;

        const cacheKey = `${moduleId}::${check.id}::${check.run}`;

        const cached = cache[cacheKey];

        let ok: boolean;

        let output: string;

        let executionError = false;

        if (cached?.ok === true && cached.hash === preHash && typeof cached.output === 'string')
        {
          ok = true;

          output = cached.output;
        }
        else
        {
          const result = await runShellCommand(check.run, path.join(root, moduleId), check.timeout ?? 60_000, signal);

          // 后续命令可能恢复原文件，单靠整批结束时的哈希无法发现中间版本。
          if (await inputsChanged(inputs))
            return diagnostics;

          executionError = result.timedOut || result.spawnError;

          ok = result.code === 0 && !executionError;

          output = result.timedOut ? `检查超时（>${check.timeout ?? 60_000}ms）：${check.id}` : result.output;

          if (ok)
            passedUpdates.set(cacheKey, { hash: preHash, ok: true, output });
        }

        if (!ok)
        {
          if (executionError)
          {
            diagnostics.push({ kind: 'execution_error', severity: 'error', moduleId, ruleId: `lint/${check.id}`, message: `模块 ${moduleId} 检查 ${check.id} 执行异常：${output.slice(0, 400) || '命令无法完成'}`, actual: output.slice(0, 1200) || '超时或无法启动', expected: `命令 \`${check.run}\` 在超时上限内正常完成`, suggestion: '核查本地环境、工具依赖或检查超时配置后重试' });

            continue;
          }

          const baselineItems = new Set(lintBaseline[moduleId]?.[check.id] ?? []);

          const issueLines = output.split(/\r?\n/).map(line => line.trim()).filter(Boolean);

          const hasOnlyBaseline = mode === 'improve' && baselineItems.size > 0 && issueLines.length > 0 && issueLines.every(line => baselineItems.has(line));

          const severity: CompileDiagnostic['severity'] = mode === 'observe' ? 'warning' : hasOnlyBaseline ? 'baseline' : 'error';

          diagnostics.push({ kind: 'lint_failed', severity, moduleId, ruleId: `lint/${check.id}`, message: `模块 ${moduleId} 检查 ${check.id}（${check.what}）未通过`, actual: output.slice(0, 1200) || '退出码非 0', expected: `命令 \`${check.run}\` 返回退出码 0`, suggestion: '按上述诊断修复模块内产物后重新编译' });
        }
      }
    }

    signal.throwIfAborted();

    // 最后一条命令也可能改动之前已检查过的模块及其直接上游，不能复用预检哈希。
    if (await inputsChanged(moduleHashCache.keys()))
      return diagnostics;

    if (passedUpdates.size && !diagnostics.some(item => item.severity === 'error'))
      await mergeCache(cacheFile, passedUpdates, signal);

    return diagnostics;
  }

  /** 流式读取大文件，按真实内容校验本模块、子目录与契约，排除工作缓存。 */
  private async HashModuleDirectory(root: string, moduleId: string, signal: AbortSignal): Promise<string>
  {
    const hasher = crypto.createHash('sha256');

    async function visit(relativeDir: string): Promise<void>
    {
      signal.throwIfAborted();

      const entries = await fs.readdir(path.join(root, relativeDir), { withFileTypes: true });

      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name)))
      {
        if (entry.name !== '.cbim' && skippedDirs.has(entry.name))
          continue;

        if (path.basename(relativeDir) === '.cbim' && entry.name === 'local')
          continue;

        const child = relativeDir + '/' + entry.name;

        if (entry.isDirectory())
          await visit(child);
        else if (entry.isFile())
        {
          const fileHash = crypto.createHash('sha256');

          for await (const chunk of createReadStream(path.join(root, child), { signal }))
            fileHash.update(chunk);

          hasher.update(JSON.stringify([child, fileHash.digest('hex')]));
        }
      }
    }

    await visit(moduleId);

    return hasher.digest('hex');
  }
}

export type { ModuleCheckSpec };
