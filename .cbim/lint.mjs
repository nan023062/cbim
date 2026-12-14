#!/usr/bin/env node
/** 作用定位：CBIM 各模块共用的 lint 入口，由模块声明里的 checks 在模块目录中调用。
 * 设计意图：复用工程已有检查器（scripts/），只报告落在当前模块目录里的问题；不另立规则。
 * 旧问题：.cbim/lint-baseline.json 登记接入时已有的问题，照常列出但不判失败，新出现的问题才失败。
 * 用法：node <相对路径>/.cbim/lint.mjs <检查名>...；当前目录即被检查的模块。
 * 检查名：types format methods deps arch test-registry brand links workflows syntax packaging-refs */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** 工程根：本脚本位于 <根>/.cbim/。 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 统一成正斜杠的相对路径。 */
const slash = value => value.replaceAll('\\', '/');

/** 被检查的模块目录，相对工程根；可用 CBIM_MODULE 覆盖。 */
const moduleDir = slash(process.env.CBIM_MODULE || path.relative(root, process.cwd()));

/** 模块目录前缀，用于判断问题是否属于本模块。 */
const prefix = moduleDir ? moduleDir + '/' : '';

/** 判断工程相对路径是否落在本模块里。 */
const inModule = file => !!file && slash(file).startsWith(prefix);

/** 动态导入工程脚本。 */
const load = file => import(pathToFileURL(path.join(root, file)).href);

/** 在工程根运行命令，返回退出码与合并输出。 */
function Run(command, args)
{
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

  return { code: result.status ?? 1, output: `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? String(result.error) : ''}` };
}

/** 列出模块目录下符合扩展名的文件（工程相对路径），跳过依赖、产物和 .cbim。 */
function ListFiles(pattern)
{
  const skip = new Set(['node_modules', '.git', '.cbim', 'build', 'dist', '.vite', 'test-results', 'out']);

  const files = [];

  const visit = directory =>
  {
    for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true }))
    {
      const relative = directory ? `${directory}/${entry.name}` : entry.name;

      if (entry.isDirectory())
      {
        if (!skip.has(entry.name))
          visit(relative);
      }
      else if (pattern.test(entry.name))
        files.push(relative);
    }
  };

  visit(moduleDir);

  return files.sort();
}

/** 类型检查：整工程 tsc 一次，按文件修改时间缓存到 .cbim/local/，只报告本模块文件里的错误。 */
function CheckTypes()
{
  const inputs = ['src', 'tests'].flatMap(directory => fs.existsSync(path.join(root, directory)) ? fs.readdirSync(path.join(root, directory), { recursive: true }).map(file => `${directory}/${slash(String(file))}`) : []).filter(file => /\.tsx?$/.test(file) && !file.includes('node_modules/'));

  const stamp = [...inputs, 'tsconfig.json'].map(file => { try { return `${file}@${fs.statSync(path.join(root, file)).mtimeMs}`; } catch { return file; } }).join('|');

  const cacheFile = path.join(root, '.cbim/local/tsc-cache.json');

  let cached;

  try
  {
    cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  }
  catch
  {
    cached = undefined;
  }

  if (!cached || cached.stamp !== stamp)
  {
    const result = Run(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--pretty', 'false', '-p', 'tsconfig.json']);

    cached = { stamp, code: result.code, output: result.output };

    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });

    fs.writeFileSync(cacheFile, JSON.stringify(cached));
  }

  const lines = cached.output.split(/\r?\n/).filter(line => /^[^\s(]+\(\d+,\d+\): error /.test(line));

  if (cached.code !== 0 && !lines.length)
    return [{ key: 'tsc 未正常完成', text: cached.output.trim().slice(0, 2000) }];

  return lines.filter(line => inModule(line.slice(0, line.indexOf('(')))).map(line => ({ key: line.replace(/\(\d+,\d+\)/, ''), text: line }));
}

/** 源码格式：逐个文件调用 scripts/source-format.mjs 的 formatSource，检查排版和幂等。 */
async function CheckFormat()
{
  const { formatSource } = await load('scripts/source-format.mjs');

  const issues = [];

  for (const file of ListFiles(/\.[cm]?[jt]sx?$/))
  {
    try
    {
      // 换行符由 Git 统一（Windows 检出可能是 CRLF，格式化器也可能输出 CRLF），归一后只比较排版。
      const lf = text => text.replace(/\r\n/g, '\n');

      const original = lf(fs.readFileSync(path.join(root, file), 'utf8'));

      const first = lf(formatSource(file, original).text);

      const second = lf(formatSource(file, first).text);

      if (second !== first)
        issues.push({ key: `${file}: 格式化结果不幂等`, text: `${file}: 格式化结果不幂等` });
      else if (first !== original)
        issues.push({ key: `${file}: 格式不符`, text: `${file}: 格式不符，运行 pnpm format:source` });
    }
    catch (error)
    {
      const message = String(error?.message ?? error);

      issues.push({ key: message, text: message });
    }
  }

  return issues;
}

/** 方法命名：调用 scripts/check-method-names.mjs，只报告本模块文件里的违规与失效例外。 */
async function CheckMethods()
{
  const { checkMethodNames } = await load('scripts/check-method-names.mjs');

  const result = checkMethodNames(root);

  const items = [...result.violations, ...result.staleExceptions, ...result.duplicateExceptions];

  return items.filter(item => inModule(item.file)).map(item => {
    const text = `${item.file}${item.line ? ':' + item.line : ''} ${item.kind ?? ''}:${item.owner ? item.owner + '.' : ''}${item.name ?? ''} ${item.reason ?? item.message ?? '方法命名不符'}`.replace(/\s+/g, ' ');

    return { key: `${item.file} ${item.kind ?? ''}:${item.owner ?? ''}.${item.name ?? ''}`, text };
  });
}

/** 依赖：调用 scripts/check-dependencies.mjs，报告起点在本模块的循环、未解析、动态加载和越界依赖。 */
async function CheckDeps()
{
  const { auditDependencies } = await load('scripts/check-dependencies.mjs');

  const report = auditDependencies(root);

  const issues = [];

  for (const cycle of report.cycles)
    for (const edge of cycle.edges)
      if (inModule(edge.from))
        issues.push({ key: `循环 ${edge.from} -> ${edge.to}`, text: `循环依赖 ${edge.from}:${edge.line} -> ${edge.to}` });

  for (const field of ['unresolved', 'dynamic', 'violations', 'logicalViolations'])
    for (const item of report[field])
    {
      const from = item.from ?? item.file ?? item.source;

      if (inModule(from))
        issues.push({ key: `${field} ${from} -> ${item.to ?? item.spec ?? ''}`, text: `${field}: ${JSON.stringify(item)}` });
    }

  return issues;
}

/** 架构文档：运行 scripts/source-architecture.mjs --check，src 下 ARCHITECTURE.md 的生成区必须与源码一致。 */
function CheckArch()
{
  const result = Run(process.execPath, ['scripts/source-architecture.mjs', '--check']);

  return result.code === 0 ? [] : [{ key: 'source-architecture', text: result.output.trim().slice(0, 4000) }];
}

/** 运行一个工程命令，失败即报告。 */
function CheckCommand(name, args)
{
  const result = Run(process.execPath, args);

  return result.code === 0 ? [] : [{ key: name, text: result.output.trim().slice(0, 4000) }];
}

/** 本地链接：模块内 Markdown 与 HTML 的相对链接、图片和脚本引用必须指向存在的文件。 */
function CheckLinks()
{
  const issues = [];

  for (const file of ListFiles(/\.(md|html?)$/i))
  {
    const text = fs.readFileSync(path.join(root, file), 'utf8').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');

    const targets = [...text.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g), ...text.matchAll(/\b(?:href|src)\s*=\s*["']([^"']+)["']/gi)].map(match => match[1]);

    for (const raw of targets)
    {
      if (/^([a-z][a-z0-9+.-]*:|#|\/\/|\{|\$)/i.test(raw) || raw.startsWith('/'))
        continue;

      let target = raw.split('#')[0].split('?')[0];

      try
      {
        target = decodeURIComponent(target);
      }
      catch
      {
      }

      if (!target)
        continue;

      const resolved = path.resolve(path.dirname(path.join(root, file)), target);

      if (!fs.existsSync(resolved))
        issues.push({ key: `${file} -> ${raw}`, text: `${file}: 链接目标不存在 ${raw}` });
    }
  }

  return issues;
}

/** CI 工作流：YAML 能解析，run 里调用的 pnpm 命令在 package.json 中存在，node 调用的脚本文件存在。 */
async function CheckWorkflows()
{
  const { parse } = await import(pathToFileURL(path.join(root, 'node_modules/yaml/dist/index.js')).href);

  const scripts = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts ?? {};

  const builtin = new Set(['install', 'exec', 'run', 'add', 'dlx', 'i', 'store', 'config', 'list', 'why']);

  const issues = [];

  for (const file of ListFiles(/\.ya?ml$/))
  {
    const text = fs.readFileSync(path.join(root, file), 'utf8');

    try
    {
      parse(text);
    }
    catch (error)
    {
      issues.push({ key: `${file}: YAML`, text: `${file}: YAML 解析失败 ${error.message}` });

      continue;
    }

    // 只看命令位置的 pnpm：行首、run: 之后或 && / ; 之后，避免把说明文字当命令。
    for (const match of text.matchAll(/(?:^[ \t]*(?:-[ \t]*)?(?:run:[ \t]*)?|&&[ \t]*|;[ \t]*)pnpm[ \t]+(?:run[ \t]+)?([a-z][\w:.-]*)/gm))
      if (!builtin.has(match[1]) && !(match[1] in scripts))
        issues.push({ key: `${file}: pnpm ${match[1]}`, text: `${file}: package.json 中没有命令 pnpm ${match[1]}` });

    for (const match of text.matchAll(/\bnode\s+((?:scripts|services)\/[\w./-]+\.[cm]?[jt]s)\b/g))
      if (!fs.existsSync(path.join(root, match[1])))
        issues.push({ key: `${file}: node ${match[1]}`, text: `${file}: 脚本不存在 ${match[1]}` });
  }

  return issues;
}

/** 语法：模块内每个 .js/.mjs/.cjs 文件通过 node --check。 */
function CheckSyntax()
{
  const issues = [];

  for (const file of ListFiles(/\.[cm]?js$/))
  {
    const result = spawnSync(process.execPath, ['--check', path.join(root, file)], { encoding: 'utf8' });

    if (result.status !== 0)
      issues.push({ key: `${file}: 语法`, text: `${file}: ${(result.stderr || '').trim().split(/\r?\n/).slice(0, 6).join(' | ')}` });
  }

  return issues;
}

/** 安装包引用：根目录打包配置和 scripts 中引用的 packaging/ 文件都必须存在。 */
function CheckPackagingRefs()
{
  const sources = fs.readdirSync(root).filter(file => /\.(c?js|m?ts|cjs|json)$/.test(file)).concat(fs.readdirSync(path.join(root, 'scripts'), { recursive: true }).map(file => `scripts/${slash(String(file))}`).filter(file => /\.(c?js|mjs|m?ts|cts|ps1)$/.test(file)));

  const issues = [];

  for (const file of sources)
    for (const match of fs.readFileSync(path.join(root, file), 'utf8').matchAll(/packaging\/[\w./-]+\.\w+/g))
      if (!fs.existsSync(path.join(root, match[0])))
        issues.push({ key: `${file} -> ${match[0]}`, text: `${file}: 引用的 ${match[0]} 不存在` });

  return issues;
}

/** 检查名到实现的登记。 */
const checks = {
  'types': CheckTypes,
  'format': CheckFormat,
  'methods': CheckMethods,
  'deps': CheckDeps,
  'arch': CheckArch,
  'test-registry': () => CheckCommand('test-registry', ['scripts/test-modules.mjs', '--check']),
  'brand': () => CheckCommand('brand', ['scripts/build-brand-assets.mjs', '--check']),
  'links': CheckLinks,
  'workflows': CheckWorkflows,
  'syntax': CheckSyntax,
  'packaging-refs': CheckPackagingRefs,
};

/** 读取旧问题登记：{ "<模块>": { "<检查名>": ["<问题 key>"] } }。 */
function ReadBaseline()
{
  try
  {
    return JSON.parse(fs.readFileSync(path.join(root, '.cbim/lint-baseline.json'), 'utf8'));
  }
  catch
  {
    return {};
  }
}

const names = process.argv.slice(2).filter(arg => !arg.startsWith('--'));

const printKeys = process.argv.includes('--keys');

if (!names.length || names.some(name => !checks[name]))
{
  console.error(`用法：node .cbim/lint.mjs <检查名>...；可用：${Object.keys(checks).join(' ')}`);

  process.exit(2);
}

if (!fs.existsSync(path.join(root, moduleDir || '.')))
{
  console.error(`模块目录不存在：${moduleDir}`);

  process.exit(2);
}

const baseline = ReadBaseline()[moduleDir || '.'] ?? {};

let failed = 0;

for (const name of names)
{
  const issues = await checks[name]();

  const known = new Set(baseline[name] ?? []);

  const fresh = issues.filter(issue => !known.has(issue.key));

  const old = issues.filter(issue => known.has(issue.key));

  failed += fresh.length;

  console.log(`[${name}] ${moduleDir || '.'}：${fresh.length ? `${fresh.length} 个新问题` : '通过'}${old.length ? `，${old.length} 个旧问题（已登记，不拦）` : ''}`);

  for (const issue of fresh)
    console.log(`  ✗ ${issue.text}`);

  for (const issue of old)
    console.log(`  · 旧问题：${issue.text}`);

  if (printKeys)
    console.log(JSON.stringify({ module: moduleDir || '.', check: name, keys: issues.map(issue => issue.key) }));
}

process.exit(failed ? 1 : 0);
