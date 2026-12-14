// 由 CBIM 生成，不要手改。用法：node .cbim/cbim.cjs map [模块|目录|层|分组] | survey [目录] | read <模块> [--only 小节] [--spec] | check [模块] [--own] [--slow] [--all] [--gate] | pending [模块] [--today] [--titles] | change <请求.json>
const native = require, held = {}, parts = {
"files/unity.cjs": (module, exports, require) => {
// Unity 工程里的引用：asmdef、资源 GUID、C# 类型。只看传进来的文本，不碰磁盘。
const path = require('node:path');

const ASSETS = ['prefab', 'unity', 'asset', 'mat', 'controller', 'overrideController', 'anim', 'playable', 'spriteatlas', 'spriteatlasv2',
  'shadergraph', 'shadersubgraph', 'lighting', 'physicMaterial', 'physicsMaterial2D', 'mask', 'guiskin', 'fontsettings', 'mixer',
  'renderTexture', 'flare', 'cubemap', 'terrainlayer', 'brush', 'preset', 'signal', 'timeline', 'vfx', 'inputactions',
  'scenetemplate', 'uxml', 'uss', 'tss'];
/** facts 想看的文件。其余文件不用读给它。 */
const WANTED = new RegExp(`\\.(?:cs|asmdef|asmref|meta|${ASSETS.join('|')})$`, 'i');
// 引擎自带资源的 GUID 在工程里找不到主人。
const BUILTIN = new Set(['0000000000000000e000000000000000', '0000000000000000f000000000000000', '0'.repeat(32)]);
// YAML 写 guid: x，图和界面文件写 "guid": "x"、\"guid\":\"x\" 或 guid=x。
const GUID = /guid\\?"?\s*[:=]\s*\\?"?([0-9a-fA-F]{32})(?![0-9a-fA-F])/g;
const MAX = 4000;

// 位置只会往后走，行号跟着数，不必每次从头切。
function counter(text) {
  let line = 1, next = text.indexOf('\n');
  return index => {
    while (next >= 0 && next < index) { line++; next = text.indexOf('\n', next + 1); }
    return line;
  };
}

function assembly(kind, text) {
  let data;
  try { data = JSON.parse(text.replace(/^﻿/, '')); } catch { return null; }
  if (!data || typeof data !== 'object') return null;
  const lineOf = name => text.slice(0, Math.max(text.indexOf(JSON.stringify(name)), 0)).split('\n').length;
  if (kind === '.asmref') return typeof data.reference === 'string' && data.reference ? {asmref: data.reference, line: lineOf(data.reference)} : null;
  if (typeof data.name !== 'string' || !data.name) return null;
  const names = (Array.isArray(data.references) ? data.references : []).filter(name => typeof name === 'string' && name);
  return {asmdef: data.name, refs: Object.fromEntries(names.map(name => [name, lineOf(name)]))};
}

// 场景可以有几十兆，所以只扫一遍，每个 GUID 只记第一次出现的行。
function asset(text) {
  const guids = {}, lineAt = counter(text);
  let any = false;
  GUID.lastIndex = 0;
  for (let hit; (hit = GUID.exec(text));) {
    const guid = hit[1].toLowerCase();
    if (BUILTIN.has(guid) || guids[guid]) continue;
    guids[guid] = lineAt(hit.index);
    any = true;
  }
  return any ? {guids} : null;
}

const TOP = /["'\/#]/g, HOLE = /["'\/{}()[\]:]/g;
const CHAR = /'(?:\\(?:u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|x[0-9a-fA-F]{1,4}|.)|[^'\\\n])'/y;

// 去掉注释、字符串、字符和预处理行，只留换行好数行号。插值串花括号里的表达式仍是代码。
function strip(text) {
  const out = [], size = text.length;
  let from = 0;
  const skip = (start, end) => {
    const stop = end < 0 ? size : Math.min(end, size), piece = text.slice(start, stop);
    out.push(text.slice(from, start), piece.includes('\n') ? piece.replace(/[^\n]+/g, '') : ' ');
    return from = stop;
  };
  const string = quote => {
    let start = quote, dollars = 0, verbatim = false, run = 1;
    for (; start > from && (text[start - 1] === '$' || text[start - 1] === '@'); start--) text[start - 1] === '$' ? dollars++ : verbatim = true;
    while (text[quote + run] === '"') run++;
    if (run >= 3 && !verbatim) { // 原始字符串整段略过，里面的插值不看。
      const end = text.indexOf('"'.repeat(run), quote + run);
      return skip(start, end < 0 ? -1 : end + run);
    }
    let at = quote + 1;
    for (; at < size; at++) {
      const char = text[at];
      if (char === '"') { if (verbatim && text[at + 1] === '"') at++; else { at++; break; } }
      else if (char === '\\' && !verbatim) at++;
      else if (char === '\n' && !verbatim) break;
      else if (char === '{' && dollars) {
        if (text[at + 1] === '{') at++;
        else { skip(start, at + 1); start = at = code(at + 1, true); }
      }
    }
    return skip(start, at);
  };
  // hole 为真时读的是插值表达式，读到配对的 } 或格式说明的冒号就回到字符串。
  const code = (start, hole) => {
    const mark = hole ? HOLE : TOP;
    for (let at = start, depth = 0; ;) {
      mark.lastIndex = at;
      const hit = mark.exec(text);
      if (!hit) return size;
      at = hit.index;
      const char = hit[0], next = text[at + 1];
      if (char === '/' && next === '/') at = skip(at, text.indexOf('\n', at));
      else if (char === '/' && next === '*') { const end = text.indexOf('*/', at + 2); at = skip(at, end < 0 ? -1 : end + 2); }
      else if (char === '"') at = string(at);
      else if (char === "'") { CHAR.lastIndex = at; at = CHAR.test(text) ? skip(at, CHAR.lastIndex) : at + 1; }
      else if (char === '#') at = text.slice(text.lastIndexOf('\n', at) + 1, at).trim() ? at + 1 : skip(at, text.indexOf('\n', at));
      else if (char === '}' && !depth) return at;
      else if (char === ':' && next === ':') at += 2;
      else if (char === ':' && !depth) return at;
      else { if ('{(['.includes(char)) depth++; else if ('})]'.includes(char)) depth--; at++; }
    }
  };
  code(0, false);
  out.push(text.slice(from));
  return out.join('');
}

// 1 命名空间 2 类型 3 delegate 4 static 5 别名 6 using 的目标
const DECL = /[{};]|\bnamespace\s+([A-Za-z_][\w.]*)|\b(?:class|struct|interface|enum|record)\s+(?:(?:class|struct)\s+)?([A-Z]\w*)|\b(delegate)\b|\busing\s+(static\s+)?(?:([A-Za-z_]\w*)\s*=\s*)?(?:global::)?([A-Za-z_][\w.]*)\s*[;<]/g;
// 前两种写法是声明，不算使用；第三种是大写开头的名字或点连起来的一串。
const WORD = /\busing\s+(?:static\s+)?(?:global::)?[A-Za-z_][\w.]*\s*;|\b(?:namespace|class|struct|interface|enum|record)\s+(?:(?:class|struct)\s+)?[A-Za-z_][\w.]*|\b[A-Z]\w*(?:\s*\.\s*[A-Z]\w*)*/g;
const join = (box, name) => box ? `${box}.${name}` : name;

// 委托没有花括号，名字在第一个圆括号前面；匿名委托前面没有名字。
function delegateName(code, index) {
  const rest = code.slice(index, index + 400), stop = rest.search(/[({;]/);
  return stop > 0 && rest[stop] === '(' ? /[\w>\]?]\s+([A-Z]\w*)\s*(?:<[^<>()]*>)?\s*$/.exec(rest.slice(0, stop))?.[1] : null;
}

// 跟着花括号走，记下每个类型的全名（命名空间.外层类型.名字）、命名空间、using 和别名。
// 枚举成员常和类型同名（enum Kind { Player }），所以枚举体记进 quiet，里面的名字不算使用。
function declarations(code, found, note) {
  const stack = [], lineAt = counter(code);
  let box = '', pending = null, space = false, list = false;
  DECL.lastIndex = 0;
  for (let hit; (hit = DECL.exec(code));) {
    const token = hit[0];
    if (token === '{') {
      stack.push(box);
      if (pending !== null) box = pending;
      if (pending !== null && list) found.quiet.push(hit.index, code.indexOf('}', hit.index) >>> 0);
      pending = null;
    }
    else if (token === '}') { if (stack.length) box = stack.pop(); pending = null; }
    else if (token === ';') { if (pending !== null && space) box = pending; pending = null; } // namespace A.B; 管到文件末尾。
    else if (hit[1]) { pending = join(box, hit[1]); space = true; list = false; found.spaces.add(pending); }
    else if (hit[2]) { pending = join(box, hit[2]); space = false; list = token.startsWith('enum'); found.types.add(pending); }
    else if (hit[3]) { const name = delegateName(code, hit.index + 8); if (name) found.types.add(join(box, name)); }
    else if (hit[5]) found.alias.set(hit[5], hit[6]);
    else {
      found.usings.add(hit[6]);
      if (hit[4]) note(found.dots, hit[6], () => lineAt(hit.index)); // using static 引的是类型本身。
    }
  }
}

// 成员访问（前面是点）不是类型；方括号开头的是特性，实际类型名多一个 Attribute。
function uses(code, found, note) {
  const lineAt = counter(code), quiet = found.quiet;
  let zone = 0;
  WORD.lastIndex = 0;
  for (let hit; (hit = WORD.exec(code));) {
    const head = code.charCodeAt(hit.index);
    if (head < 65 || head > 90) continue;
    while (zone < quiet.length && quiet[zone + 1] < hit.index) zone += 2;
    if (zone < quiet.length && quiet[zone] < hit.index) continue;
    let at = hit.index - 1;
    while (at >= 0 && code.charCodeAt(at) <= 32) at--;
    const prev = code[at];
    if (prev === '.') continue;
    const line = () => lineAt(hit.index);
    let chain = hit[0].includes('.') ? hit[0].replace(/\s+/g, '') : hit[0];
    const dot = chain.indexOf('.'), first = dot < 0 ? chain : chain.slice(0, dot);
    if (found.alias.has(first)) chain = found.alias.get(first) + chain.slice(first.length);
    else note(found.ids, first, line);
    const map = chain.includes('.') ? found.dots : found.ids;
    note(map, chain, line);
    const attribute = prev === '[' || (prev === ':' && /\[\s*\w+\s*:$/.test(code.slice(Math.max(0, at - 24), at + 1)));
    if (attribute && !chain.endsWith('Attribute')) note(map, chain + 'Attribute', line);
  }
}

function sharp(text) {
  const code = strip(text);
  const found = {spaces: new Set(), types: new Set(), usings: new Set(), alias: new Map(), ids: new Map(), dots: new Map(), quiet: []};
  const note = (map, key, line) => { if (!map.has(key) && found.ids.size + found.dots.size < MAX) map.set(key, line()); };
  declarations(code, found, note);
  uses(code, found, note);
  if (!found.types.size && !found.ids.size && !found.dots.size) return null;
  return {ns: [...found.spaces], types: [...found.types], using: [...found.usings],
    ids: Object.fromEntries(found.ids), dots: Object.fromEntries(found.dots)};
}

/** 读出一个文件里和引用有关的事实，结果可以存成 JSON。与 Unity 无关或没有内容时返回 null。 */
function facts(file, text) {
  const kind = path.posix.extname(file).toLowerCase();
  if (kind === '.meta') {
    const guid = /^guid:\s*([0-9a-fA-F]{32})\s*$/m.exec(text);
    return guid ? {meta: guid[1].toLowerCase()} : null;
  }
  if (kind === '.asmdef' || kind === '.asmref') return assembly(kind, text);
  if (kind === '.cs') return sharp(text);
  return WANTED.test(file) ? asset(text) : null;
}

// 简单名 → 同名的各个声明。同一个全名出现在几个文件里是 partial，算一个声明。
function declared(sources) {
  const full = new Map(), named = new Map();
  for (const {path: file, facts: held} of sources) for (const type of held.types || []) {
    let decl = full.get(type);
    if (!decl) {
      const dot = type.lastIndexOf('.'), name = type.slice(dot + 1);
      full.set(type, decl = {full: type, box: type.slice(0, Math.max(dot, 0)), files: []});
      if (named.has(name)) named.get(name).push(decl); else named.set(name, [decl]);
    }
    decl.files.push(file);
  }
  return named;
}

// 一个文件看得见的范围：自己的命名空间和各级上层、自己声明的类型（嵌套类型在里面）、全局。
function enclosing(held) {
  const inner = new Set(['']);
  for (const name of [...held.ns || [], ...held.types || []]) {
    for (let at = name.length; at > 0; at = name.lastIndexOf('.', at - 1)) inner.add(name.slice(0, at));
  }
  return inner;
}

// 和编译器一样，离得最近的范围优先，其次才是 using。同一级有两个候选就是有歧义，不猜。
function pick(decls, name, inner, outer) {
  let best = null, depth = -1, tie = false, via = null, many = false;
  for (const decl of decls) {
    const box = name === null ? decl.box : decl.full === name ? '' : decl.full.endsWith('.' + name) ? decl.full.slice(0, -name.length - 1) : null;
    if (box === null) continue;
    if (inner.has(box)) {
      if (box.length > depth) { best = decl; depth = box.length; tie = false; } else if (box.length === depth) tie = true;
    } else if (outer.has(box)) { many = many || via !== null; via = decl; }
  }
  return best ? (tie ? null : best) : many ? null : via;
}

function linkTypes(sources, add) {
  const named = declared(sources);
  for (const {path: from, facts: held} of sources) {
    const inner = enclosing(held), outer = new Set(held.using || []);
    // 同一个全名在几个文件里声明，可能是 partial，也可能是大仓库里两个程序各有一份同名的代码。
    // 有和使用方同在一个顶层目录的，就只连那几个：不然客户端的每个类型都会连到服务器里的同名副本上。
    const top = from.slice(0, from.indexOf('/') + 1);
    const refer = (decl, line) => {
      if (!decl) return;
      const near = decl.files.length > 1 && top ? decl.files.filter(to => to.startsWith(top)) : [];
      for (const to of near.length ? near : decl.files) add(from, line, to);
    };
    for (const name in held.ids) {
      const decls = named.get(name);
      if (decls) refer(pick(decls, null, inner, outer), held.ids[name]);
    }
    // A.B.Foo.Bar 里哪一段是类型事先不知道，每个前缀都试。
    for (const chain in held.dots) {
      const parts = chain.split('.');
      for (let index = 0, name = ''; index < parts.length; index++) {
        name = join(name, parts[index]);
        const decls = named.get(parts[index]);
        if (decls) refer(pick(decls, name, inner, outer), held.dots[chain]);
      }
    }
  }
}

function linkAssets(sorted, known, add) {
  const owner = new Map(), assemblies = new Map();
  for (const {path: file, facts: held} of sorted) {
    const target = file.slice(0, -'.meta'.length);
    // 文件夹也有 meta，知道全部文件时把它们筛掉。
    if (held.meta && !owner.has(held.meta) && (!known || known.has(target))) owner.set(held.meta, target);
    if (held.asmdef && !assemblies.has(held.asmdef)) assemblies.set(held.asmdef, file);
  }
  const assemblyOf = name => /^GUID:/i.test(name) ? owner.get(name.slice(5).toLowerCase()) : assemblies.get(name);
  for (const {path: from, facts: held} of sorted) {
    for (const name in held.refs || {}) add(from, held.refs[name], assemblyOf(name));
    if (held.asmref) add(from, held.line || 1, assemblyOf(held.asmref));
    for (const guid in held.guids || {}) add(from, held.guids[guid], owner.get(guid));
  }
}

/** 把各文件的事实连成引用。known 是工程全部文件的集合，给了就只留指向已有文件的引用。 */
function link(entries, known) {
  const sorted = entries.filter(entry => entry && entry.facts).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const found = new Map();
  const add = (from, line, to) => {
    if (!to || to === from || (known && !known.has(to))) return;
    let held = found.get(from);
    if (!held) found.set(from, held = new Map());
    if (!(held.get(to) <= line)) held.set(to, line);
  };
  linkAssets(sorted, known, add);
  linkTypes(sorted.filter(entry => entry.facts.ids || entry.facts.types), add);
  const references = [];
  for (const {path: from} of sorted) {
    const held = [...found.get(from) || []].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
    for (const [to, line] of held) references.push({from, line, to});
  }
  return references;
}

module.exports = { facts, link, WANTED };

},
"files/index.cjs": (module, exports, require) => {
// 工程里有哪些文件，每个文件引用了谁。不认识模块，也不写工程内容。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const SKIP = new Set(['.git', '.svn', '.hg', 'node_modules', '__pycache__', '.venv', '.idea', '.vs']);
// 引擎和 C# 的读法单独放一份，没有它时照常工作。
let unity = null;
try { unity = require('../files/unity.cjs'); } catch { /* 这份内核没带引擎读法。 */ }
// 引擎自己生成的目录不是工程内容。Unity 工程可以在任何一级目录里（大仓库常见 Client/ 这样的写法），认它的标志是同时有 Assets 和 ProjectSettings。
const GENERATED = new Set(['Library', 'Temp', 'Obj', 'Logs', 'UserSettings', 'Build', 'Builds', 'MemoryCaptures']);
const LIMIT = 1024 * 1024;
// 缓存里记了什么变了就整份重读。
const CACHE = 4;
const READABLE = /\.(?:[cm]?[jt]sx?|vue|svelte|html?|css|scss|less|json5?|jsonc|ya?ml|toml|xml|svg|py|cs|lua|gd|tscn|tres|go|rs|java|kt|c|cc|cpp|h|hpp|m|mm|swift|rb|php|glsl|hlsl|shader)$/i;
// 这些也是文本，每次都看有没有变，但不读引用。
const TEXT = /\.(?:md|txt|csv|tsv|ini|cfg|proto|sql|sh|bat|ps1)$/i;
// 行数只数代码。数据和文档（JSON、表格、Markdown）动辄几十万行，算进去就看不出代码有多少了。
const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|html?|css|scss|less|py|cs|lua|gd|go|rs|java|kt|c|cc|cpp|h|hpp|m|mm|swift|rb|php|glsl|hlsl|shader|proto|sql|sh|bat|ps1)$/i;
const SUFFIXES = ['', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.vue', '.svelte',
  '/index.js', '/index.mjs', '/index.cjs', '/index.ts', '/index.tsx'];

const posix = value => value.split(path.sep).join('/');
// 缓存和过程记录。只读的工程可以用 CBIM_LOCAL 指到别处。
const local = (root, name) => path.join(process.env.CBIM_LOCAL || path.join(root, '.cbim/local'), name);
/** 一串内容的摘要。大工程里一个模块有几十万个文件，不能把它们摊成函数的参数。 */
function shaOf(parts) {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part).update('\0');
  return hash.digest('hex').slice(0, 24);
}
const sha = (...parts) => shaOf(parts);

function readJson(file, fallback) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw error;
  }
  try { return JSON.parse(text.replace(/^﻿/, '')); } catch (error) {
    throw Error(`${file} 不是有效的 JSON：${error.message}`);
  }
}

// 只有换行不同也算没变，免得版本管理里多出空改动。
function writeText(file, text) {
  let crlf = false;
  try {
    const old = fs.readFileSync(file, 'utf8');
    if (old.replaceAll('\r\n', '\n') === text.replaceAll('\r\n', '\n')) return;
    crlf = old.includes('\r\n');
  } catch { /* 还没有这个文件。 */ }
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.tmp`;
  // 原来是 CRLF 的文件照原样写回：不然只改一句话，版本管理里整份文件都算改了，架构师看不出动了哪里。
  fs.writeFileSync(temp, crlf ? text.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n') : text);
  fs.renameSync(temp, file);
}

// 没有通配符的写法同时表示这个文件和这个目录下的全部内容。
const patterns = new Map();
function matches(pattern, file) {
  if (!patterns.has(pattern)) {
    const clean = pattern.replace(/^\.\//, '').replace(/\/+$/, '');
    const body = clean.replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\/?|\*|\?/g, token => ({'**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]'})[token]);
    patterns.set(pattern, new RegExp(clean === '' || clean === '.' ? '' : `^${body}(?:/.*)?$`, 'u'));
  }
  return patterns.get(pattern).test(file);
}
const matchesAny = (list, file) => list.some(pattern => matches(pattern, file));

function fromGit(root) {
  const run = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '-z'],
    {cwd: root, encoding: 'utf8', maxBuffer: 1 << 30, windowsHide: true});
  return run.status === 0 ? [...new Set(run.stdout.split('\0').filter(Boolean))] : null;
}
/** 版本管理里某个版本的文件内容（路径相对工程根）。没用 git、没有这个版本或这个文件时返回 null。 */
function committed(root, ref, file) {
  const run = spawnSync('git', ['show', `${ref}:./${file}`], {cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true});
  return run.status === 0 ? run.stdout : null;
}

// 逐个看文件的大小和修改时间，在 Windows 上一个要几十微秒，十万个文件就是好几秒。多的时候分给几个线程同时看。
const WORKER = `const { workerData: job } = require('node:worker_threads'), fs = require('node:fs');
const out = new Float64Array(job.buffer), done = new Int32Array(job.done);
for (let i = 0; i < job.files.length; i++) {
  const at = (job.from + i) * 2;
  try { const stat = fs.statSync(job.root + '/' + job.files[i]); out[at + 1] = stat.mtimeMs; out[at] = stat.isFile() ? stat.size : stat.isDirectory() ? -2 : -1; } catch { out[at] = -1; }
}
Atomics.add(done, 0, 1); Atomics.notify(done, 0);`;
const THREADS = 8, MANY = 6000;
/** 每个路径两个数：大小（不存在是 -1，目录是 -2）和修改时间。 */
function stats(root, files) {
  const out = new Float64Array(new SharedArrayBuffer(files.length * 16)).fill(NaN);
  const one = index => {
    try { const stat = fs.statSync(path.join(root, files[index])); out[index * 2 + 1] = stat.mtimeMs; out[index * 2] = stat.isFile() ? stat.size : stat.isDirectory() ? -2 : -1; } catch { out[index * 2] = -1; }
  };
  if (files.length >= MANY) {
    try {
      const { Worker } = require('node:worker_threads');
      const done = new Int32Array(new SharedArrayBuffer(4)), share = Math.ceil(files.length / THREADS), workers = [];
      for (let from = 0; from < files.length; from += share) {
        workers.push(new Worker(WORKER, {eval: true, workerData: {root, from, files: files.slice(from, from + share), buffer: out.buffer, done: done.buffer}}));
      }
      // 这里是同步的入口，只能原地等。线程没起来或卡住时不死等，剩下的自己看。
      const until = Date.now() + 20000 + files.length / 5;
      for (let count = Atomics.load(done, 0); count < workers.length && Date.now() < until; count = Atomics.load(done, 0)) Atomics.wait(done, 0, count, 500);
      for (const worker of workers) worker.terminate();
    } catch { /* 这个环境起不了线程，照旧逐个看。 */ }
  }
  for (let index = 0; index < files.length; index++) if (Number.isNaN(out[index * 2])) one(index);
  return out;
}

/**
 * 列出工程里的文件。kept 是上次记下的目录：目录的修改时间没变，说明里面没有增删改名，直接用上次的清单，不再列一遍。
 * 返回的 files 和 stamps、homes、slots 一一对应：stamps 是上次记下的文件状态（没有就是空），homes 和 slots 说明它记在哪个目录的第几个。
 */
function walk(root, ignored, roots = [], kept = null) {
  const files = [], stamps = [], homes = [], slots = [], dirs = {};
  let reused = 0, listed = 0;
  // 给了 roots 的大工程只进这些目录，其余的不必走一遍。
  const worth = folder => !roots.length || !folder || folder === '.cbim' || folder.startsWith('.cbim/') ||
    roots.some(base => base === folder || base.startsWith(folder + '/') || folder.startsWith(base + '/'));
  const inside = file => !roots.length || file.startsWith('.cbim/') || roots.some(base => file === base || file.startsWith(base + '/'));
  const same = new Set();
  if (kept) {
    const names = Object.keys(kept), found = stats(root, names);
    names.forEach((name, index) => { if (found[index * 2] === -2 && found[index * 2 + 1] === kept[name].m) same.add(name); });
  }
  const visit = folder => {
    if (!worth(folder)) return;
    let entry = same.has(folder) ? kept[folder] : null;
    if (entry) reused++;
    else {
      listed++;
      const entries = fs.readdirSync(path.join(root, folder), {withFileTypes: true}).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
      const engine = entries.some(item => item.name === 'Assets') && entries.some(item => item.name === 'ProjectSettings');
      entry = {m: 0, d: [], f: [], s: []};
      for (const item of entries) {
        const name = folder ? `${folder}/${item.name}` : item.name;
        if (SKIP.has(item.name) || (engine && GENERATED.has(item.name)) || matchesAny(ignored, name)) continue;
        if (item.isDirectory()) entry.d.push(item.name);
        else if (item.isFile() && inside(name)) entry.f.push(item.name);
      }
      try { entry.m = fs.statSync(path.join(root, folder)).mtimeMs; } catch { /* 刚被删掉，下次再看。 */ }
    }
    dirs[folder] = entry;
    for (let index = 0; index < entry.f.length; index++) {
      files.push(folder ? `${folder}/${entry.f[index]}` : entry.f[index]);
      stamps.push(entry.s[index] || ''); homes.push(entry); slots.push(index);
    }
    for (const name of entry.d) visit(folder ? `${folder}/${name}` : name);
  };
  visit('');
  return {files, stamps, homes, slots, dirs, reused, listed};
}

// 取出源码里的字符串。注释和正则里的引号不算，行号保留。
function literals(text, comments = true) {
  const found = [];
  let line = 1, last = '', head = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '\n') { line++; continue; }
    if (comments && char === '/' && text[i + 1] === '/') {
      i = text.indexOf('\n', i);
      if (i < 0) break;
      line++;
      continue;
    }
    if (comments && char === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 1;
      for (; i < stop; i++) if (text[i] === '\n') line++;
      continue;
    }
    if (comments && char === '/' && (!last || '(,=:[!&|?{};+'.includes(last) || /\breturn$/.test(head))) {
      let set = false;
      for (i++; i < text.length && text[i] !== '\n'; i++) {
        if (text[i] === '\\') i++;
        else if (text[i] === '[') set = true;
        else if (text[i] === ']') set = false;
        else if (text[i] === '/' && !set) break;
      }
      if (text[i] === '\n') line++;
      last = '/';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      const start = line;
      let value = '', plain = true, depth = 0;
      for (i++; i < text.length; i++) {
        if (text[i] === '\\') { value += text[i + 1] ?? ''; i++; continue; }
        if (text[i] === '\n') { line++; if (char !== '`') break; }
        if (char === '`' && text[i] === '$' && text[i + 1] === '{') { plain = false; depth++; }
        else if (depth && text[i] === '}') depth--;
        else if (text[i] === char && !depth) break;
        value += text[i];
      }
      if (plain && value.length < 300) {
        found.push({line: start, spec: value, load: /(?:\bfrom|\bimport|\brequire\s*\(|\bimport\s*\()\s*$/.test(head)});
      }
      last = char; head = '';
      continue;
    }
    if (!/\s/.test(char)) last = char;
    head = (head + char).slice(-24);
  }
  return found;
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;
function matchesOf(text, pattern, load = false) {
  return [...text.matchAll(pattern)].map(match => ({line: lineOf(text, match.index), spec: match.slice(1).find(Boolean) || '', load}));
}

function specifiers(file, text) {
  const kind = path.extname(file).toLowerCase();
  let found;
  if (/^\.html?$|^\.vue$|^\.svelte$|^\.svg$|^\.xml$/.test(kind)) {
    found = matchesOf(text, /\b(?:src|href|poster|data|action|data-[\w-]+)\s*=\s*(?:"([^"]+)"|'([^']+)')/g);
    for (const match of text.matchAll(/<(script|style)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
      const offset = lineOf(text, match.index + match[0].indexOf('>')) - 1;
      const inner = match[1] === 'script' ? literals(match[2]) : specifiers('inline.css', match[2]);
      found.push(...inner.map(item => ({...item, line: item.line + offset})));
    }
  } else if (/^\.(?:css|scss|less)$/.test(kind)) {
    found = matchesOf(text.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' ')),
      /url\(\s*(?:"([^"]+)"|'([^']+)'|([^"')\s]+))\s*\)|@(?:import|use|forward)\s+(?:"([^"]+)"|'([^']+)')/g);
  } else if (kind === '.py') {
    found = literals(text, false);
    for (const match of text.matchAll(/^[ \t]*(?:from[ \t]+([.\w]+)[ \t]+import|import[ \t]+([\w., \t]+))/gm)) {
      for (const name of (match[1] || match[2]).split(',')) {
        found.push({line: lineOf(text, match.index), spec: name.trim().split(/\s/)[0], python: true});
      }
    }
  } else {
    found = literals(text, !/^\.(?:json|ya?ml|toml)$/.test(kind));
  }
  // 不是 import 的字符串，只有像文件路径（以带字母的扩展名结尾）才留下：数据文件里成千上万个带点和斜杠的字符串不是引用，
  // 全记下来缓存会大到读不动。同一个文件里重复的只留第一处。
  const seen = new Set();
  return found.filter(item => {
    if (!item.python && (!item.spec || /[\r\n<>|*]|^(?:https?:|data:|\/\/|#)/.test(item.spec) || !(item.load || /\.[A-Za-z]\w{0,9}$/.test(item.spec)))) return false;
    const key = (item.python ? 'p' : item.load ? 'l' : 's') + item.spec;
    return !seen.has(key) && Boolean(seen.add(key));
  });
}

function resolve(item, from, known) {
  const folder = path.posix.dirname(from);
  if (item.python) {
    const dots = item.spec.match(/^\.*/)[0].length;
    const tail = item.spec.slice(dots).replaceAll('.', '/');
    const bases = dots ? [path.posix.join(folder, ...Array(dots - 1).fill('..'))] : [folder, '.'];
    for (const base of bases) for (const suffix of ['.py', '/__init__.py']) {
      const target = path.posix.join(base, tail) + suffix;
      if (known.has(target)) return target;
    }
    return null;
  }
  const spec = item.spec.replaceAll('\\', '/').replace(/[?#].*$/, '');
  if (!spec || spec.endsWith('/')) return null;
  const relative = /^\.\.?\//.test(spec);
  const bases = item.load && !relative && !spec.startsWith('/') ? [] : [path.posix.join(folder, spec)];
  if (!relative) bases.push(path.posix.normalize(spec.replace(/^\//, '')));
  for (const base of bases) for (const suffix of item.load ? SUFFIXES : ['']) {
    if (known.has(base + suffix)) return base + suffix;
  }
  return null;
}

// 其他语言和引擎资源由工程登记的命令读出引用。命令失败只说明这部分看不到，不影响其余分析。
function runResolvers(root, resolvers, listed, cache) {
  const references = [], problems = [];
  for (const resolver of resolvers) {
    const files = listed.filter(file => matchesAny(resolver.patterns || [], file.path));
    if (!files.length) continue;
    const key = 'resolver:' + resolver.name;
    const stamp = shaOf([JSON.stringify(resolver), ...files.map(file => file.path + file.hash)]);
    let held = cache[key]?.stamp === stamp && cache[key];
    if (!held) {
      const run = spawnSync(resolver.command, {cwd: root, shell: true, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28,
        timeout: (resolver.timeout || 60) * 1000, input: JSON.stringify({root, files: files.map(file => file.path)})});
      try {
        if (run.status !== 0) throw Error((run.stderr || run.error?.message || `退出码 ${run.status}`).trim().slice(-400));
        held = {stamp, references: JSON.parse(run.stdout.trim().split('\n').at(-1)).references};
        if (!Array.isArray(held.references)) throw Error('输出里没有 references');
        cache[key] = held;
      } catch (error) {
        problems.push(`解析器 ${resolver.name} 没有给出结果：${error.message}`);
        continue;
      }
    }
    references.push(...held.references);
  }
  return {references, problems};
}

// 每次都要看的文件：源码、文本、引擎的程序集定义，和 .cbim/ 里的东西。其余的都算资产。
const hot = file => READABLE.test(file) || TEXT.test(file) || /\.(?:asmdef|asmref)$/i.test(file) || file.startsWith('.cbim/') || file.includes('/.cbim/');
// 资产超过这个数就按大工程的读法：资产只记个数和大小，目录没变就不重看，也不读内容。
const HEAVY = 50000;
// 目录超过这个数才把目录清单记下来，下次只看有变化的目录。
const WIDE = 2000;

/**
 * 返回工程的文件（路径、内容摘要、大小、行数）和文件之间的引用。nested 是内层工程的目录，它们不属于这里。
 * store 是缓存文件的位置；还没接入的工程做体检时指到工程外面，不往工程里写任何东西。
 * project.full 为真时不信上次记下的目录清单，全部重看一遍。
 */
/**
 * 面板的文件树用：不看 roots 和 ignore，列出工程目录里的全部文件（版本管理、依赖和引擎生成的目录除外），最多 limit 个。
 * 只列名字，不看大小和修改时间。只在不用 git、又限定了范围的工程里用：那时 scan 读到的只是其中一部分。
 */
function listAll(root, limit = 200000) {
  const out = [], queue = [''];
  while (queue.length && out.length < limit) {
    const folder = queue.shift();
    let entries;
    try { entries = fs.readdirSync(path.join(root, folder), {withFileTypes: true}); } catch { continue; }
    const engine = entries.some(item => item.name === 'Assets') && entries.some(item => item.name === 'ProjectSettings');
    for (const item of entries) {
      const name = folder ? folder + '/' + item.name : item.name;
      if (SKIP.has(item.name) || (engine && GENERATED.has(item.name)) || name === '.cbim/local' || name.endsWith('/.cbim/local')) continue;
      if (item.isDirectory()) queue.push(name); else if (item.isFile() && !name.endsWith('.tmp')) out.push(name);
    }
  }
  return out;
}

function scan(root, project = {}, store = local(root, 'files.json')) {
  const ignored = project.ignore || [];
  const roots = (project.roots || []).map(item => item.replace(/^\.\//, '').replace(/\/+$/, ''));
  const inside = file => !roots.length || file.startsWith('.cbim/') || roots.some(base => file === base || file.startsWith(base + '/'));
  let cache = {};
  try { cache = readJson(store, {}); } catch { /* 缓存损坏时重新读取。 */ }
  if (cache['cbim:cache'] !== CACHE) cache = {};
  // 写了 roots 就直接读这些目录，不问 Git：用 Perforce 的工程里常有一个只管少量文档的 Git 仓库，它的忽略规则会把真正的内容全挡掉。
  const git = !roots.length ? fromGit(root) : null;
  const config = sha(JSON.stringify([roots, ignored]));
  const tree = git ? null : walk(root, ignored, roots, !project.full && cache['cbim:tree']?.config === config ? cache['cbim:tree'].dirs : null);
  const all = git ? git.map(posix).filter(inside) : tree.files;
  const nested = all.filter(file => file.endsWith('/.cbim/project.json')).map(file => file.slice(0, -'.cbim/project.json'.length));
  // 按版本管理的清单读文件时，嵌在里面的 Unity 工程生成的目录同样不算；自己列目录时已经跳过了。
  const engines = git ? all.filter(file => /(?:^|\/)ProjectSettings\/ProjectVersion\.txt$/.test(file)).map(file => file.slice(0, -'ProjectSettings/ProjectVersion.txt'.length)) : [];
  const generated = file => engines.some(base => file.startsWith(base) && GENERATED.has(file.slice(base.length).split('/')[0]));
  // 嵌在里面的另一个 CBIM 工程、写了不读取的路径，都不算这个工程要分析的内容，但它们仍是工程里的文件，面板的文件树要列出来：单独放在 others 里。
  const inner = file => (nested.length > 0 && nested.some(folder => file.startsWith(folder))) || (git && matchesAny(ignored, file));
  const unwanted = file => file.startsWith('.cbim/local/') || file.includes('/.cbim/local/') || file.endsWith('.tmp') ||
    (git ? file.split('/').some(part => SKIP.has(part)) || generated(file) : false);
  const heavy = Boolean(tree) && all.reduce((count, file) => count + (hot(file) ? 0 : 1), 0) > HEAVY;
  // 小工程按路径排序，和以前一样；大工程保持目录的顺序，才能和记下的状态一一对上。
  const order = heavy ? all : [...all].sort();
  // 大工程里，目录没变的资产沿用上次记下的状态，只有源码和有变化的才去看。
  const lazy = heavy ? order.map((file, index) => !hot(file) && tree.stamps[index] ? tree.stamps[index] : '') : null;
  const need = [];
  for (let index = 0; index < order.length; index++) if (!lazy?.[index]) need.push(order[index]);
  const found = stats(root, need);
  const fresh = {}, listed = [], others = [];
  let changed = false, assets = 0;
  for (let index = 0, at = 0; index < order.length; index++) {
    const file = order[index];
    let size, stamp = lazy?.[index];
    if (stamp) size = Number(stamp.slice(0, stamp.indexOf(':')));
    else {
      size = found[at * 2]; stamp = `${size}:${found[at * 2 + 1]}`; at++;
      if (size < 0) continue;
    }
    if (unwanted(file)) continue;
    if (inner(file)) { others.push({path: file, size}); continue; }
    if (heavy && !hot(file)) {
      if (tree.stamps[index] !== stamp) { tree.homes[index].s[tree.slots[index]] = stamp; changed = true; }
      assets++;
      listed.push({path: file, hash: stamp, size, lines: 0});
      continue;
    }
    let held = cache[file];
    if (held?.stamp !== stamp) {
      changed = true;
      held = {stamp, hash: stamp, specs: []};
      // 大的资产不读内容：几十 GB 的贴图和模型读一遍要很久，而它们变没变看大小和修改时间就够了。
      const wanted = unity?.WANTED.test(file), source = READABLE.test(file);
      if (size <= LIMIT || (wanted && size <= 32 * LIMIT)) {
        let data;
        try { data = fs.readFileSync(path.join(root, file)); } catch { continue; }
        held.hash = sha(data);
        const code = CODE.test(file), text = wanted || source || code ? data.toString('utf8') : '';
        // 看一个模块有多大：代码看行数，资产、数据和文档看个数和大小。
        if (code && text) held.lines = text.split('\n').length;
        if (wanted) { const facts = unity.facts(file, text); if (facts) held.facts = facts; }
        else if (source) held.specs = specifiers(file, text);
      }
    }
    fresh[file] = held;
    listed.push({path: file, hash: held.hash, size, lines: held.lines || 0});
  }
  for (const [key, value] of Object.entries(cache)) if (key.startsWith('resolver:')) fresh[key] = value;
  fresh['cbim:cache'] = CACHE;
  // 目录多的工程把目录清单记下来，下次只看有变化的目录。
  if (tree && Object.keys(tree.dirs).length > WIDE) { fresh['cbim:tree'] = {config, dirs: tree.dirs}; changed ||= tree.listed > 0; }
  const known = new Set(listed.map(file => file.path));
  const extra = runResolvers(root, project.resolvers || [], listed, fresh);
  const seen = new Set(), references = [];
  const add = (from, line, to) => {
    const key = from + '\0' + to;
    if (from === to || seen.has(key) || !known.has(from) || !known.has(to)) return;
    seen.add(key);
    references.push({from, line, to});
  };
  for (const file of listed) for (const item of fresh[file.path]?.specs || []) {
    const target = resolve(item, file.path, known);
    if (target) add(file.path, item.line, target);
  }
  if (unity) {
    const entries = listed.filter(file => fresh[file.path]?.facts).map(file => ({path: file.path, facts: fresh[file.path].facts}));
    if (entries.length) for (const item of unity.link(entries, known)) add(item.from, item.line || 1, item.to);
  }
  for (const item of extra.references) add(posix(String(item.from)), item.line || 1, posix(String(item.to)));
  if (changed || Object.keys(cache).length !== Object.keys(fresh).length) {
    try { writeText(store, JSON.stringify(fresh)); } catch { /* 只读工程照常分析，只是下次要重读。 */ }
  }
  const problems = [...extra.problems];
  if (heavy) problems.push(`这个工程有 ${assets} 个资产文件，按大工程的读法：资产只记个数和大小，不读内容，所以读不出资产之间、资产到脚本的引用；目录没有增删文件时不重看里面的资产。原地改了资产内容后，用 check --all 全部重看。`);
  return {files: listed, others, references, problems, heavy, git: Boolean(git), scoped: !git && (roots.length > 0 || ignored.length > 0)};
}

module.exports = { scan, listAll, matches, matchesAny, readJson, writeText, sha, shaOf, posix, local, committed };

},
"module/index.cjs": (module, exports, require) => {
// 模块的 .cbim/ 格式：声明、知识和记录的读写。不看模块里的内容，也不判断谁确认过。
const fs = require('node:fs');
const path = require('node:path');
const { readJson, writeText, sha } = require('../files/index.cjs');

const FORMAT = 4;
// 这几节是结构的一部分，由架构师确认。一节都不强制，问到哪里写到哪里。
const SECTIONS = {
  duty: {title: '职责', hint: '它负责什么'},
  boundary: {title: '不负责', hint: '容易误放进来、其实属于别处的事'},
  intent: {title: '设计意图', hint: '为什么有它，为什么是这个形状'},
  contract: {title: '契约', hint: '公开面承诺了什么：输入、输出、出错时怎样、单位和取值、确定性、性能预算、并发；别人只能依赖这里写的。写成能单独读懂的句子：规格包会把契约单独交给别人，“见某节”在那里找不到'},
  verify: {title: '验证', hint: '契约的每条承诺由哪条 lint 或测试验证，测试是不是只看契约写的，还有哪些验证不了'},
  deliberate: {title: '刻意行为', hint: '看内容会以为是问题、其实是故意的做法'},
  standard: {title: '标准', hint: '格式、命名、单位、取值范围、性能约束'},
  children: {title: '子模块标准', hint: '它下面每个子模块都要遵守的格式、命名和做法；子模块会继承'},
};
// layers 到 template 说的是它的子模块：怎么分层、是不是只归类、哪些对外公开、按什么模板新建。mode 是这一支管得多严，risk 是它出了错有多严重。
const FIELDS = ['name', 'summary', 'kind', 'layer', 'group', 'public', 'dependsOn', 'checks', 'checkGap', 'layers', 'arrange', 'exports', 'template', 'mode', 'risk'];
// 模块只拥有自己目录里的内容，模块树永远和文件树一致。旧格式能用 files 把目录之外的内容归给模块：
// 现在还读得进来，但不起作用，也不再写出去；仍写着它的模块会报一条结构问题。
const LEGACY = ['files'];
const ARRANGE = {layers: '分层', flat: '平铺', group: '归类'};
// 管得多严，没写就跟上级，最上面默认严格。旧工程的旧区域先用后两档圈进来，整理好一块收紧一块。
const MODES = {strict: '严格', improve: '只许变好', observe: '只观察'};
// 风险等级：出了错有多严重。没写就跟上级，最上面是“未分级”，不提任何要求。人的注意力按它分配：低风险放手，高风险连实现一起看。
const RISKS = {high: '高风险', medium: '中风险', low: '低风险'};
const RISKIER = {'': 0, low: 1, medium: 2, high: 3};
// 每一档要写齐什么才算规格完整（意图 + 契约 + 验证）。
// checks：'' 不要求 lint；'gap' 有 lint 或用 checkGap 写清还差什么；'real' 必须有能自动跑的 lint，checkGap 不能代替。
// contract 是 'used' 时只要求被别的模块用到的写。有子模块的容器只要求 container 那几节，别的跟着子模块走。
const REQUIRE = {
  low: {sections: ['duty'], contract: '', checks: '', container: ['duty']},
  medium: {sections: ['duty', 'intent'], contract: 'used', checks: 'gap', container: ['duty', 'intent']},
  high: {sections: ['duty', 'boundary', 'intent', 'verify'], contract: 'always', checks: 'real', container: ['duty', 'intent']},
};
/** 这一档必写的知识小节，按小节的先后排；契约只算“总要写”的那种。 */
const required = risk => { const need = REQUIRE[risk]; if (!need) return []; const keys = new Set([...need.sections, ...(need.contract === 'always' ? ['contract'] : [])]); return Object.keys(SECTIONS).filter(key => keys.has(key)); };
// 这些文件不按脚本算：声明和知识单独比较，记录谁都能写。
const FREE = new Set(['module.json', 'KNOWLEDGE.md', 'NOTES.md', 'DECISIONS.md']);

const folderOf = (root, id) => path.join(root, id, '.cbim');

function findRoot(start) {
  let folder = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(folder, '.cbim/project.json'))) return folder;
    const parent = path.dirname(folder);
    if (parent === folder) return null;
    folder = parent;
  }
}

/** 层从上到下排列。没写 uses 的层可以用它下面的所有层。 */
function layersOf(list = []) {
  if (!Array.isArray(list)) throw Error('layers 要写成数组，从上层到下层排列');
  const ids = list.map(item => String(item?.id || '').trim());
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw Error('每一层要有不重复的 id');
  return list.map((item, index) => {
    const uses = item.uses === undefined ? ids.slice(index + 1) : [].concat(item.uses).map(String);
    for (const id of uses) if (!ids.includes(id) || id === ids[index]) throw Error(`层 ${ids[index]} 的 uses 里有不存在的层 ${id}`);
    return {id: ids[index], name: String(item.name || ids[index]), summary: String(item.summary || '').trim(), uses,
      within: item.within !== false, free: item.free === true, observe: item.observe === true};
  });
}

/**
 * 模块是一棵树：上级是离它最近的那个模块目录，没有就是工程根（'.'）。
 * 两个模块的关系在它们最近的共同上级那一级判断。
 */
function tree(ids) {
  const known = new Set(ids), parent = new Map(), children = new Map([['.', []]]);
  for (const id of known) children.set(id, []);
  for (const id of [...known].sort()) {
    let up = '.';
    for (let at = id, cut = at.lastIndexOf('/'); cut > 0; cut = at.lastIndexOf('/')) {
      at = at.slice(0, cut);
      if (known.has(at)) { up = at; break; }
    }
    parent.set(id, up);
    children.get(up).push(id);
  }
  /** 从最上面的祖先到它自己。 */
  const chain = id => { const list = []; for (let at = id; at && at !== '.'; at = parent.get(at)) list.unshift(at); return list; };
  const within = (id, top) => top === '.' || id === top || id.startsWith(top + '/');
  /** 最近的共同上级 top，以及 top 下面各自所在的那个子模块；自己就是 top 时为 null。 */
  const meet = (a, b) => {
    const one = chain(a), two = chain(b);
    let i = 0;
    while (i < one.length && i < two.length && one[i] === two[i]) i++;
    return {top: i ? one[i - 1] : '.', a: one[i] || null, b: two[i] || null, down: two.slice(i)};
  };
  const all = id => children.get(id).flatMap(child => [child, ...all(child)]);
  return {parent: id => parent.get(id) || '.', children: id => children.get(id) || [], chain, within, meet, all};
}

/** 架构师名单。写了 scope 的只管那几支模块，没写的管整个工程。 */
function architectsOf(list = []) {
  if (!Array.isArray(list)) throw Error('architects 要写成数组');
  return list.map(person => {
    const scope = [].concat(person.scope || []).map(item => String(item).replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '')).filter(Boolean);
    return {name: String(person.name || ''), key: String(person.key || ''), ...(scope.length ? {scope} : {})};
  });
}
/** 这位架构师管不管得到这个模块。工程一级（'.'）只有管整个工程的人能定。 */
const governs = (person, id) => !person.scope?.length || (id !== '.' && person.scope.some(top => id === top || id.startsWith(top + '/')));

function readProject(root) {
  const project = readJson(path.join(root, '.cbim/project.json'));
  return {name: path.basename(root), summary: '', roots: [], ignore: [], loose: [], resolvers: [], ...project, architects: architectsOf(project.architects), layers: layersOf(project.layers)};
}

// 快捷任务：工程里常做的事，一个名字加一段要对 AI 说的话，存在工程里全队共用。不是结构，不用确认。
// on 写了就只挂在这几个模块（和它们下面的子模块）上；不写就是整个工程的。话里的 {module} 换成发起时选中的模块。
const SHORTCUTS = {count: 40, label: 30, prompt: 2000};
const shortcutsFile = root => path.join(root, '.cbim/shortcuts.json');
function readShortcuts(root) {
  const items = readJson(shortcutsFile(root), {items: []}).items;
  return (Array.isArray(items) ? items : []).filter(item => item && typeof item.label === 'string' && typeof item.prompt === 'string')
    .map(item => ({label: item.label, prompt: item.prompt, on: Array.isArray(item.on) ? item.on.map(String) : []}));
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8').replace(/^﻿/, '').replaceAll('\r\n', '\n'); } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

function parseKnowledge(text) {
  const knowledge = {};
  for (const block of text.split(/^## /m).slice(1)) {
    const end = block.indexOf('\n');
    const title = (end < 0 ? block : block.slice(0, end)).trim();
    const key = Object.keys(SECTIONS).find(name => SECTIONS[name].title === title);
    const body = end < 0 ? '' : block.slice(end + 1).trim();
    if (key) knowledge[key] = body;
    else if (body) (knowledge.extra ||= []).push({title, body});
  }
  return knowledge;
}

function formatKnowledge(name, knowledge) {
  const parts = Object.entries(SECTIONS).filter(([key]) => knowledge[key]?.trim()).map(([key, section]) => `## ${section.title}\n\n${knowledge[key].trim()}`);
  for (const item of knowledge.extra || []) parts.push(`## ${item.title}\n\n${item.body}`);
  return `# ${name}\n\n${parts.join('\n\n')}\n`;
}

// 记录有两种：取舍（原因、没有采用、影响）和纠正（错在、应该）。
const LABELS = {why: '原因', rejected: '没有采用', impact: '影响', wrong: '错在', right: '应该'};
function parseNotes(text) {
  return text.split(/^## /m).slice(1).map(block => {
    const [head, ...lines] = block.split('\n');
    const [, date = '', title = head.trim()] = head.trim().match(/^(\d{4}-\d{2}-\d{2})\s+(.*)$/) || [];
    const note = {date, title};
    let key;
    for (const line of lines) {
      const match = line.match(/^- (原因|没有采用|影响|错在|应该)：(.*)$/);
      if (match) {
        key = Object.keys(LABELS).find(name => LABELS[name] === match[1]);
        note[key] = match[2].trim();
      } else if (line.trim()) {
        key ||= 'why';
        note[key] = [note[key], line.trim()].filter(Boolean).join('\n');
      }
    }
    if (note.wrong || note.right) note.lesson = true;
    return note;
  });
}

// 记录里用本地日期，和用户看到的日历一致。
function today() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-');
}

function formatNote(note, date = today()) {
  if (!String(note?.title || '').trim()) throw Error('记录缺少 title：一句话写清是什么');
  if (!['why', 'wrong', 'right'].some(key => String(note[key] || '').trim())) throw Error('记录要有 why（原因）；纠正则写 wrong（错在哪）和 right（应该怎样）');
  const oneLine = value => String(value).trim().replace(/\s*\n\s*/g, ' ');
  return [`## ${date} ${oneLine(note.title)}`, '', ...Object.entries(LABELS).filter(([key]) => note[key])
    .map(([key, label]) => `- ${label}：${oneLine(note[key])}`)].join('\n') + '\n';
}

// 新的在前，打开文件先看到最近的。
function addNote(file, title, note) {
  const text = readText(file);
  const start = text.search(/^## /m);
  const head = (start < 0 ? text : text.slice(0, start)).trim() || `# ${title}`;
  const rest = start < 0 ? '' : '\n' + text.slice(start).trim() + '\n';
  writeText(file, `${head}\n\n${formatNote(note)}${rest}`);
}

// ---- 结构变迁：每一次确认和驳回。一条记录一个文件，放在 .cbim/history/：
// 两个人的改动分别确认、先后合入时碰不到同一个文件，用什么版本管理都不冲突。
// 文件名以日期和写下的时刻开头，按名字排就是先后。1.1.36 以前都写在 .cbim/HISTORY.md 里：升级时一次搬过来并删掉旧文件。
const historyDir = root => path.join(root, '.cbim/history');
let lastStamp = 0;
function recordHistory(root, note) {
  const text = formatNote(note);
  // 一次确认好几项时落在同一毫秒里，时刻逐条加一，先后才不乱。
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  writeText(path.join(historyDir(root), `${today()}-${lastStamp}-${sha(text).slice(0, 6)}.md`), text);
}
const historyNames = root => { try { return fs.readdirSync(historyDir(root)).filter(name => name.endsWith('.md')).sort().reverse(); } catch { return []; } };
/** 确认和驳回，新的在前。limit 只要最近的几条：文件名就是先后，不用把全部文件读一遍（面板每隔几秒就来取一次）。 */
function readHistory(root, limit = Infinity) {
  const dir = historyDir(root);
  // 从最新的文件往回读，读够了就停：读不出记录的文件不占名额。
  const notes = [];
  for (const name of historyNames(root)) {
    if (notes.length >= limit) break;
    notes.push(...parseNotes(readText(path.join(dir, name))));
  }
  // 旧文件还在（还没升级，或没升级的电脑又写了一条）就接着读，等下次升级搬走；按日期再排一遍，同一天的保持原来的先后。
  notes.push(...parseNotes(readText(path.join(root, '.cbim/HISTORY.md'))));
  return notes.map((note, index) => [note, index]).sort(([a, i], [b, j]) => a.date > b.date ? -1 : a.date < b.date ? 1 : i - j).map(([note]) => note).slice(0, limit);
}
/** 目录里读不出记录的文件（相对工程根）。它们不会出现在历史里，所以检查时要说出来，不能悄悄跳过。 */
function historyTrouble(root) {
  const dir = historyDir(root);
  return historyNames(root).reverse().filter(name => { try { return !parseNotes(readText(path.join(dir, name))).some(note => note.date && note.title); } catch { return true; } }).map(name => `.cbim/history/${name}`);
}

/** 把旧的 .cbim/HISTORY.md 一次搬成 .cbim/history/ 里一条一个文件，搬完整了才删旧文件。返回搬了几条；没有旧文件返回 0。 */
function migrateHistory(root) {
  const old = path.join(root, '.cbim/HISTORY.md'), dir = historyDir(root);
  if (!fs.existsSync(old)) return 0;
  // 原文照搬，一个字不改。旧文件里新的在前；次序号从最早的一条数起，所以两个分支各自升级时，
  // 同一条记录得到同一个文件名，合并不冲突；也排在同一天里新写的记录之前。
  const blocks = readText(old).split(/^## /m).slice(1).map(block => `## ${block.trim()}\n`).reverse();
  blocks.forEach((text, index) => {
    const date = text.match(/^## (\d{4}-\d{2}-\d{2})\s/)?.[1] || '0000-00-00';
    writeText(path.join(dir, `${date}-${String(index + 1).padStart(13, '0')}-${sha(text).slice(0, 6)}.md`), text);
  });
  // 搬完整了才删：旧文件里的每一条都要能从新目录里原样读出来。
  const moved = new Set(blocks.length ? fs.readdirSync(dir).flatMap(name => parseNotes(readText(path.join(dir, name)))).map(note => JSON.stringify(note)) : []);
  const missing = parseNotes(readText(old)).filter(note => !moved.has(JSON.stringify(note)));
  if (missing.length) throw Error(`旧的 .cbim/HISTORY.md 里有 ${missing.length} 条记录没有搬完整（${missing[0].title}），旧文件没有删`);
  fs.rmSync(old);
  return blocks.length;
}

function list(value, label) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw Error(`${label} 要写成数组`);
  return value;
}

function normalize(id, data) {
  const at = `${id}/.cbim/module.json`;
  for (const key of Object.keys(data)) if (!FIELDS.includes(key) && !LEGACY.includes(key)) throw Error(`${at} 有不认识的字段 ${key}`);
  const dependsOn = list(data.dependsOn, `${at} 的 dependsOn`).map(item => {
    if (typeof item?.on !== 'string' || !item.on) throw Error(`${at} 的 dependsOn 每项写成 {"on": "模块路径", "why": "用它做什么"}`);
    return {on: item.on.replace(/^\.\//, '').replace(/\/+$/, ''), why: String(item.why || '').trim()};
  });
  const checks = list(data.checks, `${at} 的 checks`).map(item => {
    if (!item?.id || !item.run) throw Error(`${at} 的 checks 每项写成 {"id", "what": "检查什么", "run": "命令"}`);
    return {id: String(item.id), what: String(item.what || ''), run: String(item.run), ...(item.timeout ? {timeout: Number(item.timeout)} : {}), ...(item.slow ? {slow: true} : {})};
  });
  const word = key => String(data[key] || '').trim();
  const layers = layersOf(list(data.layers, `${at} 的 layers`));
  const arrange = word('arrange');
  if (arrange && !ARRANGE[arrange]) throw Error(`${at} 的 arrange 只能是 layers（分层）、flat（平铺）或 group（只归类）`);
  if (arrange === 'layers' && !layers.length) throw Error(`${at} 写了 arrange: layers，但没有写 layers`);
  if (layers.length && arrange && arrange !== 'layers') throw Error(`${at} 写了 layers 就是分层，不能同时写 arrange: ${arrange}`);
  const mode = word('mode');
  if (mode && !MODES[mode]) throw Error(`${at} 的 mode 只能是 strict（严格）、improve（只许变好）或 observe（只观察）；不写就跟上级`);
  const risk = word('risk');
  if (risk && !RISKS[risk]) throw Error(`${at} 的 risk 只能是 high（高风险）、medium（中风险）或 low（低风险）；不写就跟上级`);
  return {
    name: word('name') || path.posix.basename(id), summary: word('summary'), kind: word('kind'), layer: word('layer'), group: word('group'),
    public: list(data.public, `${at} 的 public`).map(String), dependsOn,
    checks, checkGap: word('checkGap'),
    // 只有“只归类”要写下来：有 layers 就是分层，都没有就是平铺。
    layers, arrange: arrange === 'group' ? 'group' : '', exports: list(data.exports, `${at} 的 exports`).map(String),
    template: templateOf(data.template, at), mode, risk,
  };
}

/** 子模块的模板：按它新建的子模块不用确认，只等过目。 */
function templateOf(data, at) {
  if (data === undefined || data === null) return null;
  if (typeof data !== 'object' || Array.isArray(data)) throw Error(`${at} 的 template 写成 {"what": "每个子模块是什么", "kind", "layer", "public": [], "uses": [], "checks": []}`);
  for (const key of Object.keys(data)) if (!['what', 'kind', 'layer', 'public', 'uses', 'checks'].includes(key)) throw Error(`${at} 的 template 有不认识的字段 ${key}`);
  const word = key => String(data[key] || '').trim();
  const template = {what: word('what'), kind: word('kind'), layer: word('layer'), public: list(data.public, `${at} 的 template.public`).map(String),
    uses: list(data.uses, `${at} 的 template.uses`).map(item => String(item).replace(/^\.\//, '').replace(/\/+$/, '')),
    checks: list(data.checks, `${at} 的 template.checks`).map(item => {
      if (!item?.id || !item.run) throw Error(`${at} 的 template.checks 每项写成 {"id", "what": "检查什么", "run": "命令"}`);
      return {id: String(item.id), what: String(item.what || ''), run: String(item.run), ...(item.timeout ? {timeout: Number(item.timeout)} : {}), ...(item.slow ? {slow: true} : {})};
    })};
  return template.what || template.kind || template.layer || template.public.length || template.uses.length || template.checks.length ? template : null;
}

/** 它的子模块之间是什么关系。 */
const arrangeOf = item => item.layers?.length ? 'layers' : item.arrange === 'group' ? 'group' : 'flat';

function scripts(folder, base = '') {
  const found = {};
  for (const entry of fs.readdirSync(path.join(folder, base), {withFileTypes: true})) {
    const name = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(found, scripts(folder, name));
    // 换行符不算改动：同一份脚本在不同电脑上检出的换行可能不同。
    else if (!FREE.has(name) && !name.endsWith('.tmp')) found[name] = sha(fs.readFileSync(path.join(folder, name), 'latin1').replaceAll('\r\n', '\n'));
  }
  return found;
}

/** 读一个模块的声明、知识和记录。digest 随 .cbim/ 里任何一份文件变化。 */
function readModule(root, id) {
  const folder = folderOf(root, id);
  const raw = readJson(path.join(folder, 'module.json')), data = normalize(id, raw);
  const names = fs.readdirSync(folder, {withFileTypes: true}).filter(entry => entry.isFile()).map(entry => entry.name).sort();
  return {
    id, ...data,
    // 旧格式留下的、目录之外的内容。只用来提醒把它们移进来，不决定文件归谁。
    outside: list(raw.files, `${id}/.cbim/module.json 的 files`).map(String),
    knowledge: parseKnowledge(readText(path.join(folder, 'KNOWLEDGE.md'))),
    notes: [...parseNotes(readText(path.join(folder, 'NOTES.md'))), ...parseNotes(readText(path.join(folder, 'DECISIONS.md')))],
    scripts: scripts(folder),
    digest: sha(...names.flatMap(name => [name, fs.readFileSync(path.join(folder, name))])),
  };
}

const declaration = item => Object.fromEntries(FIELDS.map(key => [key, item[key]]));
const filled = value => Array.isArray(value) || typeof value === 'string' ? value.length > 0 : Boolean(value);

/** 模块里算结构的全部内容。架构师确认的就是这一份。 */
function structure(item) {
  const knowledge = Object.fromEntries(Object.keys(SECTIONS).filter(key => item.knowledge?.[key]?.trim()).map(key => [key, item.knowledge[key].trim()]));
  for (const extra of item.knowledge?.extra || []) knowledge['+' + extra.title] = extra.body;
  return {...normalize(item.id, declaration(item)), knowledge, scripts: {...(item.scripts || {})}};
}

function knowledgeOf(body) {
  const knowledge = {};
  for (const [key, text] of Object.entries(body.knowledge || {})) {
    if (key.startsWith('+')) (knowledge.extra ||= []).push({title: key.slice(1), body: text}); else knowledge[key] = text;
  }
  return knowledge;
}

function writeModule(root, id, data, knowledge) {
  const record = normalize(id, data);
  const lean = Object.fromEntries(FIELDS.filter(key => filled(record[key])).map(key => [key, record[key]]));
  writeText(path.join(folderOf(root, id), 'module.json'), JSON.stringify(lean, null, 2) + '\n');
  if (knowledge) writeText(path.join(folderOf(root, id), 'KNOWLEDGE.md'), formatKnowledge(record.name, knowledge));
}

module.exports = { recordHistory, readHistory, historyTrouble, migrateHistory, SHORTCUTS, shortcutsFile, readShortcuts, FORMAT, SECTIONS, FIELDS, ARRANGE, MODES, RISKS, RISKIER, REQUIRE, required, architectsOf, governs, folderOf, findRoot, readProject, layersOf, readModule, writeModule, declaration, structure, knowledgeOf, tree, arrangeOf,
  addNote, parseNotes, parseKnowledge, readText, today };

},
"confirm/index.cjs": (module, exports, require) => {
// 谁是架构师、哪些结构经过确认、现在和确认版差在哪。不读工程内容，也不改模块文件。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { readJson, writeText, local, committed } = require('../files/index.cjs');
const { SECTIONS, ARRANGE, RISKS, RISKIER, today, tree, arrangeOf, architectsOf, governs } = require('../module/index.cjs');

// ---- 身份：私钥只在架构师自己的电脑上，工程里只有公钥。
// 用户目录下的 .cbim 已经被别的程序占用，密钥单独放。
const home = () => process.env.CBIM_HOME || path.join(os.homedir(), '.cbim-architect');
function identity() {
  try { return readJson(path.join(home(), 'identity.json')); } catch { return null; }
}
function createIdentity(name) {
  const held = identity();
  if (held) return held;
  const pair = crypto.generateKeyPairSync('ed25519');
  const person = {name: String(name || os.userInfo().username || '架构师'),
    publicKey: pair.publicKey.export({type: 'spki', format: 'der'}).toString('base64'),
    privateKey: pair.privateKey.export({type: 'pkcs8', format: 'der'}).toString('base64')};
  fs.mkdirSync(home(), {recursive: true});
  fs.writeFileSync(path.join(home(), 'identity.json'), JSON.stringify(person, null, 2) + '\n', {mode: 0o600});
  return person;
}

/** 是不是一把能用来验签的公钥。 */
function validKey(key) {
  try { return crypto.createPublicKey({key: Buffer.from(String(key), 'base64'), format: 'der', type: 'spki'}).asymmetricKeyType === 'ed25519'; } catch { return false; }
}

// 签的是内容本身，和字段顺序、排版无关。
const canonical = value => JSON.stringify(value, (key, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(name => [name, item[name]])) : item);
// known 是“只许变好”的起点：确认那一刻已有的问题。它和结构一起签，谁也不能事后往里加。
const payload = (id, body, known) => Buffer.from(canonical(['cbim', id, body, ...(known ? [known] : [])]));
function seal(person, id, body, known) {
  const key = crypto.createPrivateKey({key: Buffer.from(person.privateKey, 'base64'), format: 'der', type: 'pkcs8'});
  return {body, ...(known?.length ? {known} : {}), by: person.name, key: person.publicKey, at: today(),
    sig: crypto.sign(null, payload(id, body, known?.length ? known : undefined), key).toString('base64')};
}
/** 签名对得上，并且签的人管得到这一项：工程一级（id 为空）只认管整个工程的架构师，模块还认管这一支的。 */
function trusted(entry, id, people) {
  try {
    const person = people.find(one => one.key === entry.key);
    return Boolean(person) && governs(person, id || '.') && crypto.verify(null, payload(id, entry.body, entry.known),
      crypto.createPublicKey({key: Buffer.from(entry.key, 'base64'), format: 'der', type: 'spki'}), Buffer.from(entry.sig, 'base64'));
  } catch { return false; }
}

// ---- 确认版：整个工程一份，只有架构师写。
const confirmedFile = root => path.join(root, '.cbim/confirmed.json');
/** 版本管理里上一版的确认记录是谁的：先看远端的主干，没有就看最近一次提交。没用 git、还没提交过确认记录时返回 null。 */
function lastKnown(root) {
  for (const ref of ['origin/HEAD', 'HEAD']) {
    try {
      const data = JSON.parse(committed(root, ref, '.cbim/confirmed.json') || 'null'), people = architectsOf(data?.structure?.body?.architects);
      if (data?.structure && trusted(data.structure, '', people)) return {people};
    } catch { /* 那一版读不出来，看下一个。 */ }
  }
  return null;
}
/**
 * 这份确认记录是不是绕开了原来的架构师：记录不见了，或者工程结构不是上一版名单里的人签的。是就返回上一版的架构师。
 * 平时不问版本管理：同一个签名对照过一次就记在本机，只有签名变了或记录不见了才再查。
 */
function displaced(root, structure) {
  const file = local(root, 'anchor.json'), seen = readJson(file, {});
  if (structure ? seen.sig === structure.sig : seen.none) return null;
  const last = lastKnown(root);
  if (last && !(structure && last.people.some(one => one.key === structure.key && governs(one, '.')))) return last;
  try { writeText(file, JSON.stringify(structure ? {sig: structure.sig} : {none: true}) + '\n'); } catch { /* 记不下来就下次再查。 */ }
  return null;
}
/**
 * 读确认版，签名对不上架构师的条目不算数。
 * 确认记录可以被整个重写得自己对得上自己（换一份名单，再用新名单里的人重签），所以还要对照版本管理里的上一版：
 * 原来的架构师没有签过的不算数。不拦谁，只是全部变回“等确认”，摆在原来的架构师面前，不让它悄悄过去。
 */
function readConfirmed(root) {
  const data = readJson(confirmedFile(root), {});
  let people = [];
  try { people = architectsOf(data.structure?.body?.architects); } catch { /* 名单写坏了就谁也不认。 */ }
  const signed = Boolean(data.structure) && trusted(data.structure, '', people);
  const last = displaced(root, signed ? data.structure : null), sound = signed && !last;
  const modules = {}, invalid = [];
  for (const [id, entry] of Object.entries(data.modules || {})) {
    if (sound && trusted(entry, id, people)) modules[id] = entry; else invalid.push(id);
  }
  const lost = last ? {was: last.people.filter(one => governs(one, '.')).map(one => one.name), missing: !data.structure,
    by: signed ? people.find(one => one.key === data.structure.key)?.name || '名单外的人' : ''} : null;
  return {structure: sound ? data.structure : null, tampered: Boolean(data.structure) && !sound, modules, invalid,
    architects: sound ? people : last ? last.people : [], lost};
}
const RESTORE = '全部结构变回等确认，由原来的架构师重新确认；不是有意的，用版本管理还原 .cbim/confirmed.json 和 .cbim/project.json';
const lostText = lost => lost.missing ? `确认记录不见了：版本管理里上一版是 ${lost.was.join('、')} 确认的。${RESTORE}`
  : lost.by ? `确认记录换了签名人：现在是 ${lost.by} 签的，版本管理里上一版的架构师是 ${lost.was.join('、')}，没有签过这次更换。${RESTORE}`
  : `确认记录被改动过，签名对不上架构师（版本管理里上一版的架构师：${lost.was.join('、')}）。${RESTORE}`;
// 一个模块一行，版本管理里好比较、好合并。
function writeConfirmed(root, {structure, modules}) {
  const lines = Object.keys(modules).sort().map(id => `  ${JSON.stringify(id)}: ${JSON.stringify(modules[id])}`);
  writeText(confirmedFile(root), `{\n "format": 4,\n "structure": ${JSON.stringify(structure)},\n "modules": {\n${lines.join(',\n')}\n }\n}\n`);
}

/** 工程一级算结构的全部内容。 */
function projectStructure(project, debt) {
  return {name: project.name, summary: project.summary, layers: project.layers,
    architects: architectsOf(project.architects || []),
    roots: project.roots || [], ignore: project.ignore || [], loose: (project.loose || []).map(item => ({path: item.path, why: item.why})),
    resolvers: project.resolvers || [], debt: (debt || []).map(item => ({key: item.key, text: item.text || '', why: item.why || ''}))};
}

// ---- 提议的理由：过程记录，随仓库走，架构师在哪台电脑上都看得到；确认、驳回或不再等确认时清掉。
// 一条理由一个文件：两个人在各自的分支上同时提议，合并时碰不到同一个文件，用什么版本管理都不冲突。
const proposalsDir = root => path.join(root, '.cbim/proposals');
// 早先的两种放法照样读得到，下次写的时候搬过来：1.1.36 以前只存在本机；1.1.36 预览里短暂用过工程里的单个文件。
const oldProposals = root => [path.join(root, '.cbim/proposals.json'), local(root, 'proposals.json')];
const sameReason = item => `${item.id}\n${item.at || ''}\n${item.why}`;
const reasonFile = item => crypto.createHash('sha256').update(sameReason(item)).digest('hex').slice(0, 12) + '.json';
const isReason = item => Boolean(item) && typeof item.id === 'string' && typeof item.why === 'string';
const parsed = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
/** 全部理由，按写下的先后排。stored 和 old 是读得出来的文件；读不出来的不当它不存在，也不动它，留给人看。 */
function reasonStore(root) {
  const dir = proposalsDir(root), seen = new Set(), items = [], stored = [], old = [], unreadable = [];
  const take = item => { if (!isReason(item) || seen.has(sameReason(item))) return; seen.add(sameReason(item)); items.push(item); };
  let names = [];
  try { names = fs.readdirSync(dir).filter(name => name.endsWith('.json')).sort(); } catch { /* 还没有理由。 */ }
  for (const name of names) {
    try { const item = parsed(path.join(dir, name)); if (!isReason(item)) throw Error('不是一条理由'); stored.push(name); take(item); } catch { unreadable.push(`.cbim/proposals/${name}`); }
  }
  for (const file of oldProposals(root)) {
    if (!fs.existsSync(file)) continue;
    try { const list = parsed(file).items; if (!Array.isArray(list)) throw Error('不是理由清单'); old.push(file); list.forEach(take); } catch { unreadable.push(path.relative(root, file).replaceAll('\\', '/')); }
  }
  // 日期在前；同一天里按写下的次序，早先那两种放法没有次序号，排在前面。
  items.sort((a, b) => (a.at || '') < (b.at || '') ? -1 : (a.at || '') > (b.at || '') ? 1 : (a.seq || 0) - (b.seq || 0));
  return {items, stored, old, unreadable};
}
const proposals = root => reasonStore(root).items;
/** 读不出来的理由文件（相对工程根）。它们里面的理由架构师看不到，所以要说出来。 */
const unreadableProposals = root => reasonStore(root).unreadable;
function saveProposals(root, items) {
  const dir = proposalsDir(root), {stored, old} = reasonStore(root);
  const want = new Map(items.map((item, index) => [reasonFile(item), item.seq ? item : {...item, seq: index + 1}]));
  for (const [name, item] of want) if (!stored.includes(name)) writeText(path.join(dir, name), JSON.stringify(item, null, 1) + '\n');
  for (const name of stored) if (!want.has(name)) fs.rmSync(path.join(dir, name), {force: true});
  try { if (!fs.readdirSync(dir).length) fs.rmdirSync(dir); } catch { /* 目录本来就没有。 */ }
  for (const file of old) fs.rmSync(file, {force: true});
}
function propose(root, id, why, extra = {}) {
  if (!String(why || '').trim()) throw Error('结构改动要写 why：为什么要这样改。架构师靠它判断');
  saveProposals(root, [...proposals(root), {id, why: String(why).trim(), at: today(), seq: Date.now(), ...extra}]);
}
function settle(root, ids) {
  saveProposals(root, proposals(root).filter(item => !ids.includes(item.id)));
}
/** 只留还在等确认的那几项的理由：改回去了的、在别处确认过的，不留在工程里。返回清掉了几条。 */
function prune(root, ids) {
  const live = new Set(ids), {items, old} = reasonStore(root), kept = items.filter(item => live.has(item.id));
  if (kept.length !== items.length || old.length) saveProposals(root, kept);
  return items.length - kept.length;
}

// ---- 差异：把两份结构的不同说成架构师能直接判断的话。
const same = (a, b) => canonical(a) === canonical(b);
const short = (text, size = 90) => { const line = String(text).replace(/\s+/g, ' ').trim(); return line.length > size ? line.slice(0, size) + '…' : line; };
function lists(before, after, key, added, removed) {
  const keyOf = item => typeof item === 'string' ? item : item[key];
  const old = new Map(before.map(item => [keyOf(item), item])), now = new Map(after.map(item => [keyOf(item), item]));
  return [...[...now].filter(([name]) => !old.has(name)).map(([, item]) => added(item)),
    ...[...old].filter(([name]) => !now.has(name)).map(([, item]) => removed(item))].filter(Boolean);
}

/** 一级里层的变化。工程根和有子模块的模块用同一套说法。 */
function layerChanges(before, after, lead = '') {
  const items = [], named = id => after.find(layer => layer.id === id)?.name || id;
  const rule = layer => `「${layer.name}」${layer.summary ? layer.summary + '；' : ''}可以用 ${layer.uses.map(named).join('、') || '无'}${layer.within ? '' : '；同层之间不能互相用'}` +
    `${layer.free ? '；规则内的新依赖不用确认' : ''}${layer.observe ? '；只观察不拦' : ''}`;
  items.push(...lists(before, after, 'id', item => ({text: `${lead}新增层 ${rule(item)}`}), item => ({text: `${lead}去掉层「${item.name}」`})));
  for (const layer of after) {
    const old = before.find(item => item.id === layer.id);
    if (old && !same(old, layer)) items.push({text: `${lead}层的规则改为 ${rule(layer)}`});
  }
  const order = list => list.map(item => item.id).filter(id => before.some(item => item.id === id) && after.some(item => item.id === id)).join(' > ');
  if (order(before) !== order(after)) items.push({text: `${lead}层的上下顺序改为 ${after.map(item => item.name).join(' > ')}`});
  return items;
}

const templateText = template => [template.what, template.kind && `类别 ${template.kind}`, template.layer && `放在 ${template.layer} 层`,
  template.public.length && `公开面 ${template.public.join('、')}`, `可以依赖 ${template.uses.join('、') || '无'}`,
  template.checks.length && `lint ${template.checks.map(check => `${check.id}（${check.what}）`).join('、')}`].filter(Boolean).join('；');
// 确认版是旧格式写下的，没有说子模块的那几项。旧确认版里的 files（目录之外的内容）已经不算结构，比较时不看它。
const whole = body => ({layers: [], arrange: '', exports: [], template: null, mode: '', risk: '', ...body});
const riskText = risk => RISKS[risk] || '跟上级';

const modeText = mode => mode === 'improve' ? '只许变好（确认时已有的问题不拦，新的拦）' : mode === 'observe' ? '只观察（问题都列出来，都不拦）' : mode === 'strict' ? '严格' : '跟上级';
const scopeText = person => person.scope?.length ? `只管 ${person.scope.join('、')}` : '管整个工程';

/** 一个模块相对确认版的变化。rules 说明哪些新依赖在架构师定的规则之内。 */
function moduleChanges(before, after, rules = {}) {
  const layer = id => rules.layerName?.(id) || id || '未分层';
  const lint = check => `${check.id}：${check.what}（${check.run}${check.slow ? '，慢：平时不跑' : ''}）`;
  if (!after) return [{text: `删除模块「${before.name}」：${before.summary}`}];
  after = whole(after);
  if (!before) {
    return [{text: `一句话：${after.summary || '没有写'}`}, ...(rules.parent ? [{text: `上级：${rules.parent}`}] : []),
      ...(rules.layered === false && !after.layer ? (after.group ? [{text: `分组 ${after.group}`}] : []) : [{text: `层：${layer(after.layer)}${after.group ? `，分组 ${after.group}` : ''}`}]),
      ...after.dependsOn.map(item => ({text: `依赖 ${item.on}：${item.why || '没有写用途'}`})),
      {text: `公开面：${after.public.join('、') || '没有写'}`},
      ...after.checks.map(check => ({text: `lint ${lint(check)}`})), ...(after.checks.length ? (after.checkGap ? [{text: `lint 还要补的：${after.checkGap}`}] : []) : [{text: rules.inherited ? `lint 用上级模板的：${rules.inherited}` : `还没有 lint：${after.checkGap || '没有说明'}`}]),
      ...(after.layers.length ? [{text: `子模块分层：${after.layers.map(item => item.name).join(' > ')}`}, ...layerChanges([], after.layers, '子模块')] : after.arrange === 'group' ? [{text: '子模块只归类：不加规则，全部对外公开'}] : []),
      ...(after.exports.length ? [{text: `对外公开的子模块：${after.exports.join('、')}`}] : []),
      ...(after.template ? [{text: `子模块模板：${templateText(after.template)}`}] : []),
      ...(after.mode ? [{text: `管得多严：${modeText(after.mode)}`}] : []),
      ...(after.risk ? [{text: `风险等级：${riskText(after.risk)}`}] : []),
      ...Object.entries(after.knowledge).map(([key, text]) => ({text: `知识「${SECTIONS[key]?.title || key.slice(1)}」：${short(text)}`, after: text, section: SECTIONS[key]?.title || key.slice(1)}))];
  }
  before = whole(before);
  const items = [], word = (label, key, show = value => value || '空') => {
    if (before[key] !== after[key]) items.push({text: `${label}：${show(before[key])} → ${show(after[key])}`});
  };
  word('名称', 'name'); word('一句话职责', 'summary'); word('类别', 'kind'); word('层', 'layer', layer); word('分组', 'group');
  items.push(...lists(before.public, after.public, null, item => ({text: `公开面增加 ${item}`}), item => ({text: `公开面去掉 ${item}`})));
  items.push(...lists(before.dependsOn, after.dependsOn, 'on',
    item => ({text: `新增依赖 ${item.on}：${item.why || '没有写用途'}`, auto: Boolean(rules.allowed?.(item.on))}), item => ({text: `不再依赖 ${item.on}`, auto: true})));
  for (const item of after.dependsOn) {
    const old = before.dependsOn.find(entry => entry.on === item.on);
    if (old && old.why !== item.why) items.push({text: `依赖 ${item.on} 的用途改为：${item.why || '空'}`, auto: true});
  }
  items.push(...lists(before.checks, after.checks, 'id', item => ({text: `新增 lint ${lint(item)}`}), item => ({text: `去掉 lint ${lint(item)}`})));
  for (const check of after.checks) {
    const old = before.checks.find(entry => entry.id === check.id);
    if (!old || same(old, check)) continue;
    // 只在说明末尾接了一段时，只写接上的那一段：架构师不用把整段说明重读一遍去找哪里变了。
    const grew = old.what && check.what.length > old.what.length && check.what.startsWith(old.what) && same({...old, what: ''}, {...check, what: ''});
    items.push({text: grew ? `lint ${check.id} 的说明末尾加了：${check.what.slice(old.what.length).replace(/^[；;，,。、\s]+/, '')}` : `lint ${check.id} 改为：${check.what}（${check.run}${check.slow ? '，慢：平时不跑' : ''}）`});
  }
  // 子模块之间的关系、对外公开哪些、按什么模板新建，都由这个模块说了算。
  if (arrangeOf(before) !== arrangeOf(after)) items.push({text: `子模块之间的关系：${ARRANGE[arrangeOf(before)]} → ${ARRANGE[arrangeOf(after)]}`});
  items.push(...layerChanges(before.layers, after.layers, '子模块'));
  items.push(...lists(before.exports, after.exports, null, item => ({text: `对外公开子模块 ${item}`}), item => ({text: `不再对外公开子模块 ${item}`})));
  if (!same(before.template, after.template)) items.push({text: after.template ? `子模块模板${before.template ? '改为' : ''}：${templateText(after.template)}` : '去掉子模块模板'});
  if (before.mode !== after.mode) items.push({text: `管得多严：${modeText(before.mode)} → ${modeText(after.mode)}`});
  // 往低里改要架构师看清楚：确认以后，对它（和跟着它的子模块）的验收要求随之放宽。
  if (before.risk !== after.risk) items.push({text: `风险等级：${riskText(before.risk)} → ${riskText(after.risk)}`, ...(RISKIER[after.risk] < RISKIER[before.risk] ? {lower: true} : {})});
  if (before.checkGap !== after.checkGap) items.push({text: `${after.checks.length ? 'lint 还要补的' : '没有 lint 的说明'}改为：${after.checkGap || '空'}`});
  for (const key of new Set([...Object.keys(before.knowledge), ...Object.keys(after.knowledge)])) {
    const old = before.knowledge[key], now = after.knowledge[key], title = SECTIONS[key]?.title || key.slice(1);
    if (old === now) continue;
    // 只在末尾接了一段时，写接上的那一段：架构师看的是这次加了什么，不是原文的开头。
    const grew = old && now && now.startsWith(old.trimEnd()) ? now.slice(old.trimEnd().length).trim() : '';
    items.push({text: grew ? `「${title}」末尾加了：${short(grew, 160)}` : `${!old ? '写了' : !now ? '删掉了' : '改写了'}「${title}」${now ? '：' + short(now) : ''}`, before: old, after: now});
  }
  for (const name of new Set([...Object.keys(before.scripts), ...Object.keys(after.scripts)])) {
    const old = before.scripts[name], now = after.scripts[name];
    if (old !== now) items.push({text: `${!old ? '新增' : !now ? '删除' : '修改了'} lint 脚本 .cbim/${name}`});
  }
  return items;
}

function projectChanges(before, after) {
  if (!before) return [{text: '工程结构还没有经过架构师确认'}];
  const items = [];
  for (const [label, key] of [['工程名', 'name'], ['工程简介', 'summary']]) if (before[key] !== after[key]) items.push({text: `${label}：${before[key] || '空'} → ${after[key] || '空'}`});
  items.push(...layerChanges(before.layers, after.layers));
  items.push(...lists(before.architects, after.architects, 'key', item => ({text: `新增架构师 ${item.name}（${scopeText(item)}）`}), item => ({text: `去掉架构师 ${item.name}`})));
  for (const person of after.architects) {
    const old = before.architects.find(item => item.key === person.key);
    if (old && !same(old.scope || [], person.scope || [])) items.push({text: `架构师 ${person.name} 的范围：${scopeText(old)} → ${scopeText(person)}`});
  }
  items.push(...lists(before.roots, after.roots, null, item => ({text: `只看这些目录：增加 ${item}`}), item => ({text: `只看这些目录：去掉 ${item}`})));
  items.push(...lists(before.ignore, after.ignore, null, item => ({text: `不读取 ${item}`}), item => ({text: `恢复读取 ${item}`})));
  items.push(...lists(before.loose, after.loose, 'path', item => ({text: `不纳入 ${item.path}：${item.why}`}), item => ({text: `${item.path} 不再标为不纳入`})));
  items.push(...lists(before.resolvers, after.resolvers, 'name', item => ({text: `新增引用解析器 ${item.name}：${item.command}`}), item => ({text: `去掉引用解析器 ${item.name}`})));
  for (const item of after.resolvers) {
    const old = before.resolvers.find(entry => entry.name === item.name);
    if (old && !same(old, item)) items.push({text: `引用解析器 ${item.name} 改为：${item.command}`});
  }
  items.push(...lists(before.debt, after.debt, 'key', item => ({text: `接受结构债：${item.text || item.key}。${item.why}`}), item => ({text: `结构债已不存在：${item.text || item.key}`, auto: true})));
  return items;
}

/**
 * 现在和确认版的全部差异，一个模块一项，工程结构一项。
 * needs 为真的要架构师确认；全在规则之内的只等过目，不拦提交。
 */
function pending({project, debt, modules, confirmed, reasons = []}) {
  const units = [], top = confirmed.structure?.body.layers || project.layers, family = tree([...modules.keys()]);
  // 每一级的规则以确认版为准；上级本身还没确认过时，按它现在写的。
  const levelOf = id => id === '.' ? top : whole(confirmed.modules[id]?.body || modules.get(id)?.body || {}).layers;
  // 这一项谁能确认：工程一级只有管整个工程的架构师，模块还有管这一支的。
  const people = confirmed.structure ? confirmed.architects : architectsOf(project.architects || []);
  const add = (unit, items) => {
    if (!items.length) return;
    const own = reasons.filter(item => item.id === unit.id);
    units.push({...unit, items, who: people.filter(person => governs(person, unit.id)).map(person => person.name), needs: items.some(item => !item.auto), reasons: own.map(item => ({why: item.why, at: item.at, changed: item.changed || []})),
      replaces: [...new Set(own.flatMap(item => item.replaces || []))]});
  };
  const now = projectStructure(project, debt);
  add({id: '.', kind: 'project', change: confirmed.structure ? 'changed' : 'new', name: '工程结构'},
    confirmed.lost ? [{text: lostText(confirmed.lost)}] : confirmed.tampered ? [{text: '确认记录被改动过，签名对不上架构师'}] : projectChanges(confirmed.structure?.body, now));
  for (const [id, item] of modules) {
    const before = confirmed.modules[id]?.body, up = family.parent(id), level = levelOf(up), from = level.find(layer => layer.id === item.body.layer);
    const layerName = name => level.find(layer => layer.id === name)?.name || (up === '.' ? project.layers.find(layer => layer.id === name)?.name : '');
    const allowed = on => {
      const to = modules.get(on), where = to && family.meet(id, on);
      // 只认同一级里的兄弟：跨出上级的依赖受上级写明的范围管，不在这里放行。
      if (!from?.free || !to || !confirmed.modules[on] || where.top !== up || !where.b) return false;
      const other = modules.get(where.b).body.layer;
      return other === from.id ? from.within : from.uses.includes(other);
    };
    // 上级有架构师确认过的模板，这个子模块又没有超出模板：不用确认，只等过目。
    const template = up === '.' ? null : whole(confirmed.modules[up]?.body || {}).template, fits = template && conforms(template, item.body);
    const parent = up === '.' ? '' : `${up}「${modules.get(up).body.name}」`;
    const items = moduleChanges(before, item.body, {layerName, allowed, parent, layered: up === '.' ? undefined : level.length > 0, inherited: template?.checks.map(check => check.id).join('、')});
    add({id, kind: 'module', change: before ? 'changed' : 'new', name: item.body.name, ...(fits ? {template: up} : {})}, fits ? items.map(one => ({...one, auto: true})) : items);
  }
  for (const [id, entry] of Object.entries(confirmed.modules)) {
    if (!modules.has(id)) add({id, kind: 'module', change: 'removed', name: entry.body.name}, moduleChanges(entry.body, null));
  }
  // 被别的模块接替的（移动、合并、收回），和接替它的那一项一起看。
  for (const unit of units) {
    const gone = unit.replaces.filter(id => confirmed.modules[id] && !modules.has(id));
    if (gone.length) { unit.items.unshift(...gone.map(id => ({text: `接替 ${id}「${confirmed.modules[id].body.name}」：它不再单独是模块`}))); unit.needs = true; }
  }
  const replaced = new Set(units.flatMap(unit => unit.replaces));
  return units.filter(unit => !(unit.change === 'removed' && replaced.has(unit.id)));
}

/** 子模块有没有超出上级的模板：自己加 lint、加脚本、再往下分，或用了模板没列的模块，都算超出。 */
function conforms(template, body) {
  body = whole(body);
  const covered = on => template.uses.some(id => id === on || on.startsWith(id + '/'));
  return (!template.kind || !body.kind || body.kind === template.kind) && (!template.layer || body.layer === template.layer) &&
    (!template.public.length || same([...template.public].sort(), [...body.public].sort())) && body.dependsOn.every(item => covered(item.on)) &&
    !body.checks.length && !Object.keys(body.scripts || {}).length && !body.layers.length && !body.exports.length && !body.template && !body.arrange && !body.mode && !body.risk;
}

module.exports = { identity, createIdentity, validKey, seal, readConfirmed, writeConfirmed, projectStructure, moduleChanges, projectChanges, pending,
  proposals, unreadableProposals, propose, settle, prune, same, whole, conforms, templateText, modeText, riskText, scopeText };

},
"graph/index.cjs": (module, exports, require) => {
// 把声明和实际引用合成一张图，指出图上哪里不对、哪些结构还没经过确认。只读，不运行检查。
const path = require('node:path');
const os = require('node:os');
const { scan, matchesAny, readJson, shaOf } = require('../files/index.cjs');
const { readProject, readModule, structure, tree, arrangeOf, readHistory, SECTIONS, RISKS, RISKIER, REQUIRE, required } = require('../module/index.cjs');
const { readConfirmed, pending, proposals, unreadableProposals, whole } = require('../confirm/index.cjs');

/** 强连通分量。多于一个成员的就是环。 */
function components(ids, next) {
  const index = new Map(), low = new Map(), held = new Set(), stack = [], groups = [];
  for (const start of ids) {
    if (index.has(start)) continue;
    const work = [[start, 0]];
    while (work.length) {
      const frame = work.at(-1), [id] = frame;
      if (!frame[1]) { index.set(id, index.size); low.set(id, index.get(id)); stack.push(id); held.add(id); }
      const targets = next(id);
      if (frame[1] < targets.length) {
        const to = targets[frame[1]++];
        if (!index.has(to)) work.push([to, 0]);
        else if (held.has(to)) low.set(id, Math.min(low.get(id), index.get(to)));
        continue;
      }
      work.pop();
      if (work.length) low.set(work.at(-1)[0], Math.min(low.get(work.at(-1)[0]), low.get(id)));
      if (low.get(id) === index.get(id)) {
        const group = [];
        let item;
        do { item = stack.pop(); held.delete(item); group.push(item); } while (item !== id);
        groups.push(group.sort());
      }
    }
  }
  return groups;
}

// 一条具体的回路，指给人看比一组名字有用。
function loop(group, next) {
  const inside = new Set(group), start = group[0], from = new Map([[start, null]]), queue = [start];
  while (queue.length) {
    const id = queue.shift();
    for (const to of next(id)) {
      if (to === start) {
        const trail = [];
        for (let at = id; at !== null; at = from.get(at)) trail.unshift(at);
        return [...trail, start];
      }
      if (inside.has(to) && !from.has(to)) { from.set(to, id); queue.push(to); }
    }
  }
  return [...group, start];
}

function reach(start, next) {
  const seen = new Set(), queue = [...next(start)];
  while (queue.length) {
    const id = queue.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...next(id));
  }
  return seen;
}

// 生长提醒的线：只是提醒架构师看一眼，不拦任何事。一个模块自己的内容（有子模块的，是它的“其他”）超过上面这条，可以考虑拆；
// 一个模块连同子模块加起来还不到下面这条，却分了好几个子模块，可以考虑收回。
const STRICTER = {observe: 0, improve: 1, strict: 2};
const BIG = {files: 20000, lines: 200000}, SMALL = {files: 60, lines: 15000};
// 有子模块的模块只是容器，只有叶子模块有自己的文件。容器目录里没有分给子模块的内容，
// 一起算作一个虚拟的子模块“其他”：它没有自己的 .cbim/，复用上级的，知识、公开面和 lint 都跟上级的走。
// “其他”和别的子模块是兄弟：它用兄弟模块、兄弟模块用它，都是兄弟之间的依赖。上级这个容器从不依赖子模块。
const REST = '其他';
// 驳回新建模块时写进结构变迁的标题开头：以后再有人提同一个模块，靠它找回当时的理由。
const REJECTED = '驳回：新建 ';
/** 读不出来的记录文件不能悄悄跳过：结构图、检查和面板里都说出来。 */
const lostRecords = names => names.length ? [`这些记录文件读不出来，里面的内容没有算进去：${names.join('、')}。多半是手工改坏了，或合并时留下了冲突标记：改好它；确认不要了再删掉。`] : [];

/** 已接受的那几条里有没有这个问题。环变小了仍算同一条。 */
const among = (list, item) => list.find(entry => entry.key === item.key || (item.kind === 'cycle' && entry.key.startsWith('cycle:') &&
  item.ids.every(id => entry.key.slice(6).split('+').includes(id))));

/** full 为真时不信上次记下的目录清单，把每个文件都重看一遍（提交前、全部重跑时用）。 */
function load(root, {full = false} = {}) {
  const project = readProject(root);
  const source = scan(root, full ? {...project, full: true} : project);
  const modules = new Map(), issues = [];
  const issue = (kind, key, ids, text, fix) => issues.push({kind, key: `${kind}:${key}`, ids, text, fix});

  for (const {path: file} of source.files) {
    if (!file.endsWith('/.cbim/module.json')) continue;
    const id = file.slice(0, -'/.cbim/module.json'.length);
    try {
      const item = {...readModule(root, id), content: []};
      modules.set(id, Object.assign(item, {body: structure(item)}));
    } catch (error) {
      issue('broken', id, [id], error.message, '改正声明文件');
    }
  }

  // 归属只看目录：文件归最近的带 .cbim/ 的上级目录。模块不能拥有自己目录之外的内容，模块树才永远和文件树一致。
  const owners = new Map(), unclassified = [];
  const looseRules = project.loose.map(item => item.path);
  // 一个目录归谁只算一次：大工程里同一个目录下有成千上万个文件。
  const homes = new Map([['.', undefined]]);
  const homeOf = folder => {
    if (!homes.has(folder)) homes.set(folder, modules.has(folder) ? folder : homeOf(path.posix.dirname(folder)));
    return homes.get(folder);
  };
  for (const file of source.files) {
    if (file.path.startsWith('.cbim/') || file.path.includes('/.cbim/')) continue;
    const cut = file.path.lastIndexOf('/');
    const owner = homeOf(cut < 0 ? '.' : file.path.slice(0, cut));
    if (owner) {
      owners.set(file.path, owner);
      modules.get(owner).content.push(file);
    } else if (!matchesAny(looseRules, file.path)) unclassified.push(file.path);
  }
  const notes = /(?:^|\/)\.cbim\/(?:NOTES|DECISIONS)\.md$/;
  for (const item of modules.values()) item.contentDigest = shaOf(item.content.filter(file => !notes.test(file.path)).flatMap(file => [file.path, file.hash]));

  // 规则和结构债以架构师确认过的为准：执行方改了规则，在确认之前不算数。
  const confirmed = readConfirmed(root);
  const debt = readJson(path.join(root, '.cbim/debt.json'), {items: []}).items;
  const accepted = confirmed.structure ? confirmed.structure.body.debt : debt;

  // 模块是一棵树。每一级有自己的规则：工程根的层写在 project.json，模块的层写在它自己的声明里。
  const family = tree([...modules.keys()]);
  const levels = new Map();
  const rulesOf = id => {
    if (!levels.has(id)) {
      const now = id === '.' ? project.layers : modules.get(id)?.layers || [];
      const sealed = id === '.' ? confirmed.structure?.body.layers : whole(confirmed.modules[id]?.body || {}).layers;
      const rules = new Map(now.map(layer => [layer.id, layer]));
      for (const layer of sealed || []) rules.set(layer.id, layer);
      levels.set(id, rules);
    }
    return levels.get(id);
  };
  const rules = rulesOf('.');
  const named = id => id === '.' ? '工程' : `${id}「${modules.get(id).name}」`;
  /** 这个子模块在它上级那一级属于哪一层。 */
  const layerOf = id => rulesOf(family.parent(id)).get(modules.get(id)?.layer);
  /** 上级有没有把这个子模块对外公开。只归类的上级不设边界，没写就是全部公开。 */
  const exported = id => {
    const up = modules.get(family.parent(id));
    if (!up) return true;
    return up.exports.length ? matchesAny(up.exports, id.slice(up.id.length + 1)) : arrangeOf(up) === 'group';
  };
  /** 声明里写的 on 管不管得到 target：就是它，或者它是 target 的上级（且不是 user 自己的上级）。 */
  const covers = (on, target, user) => on === target || (target.startsWith(on + '/') && !(user === on || user.startsWith(on + '/')));
  for (const item of modules.values()) {
    const up = modules.get(family.parent(item.id));
    // 上级模板里的 lint，每个子模块都跑。
    item.inherited = (up?.template?.checks || []).filter(check => !item.checks.some(own => own.id === check.id)).map(check => ({...check, from: up.id}));
  }

  const edges = new Map();
  const edge = (from, to) => {
    const key = from + '\0' + to;
    if (!edges.has(key)) edges.set(key, {from, to, why: '', declared: false, refs: []});
    return edges.get(key);
  };
  for (const item of modules.values()) for (const dependency of item.dependsOn) {
    if (dependency.on === item.id) continue;
    // 上级只是容器，绝不依赖自己的子模块。它的“其他”用兄弟模块是兄弟之间的事，不写在上级的声明里。
    if (dependency.on.startsWith(item.id + '/')) {
      issue('downward', `${item.id}>${dependency.on}`, [item.id], `${item.id} 声明依赖自己的子模块 ${dependency.on}：上级只是容器，不能依赖子模块`,
        `删掉这条依赖。${item.id} 里没有分给子模块的内容（它的「${REST}」）用兄弟模块是兄弟之间的依赖，不用声明`);
      continue;
    }
    if (!modules.has(dependency.on)) {
      issue('unknown', `${item.id}>${dependency.on}`, [item.id], `${item.id} 声明依赖 ${dependency.on}，但没有这个模块`, '改成现有的模块，或删掉这条依赖');
      continue;
    }
    Object.assign(edge(item.id, dependency.on), {declared: true, why: dependency.why});
  }
  for (const reference of source.references) {
    // lint 脚本读了谁，也是这个模块的依赖。
    const from = owners.get(reference.from) || reference.from.match(/^(.+)\/\.cbim\//)?.[1], to = owners.get(reference.to);
    if (modules.has(from) && to && from !== to) edge(from, to).refs.push(reference);
  }
  // 声明依赖一个模块，就包括它公开出来的子模块：对方后来拆分，使用方的声明不用跟着改。
  for (const item of edges.values()) {
    // 一头在另一头里面时，说的是上级的“其他”和它的兄弟模块：from 是“其他”用兄弟，to 是兄弟用“其他”。记在上级的 id 上，是因为“其他”复用上级的 .cbim/。
    item.rest = item.to.startsWith(item.from + '/') ? 'from' : item.from.startsWith(item.to + '/') ? 'to' : '';
    if (item.declared) continue;
    // “其他”用兄弟模块是正常的，不用声明：它没有自己的声明，也不能写成上级依赖子模块。
    if (item.rest === 'from') { Object.assign(item, {declared: true, why: `「${REST}」用兄弟模块，兄弟之间的依赖，不用声明`}); continue; }
    const via = modules.get(item.from).dependsOn.find(one => modules.has(one.on) && covers(one.on, item.to, item.from));
    if (via) Object.assign(item, {declared: true, why: via.why, via: via.on});
  }
  /** 边的两头写成人读的名字：上级那一头说的是它的“其他”，不是上级这个容器。 */
  const ends = item => ({from: item.rest === 'from' ? `${item.from} 的「${REST}」` : item.from, to: item.rest === 'to' ? `${item.to} 的「${REST}」` : item.to});

  for (const item of edges.values()) {
    const place = item.refs[0] && `${item.refs[0].from}:${item.refs[0].line} → ${item.refs[0].to}`, name = ends(item);
    if (!item.declared) {
      issue('undeclared', `${item.from}>${item.to}`, [item.from, item.to], `${name.from} 用到了 ${name.to}，但没有声明（${place}）`,
        `确实需要就${item.rest === 'to' ? `在 ${item.from} 的 dependsOn 里写 ${item.to}（用的是它的「${REST}」）` : '声明依赖'}并写明用途（新依赖是结构改动，要说明理由），不需要就去掉引用`);
    } else if (!item.why) {
      issue('unexplained', `${item.from}>${item.to}`, [item.from, item.to], `${name.from} 依赖 ${name.to}，没有写用途`, '在 dependsOn 里补上 why');
    }
    const provider = modules.get(item.to), where = family.meet(item.from, item.to);
    item.level = where.top; item.a = where.a || where.top; item.b = where.b || where.top;
    // 层间规则在最近的共同上级那一级判断：看的是双方在那一级各自属于哪个子模块。
    const level = rulesOf(where.top), above = where.a && level.get(modules.get(where.a).layer), below = where.b && level.get(modules.get(where.b).layer);
    if (above && below && !(above === below ? above.within : above.uses.includes(below.id))) {
      item.violation = true;
      const inside = where.top === '.' ? '' : `在 ${named(where.top)}里，`;
      const side = (id, at, layer) => id === at ? `${id}（${layer.name}）` : `${id}（属于 ${at}，${layer.name}）`;
      issue('layer', `${item.from}>${item.to}`, [item.from, item.to],
        `${inside}${side(item.from, where.a, above)}不能依赖 ${side(item.to, where.b, below)}：${above === below ? `${above.name}里的模块不能互相依赖` : `${above.name}只能用 ${above.uses.map(id => level.get(id)?.name || id).join('、') || '无'}`}`,
        '层间规则由架构师定，不能绕。把需要的东西放到允许的层，或让上层把它传进来；规则本身要改就向架构师提出');
      if (above.observe) issues.at(-1).observe = true;
    }
    // 封装：共同上级以下，对方每一级都要被它的上级公开出来。
    const shut = where.down.slice(1).find(id => !exported(id));
    if (shut) {
      const keeper = family.parent(shut), open = family.children(keeper).filter(exported);
      issue('hidden', `${item.from}>${item.to}`, [item.from, item.to], `${name.from} 用到了 ${item.to}，但 ${named(keeper)}没有把${shut === item.to ? '它' : ` ${shut} `}对外公开`,
        `外面只能用 ${keeper} 公开出来的子模块：${open.join('、') || '现在一个也没有'}。确实需要就提议让 ${keeper} 公开它（改 ${keeper} 的 exports，要说明理由）`);
    }
    // 上限：依赖跨出哪一级上级，那一级上级就要写明它能用对方。
    const chain = family.chain(item.from), outer = chain.slice(chain.indexOf(where.a), -1).reverse()
      .find(id => !modules.get(id).dependsOn.some(one => covers(one.on, item.to, id)));
    if (where.a && outer) {
      const range = modules.get(outer).dependsOn.map(one => one.on).filter(on => !family.within(on, outer));
      issue('bound', `${item.from}>${item.to}`, [item.from, item.to], `${item.from} 依赖 ${item.to}，超出了上级 ${named(outer)}写明的范围（${range.join('、') || '它没有写可以用谁'}）`,
        `上级对外能用谁由架构师定。确实需要就提议给 ${outer} 加上这条依赖并写明理由，或改用范围之内的模块`);
    }
    for (const reference of item.refs) {
      const inner = path.posix.relative(item.to, reference.to);
      if (provider.public.length && !matchesAny(provider.public, inner) && !matchesAny(provider.public, reference.to)) {
        issue('internal', `${reference.from}>${reference.to}`, [item.from, item.to],
          `${reference.from}:${reference.line} 用到了 ${name.to} 的内部文件 ${reference.to}`,
          `只用 ${item.to} 的公开面：${provider.public.join('、')}。公开面不够用时提议扩充它`);
      }
    }
  }

  const ids = [...modules.keys()].sort();
  const out = new Map(ids.map(id => [id, []])), back = new Map(ids.map(id => [id, []]));
  for (const item of edges.values()) { out.get(item.from).push(item.to); back.get(item.to).push(item.from); }
  const next = id => out.get(id) || [], previous = id => back.get(id) || [];
  // 依赖只能单向，每一级各自看：把每个子模块连同它下面的全部看成一个整体，整体之间不能成环。
  const lifted = new Map();
  for (const item of edges.values()) {
    if (!lifted.has(item.level)) lifted.set(item.level, new Map());
    const here = lifted.get(item.level);
    if (!here.has(item.a)) here.set(item.a, new Set());
    here.get(item.a).add(item.b);
    if (!here.has(item.b)) here.set(item.b, new Set());
  }
  const looped = new Map();
  for (const [level, here] of lifted) {
    const step = id => [...(here.get(id) || [])];
    for (const group of components([...here.keys()].sort(), step)) {
      if (group.length < 2) continue;
      for (const id of group) looped.set(level + '\0' + id, group);
      const trail = loop(group, step);
      // 这一级自己出现在环里，说的是它的“其他”：没有分给子模块的那部分内容。
      issue('cycle', group.join('+'), group.filter(id => modules.has(id)), `${level === '.' ? '' : `在 ${named(level)}里，`}依赖成环：${trail.map(id => id === level ? `${id} 的「${REST}」` : id).join(' → ')}`,
        '依赖只能单向。把双方共用的部分拆成更底层的模块，或让上层把需要的东西传进来');
    }
  }
  // 每一级里的先后：只看兄弟之间的依赖，不依赖兄弟的是 0。没有分层的那一级按它来画。
  const ranks = new Map();
  for (const [level, here] of lifted) {
    const step = id => [...(here.get(id) || [])].filter(to => to !== level), rank = new Map(), parts = components([...here.keys()].filter(id => id !== level).sort(), step), part = new Map();
    for (const group of parts) for (const id of group) part.set(id, group);
    for (const group of parts) {
      const below = group.flatMap(step).filter(id => part.get(id) !== group).map(id => rank.get(id));
      for (const id of group) rank.set(id, below.length ? Math.max(...below) + 1 : 0);
    }
    ranks.set(level, rank);
  }
  // 深度：不依赖别人的是 0。环里的成员算同一级。用来安排检查的先后。
  const groups = components(ids, next), member = new Map(), depth = new Map();
  for (const group of groups) for (const id of group) member.set(id, group);
  for (const group of groups) {
    const below = group.flatMap(next).filter(id => member.get(id) !== group).map(id => depth.get(id));
    for (const id of group) depth.set(id, below.length ? Math.max(...below) + 1 : 0);
  }
  // 已经能经由别的模块到达的依赖，图上可以画淡。
  for (const item of edges.values()) {
    const ring = looped.get(item.level + '\0' + item.a);
    item.cycle = Boolean(ring) && ring === looped.get(item.level + '\0' + item.b);
    item.implied = next(item.from).some(id => id !== item.to && member.get(id) !== member.get(item.from) && reach(id, next).has(item.to));
  }

  for (const item of modules.values()) {
    if (!item.summary) issue('knowledge', item.id, [item.id], `${item.id} 没有一句话职责（summary）`, '写清它负责什么，图上靠这句话认它');
    // 旧格式留下的 files：那些内容已经不算它的了，要么移进来，要么另有归属。
    if (item.outside.length) issue('outside', item.id, [item.id], `${item.id} 的声明里还写着目录之外的内容（${item.outside.join('、')}）。模块只拥有自己目录里的内容，这一项已经不起作用`,
      `把这些内容移进 ${item.id} 的目录；确实属于别处的，单独建模块或用 loose 说明不纳入。然后删掉 ${item.id}/.cbim/module.json 里的 files（运行 init 升级会一并删掉）`);
    const up = family.parent(item.id), level = rulesOf(up);
    if (level.size && !level.has(item.layer)) {
      const where = up === '.' ? '' : `在 ${named(up)}里`;
      issue('unlayered', item.id, [item.id], item.layer ? `${item.id} 写的层 ${item.layer} ${where}不存在` : `${item.id}${where ? ' ' + where : ' '}还没有分层`,
        `从这些层里选：${[...level.values()].map(layer => `${layer.id}（${layer.name}）`).join('、')}`);
    }
  }

  // 风险等级，一支一支地定：没写就跟上级，最上面是未分级。和管得多严一样，往高里改马上生效，
  // 往低里改要等架构师确认：取确认版和现在写的两者里更高的，执行方不能给自己降级来躲开验收要求。
  const risks = new Map();
  const riskOf = id => {
    if (!risks.has(id)) {
      const chain = family.chain(id).reverse(), first = pick => chain.map(pick).find(Boolean) || '';
      const written = first(at => modules.get(at)?.risk);
      const sealed = chain.some(at => confirmed.modules[at]) ? first(at => confirmed.modules[at] && whole(confirmed.modules[at].body).risk) : written;
      risks.set(id, RISKIER[written] > RISKIER[sealed] ? written : sealed);
    }
    return risks.get(id);
  };
  // 确认版里的风险等级：往高里改还没确认时，比生效的那一档低。
  const sealedRisk = id => { const chain = family.chain(id).reverse(); return chain.map(at => confirmed.modules[at] && whole(confirmed.modules[at].body).risk).find(Boolean) || ''; };
  // 规格完整：按风险等级要写齐的意图、契约和验证。缺了就是验收缺口，和结构问题一样报、一样按管得多严放行。
  // 执行方写一次知识就能补上（补的内容是提议，等架构师确认），所以不会被卡住。
  // 「验证」里点名一个模块：按整个标识对上，前后不能紧挨着字母、数字或路径符号。
  const namesIn = (text, id) => new RegExp(`(^|[^\\w/.-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\w/.-])`).test(text);
  const gaps = new Map(), verifiers = new Map();
  for (const item of modules.values()) {
    const risk = riskOf(item.id), need = REQUIRE[risk];
    if (!need) continue;
    const container = family.children(item.id).length > 0, label = RISKS[risk], missing = [];
    // 中风险只要求被别的模块用到的写契约：没人用的页面和工具，承诺给谁看。
    const used = need.contract === 'used' && [...edges.values()].some(edge => edge.to === item.id && edge.rest !== 'to');
    const wanted = container ? need.container : [...required(risk), ...(used ? ['contract'] : [])];
    for (const key of Object.keys(SECTIONS).filter(key => wanted.includes(key))) if (!item.knowledge[key]?.trim()) missing.push(key);
    // 由别的模块从外面验证也算：直接用它的模块有 lint，并且它的「验证」一节点名写了那个模块。改它时那边的 lint 会跟着跑。
    const external = [...edges.values()].filter(edge => edge.to === item.id && edge.rest !== 'to' && modules.get(edge.from).checks.length + modules.get(edge.from).inherited.length > 0)
      .map(edge => edge.from).filter(from => namesIn(item.knowledge.verify || '', from));
    const lints = item.checks.length + item.inherited.length + external.length;
    if (!container && need.checks === 'real' && !lints) missing.push('checks');
    if (!container && need.checks === 'gap' && !lints && !item.checkGap) missing.push('checks');
    gaps.set(item.id, missing);
    verifiers.set(item.id, external);
    for (const key of missing) {
      const what = key === 'checks' ? (need.checks === 'real' ? '能自动跑的 lint（checkGap 只能说明还差什么，不能代替）' : ' lint，或用 checkGap 写清还差什么检查') : `「${SECTIONS[key].title}」`;
      const fix = key === 'checks' ? `写好检查脚本，用 change 的 update 带 checks 登记${need.checks === 'real' ? '。高风险模块必须有能自动跑的检查，测试最好由另一个会话只看契约来写；由直接用它的测试模块从外面验证的，在「验证」一节里点名那个模块' : '；暂时写不出来就用 checkGap 说明还差什么'}`
        : `用 change 的 update 写 knowledge.${key}：${SECTIONS[key].hint}。只写真实的约定，写不出来就说明还不清楚的地方，不要为了过检查编内容；这是结构改动，要写 why`;
      issue('spec', `${item.id}:${key}`, [item.id], `${item.id} 是${label}模块，还缺${what}`, fix);
    }
  }
  // 重建演练：在隔离的副本里只凭规格重写模块、跑同样的 lint。结果记成标题以“重建演练”开头的取舍记录，最近的一次在前。
  const drillOf = id => {
    const note = modules.get(id)?.notes.find(one => !one.lesson && /^重建演练/.test(one.title));
    return note ? {at: note.date, title: note.title, passed: !/没通过|未通过|失败/.test(note.title), why: note.why || ''} : null;
  };

  // 管得多严，一支一支地定：没写就跟上级，最上面默认严格。以确认版为准；
  // 还没确认过的新模块，只有它上下都没有确认过的模块时才按它自己写的，免得执行方用新建模块给确认过的地方松绑。
  const modes = new Map();
  const modeOf = id => {
    if (!modes.has(id)) {
      // 从自己往上找第一个写了管法的。往严里改马上生效；往松里改要等架构师确认，所以取确认版和现在写的两者里更严的。
      const chain = family.chain(id).reverse();
      const first = pick => chain.map(pick).find(Boolean) || 'strict';
      const written = first(at => modules.get(at)?.mode);
      const sealed = chain.some(at => confirmed.modules[at]) ? first(at => confirmed.modules[at] && whole(confirmed.modules[at].body).mode) : written;
      modes.set(id, STRICTER[written] > STRICTER[sealed] ? written : sealed);
    }
    return modes.get(id);
  };
  // “只许变好”的起点：架构师确认那一刻已有的问题，和结构一起签在确认版里。
  const baseline = Object.values(confirmed.modules).flatMap(entry => (entry.known || []).map(key => ({key})));
  // 这个模块的“只许变好”有没有被架构师确认过：从它往上第一个写了管法的模块，确认版里也写的是只许变好。
  const started = id => { const at = family.chain(id).reverse().find(one => modules.get(one)?.mode); const entry = at && confirmed.modules[at]; return Boolean(entry) && whole(entry.body).mode === 'improve'; };
  // 已接受的结构债不再拦，但一直显示。环变小了仍算同一笔债。只观察的不拦；只许变好的，起点以内的不拦。
  for (const item of issues) {
    const held = among(accepted, item);
    if (held) { item.debt = held.why || '接入前就有'; continue; }
    if (item.observe || layerOf(item.ids[0])?.observe) { item.debt = '这一层只观察，不拦'; continue; }
    // 环要每个成员都不是严格的才放过；别的问题看造成它的那个模块。
    const owners = (item.kind === 'cycle' ? item.ids : item.ids.slice(0, 1)).filter(id => modules.has(id));
    if (!owners.length || owners.some(id => modeOf(id) === 'strict')) continue;
    item.owners = owners;
    if (owners.every(id => modeOf(id) === 'observe')) item.debt = '只观察，不拦';
    else if (among(baseline, item)) Object.assign(item, {debt: '只许变好：确认时就有', ratchet: true});
    // 旧区域刚提高了风险等级：多出来的验收缺口和新接入时一样，从架构师确认这次提高时算起。
    else if (item.kind === 'spec' && modeOf(owners[0]) === 'improve' && RISKIER[riskOf(owners[0])] > RISKIER[sealedRisk(owners[0])]) Object.assign(item, {debt: '只许变好：风险等级刚提高，等架构师确认后从那时算起', ratchet: true});
    // 起点从架构师确认算起。确认之前先不拦，等确认时记下。
    else if (owners.some(id => modeOf(id) === 'improve' && (!confirmed.modules[id] || !started(id)))) Object.assign(item, {debt: '只许变好：等架构师确认后从那时算起', ratchet: true});
  }
  const units = pending({project, debt, modules, confirmed, reasons: proposals(root)});
  // 架构师只看等确认的这几行来判断，所以两件事直接标在这一项上，不靠他自己去对：
  // 新加的依赖本身违反结构规则的；以前提议过同一个新模块、被驳回的（带当时的理由）。
  const past = units.some(unit => unit.change === 'new') ? readHistory(root).filter(note => note.title.startsWith(REJECTED)) : [];
  for (const unit of units) {
    if (unit.kind !== 'module' || !modules.has(unit.id)) continue;
    const sealed = new Set((whole(confirmed.modules[unit.id]?.body || {}).dependsOn || []).map(one => one.on));
    const added = new Set(modules.get(unit.id).dependsOn.map(one => one.on).filter(on => !sealed.has(on)));
    const breaks = issues.filter(issue => ['layer', 'hidden', 'bound'].includes(issue.kind) && issue.ids[0] === unit.id && added.has(issue.ids[1])).map(issue => issue.text);
    if (breaks.length) unit.breaks = breaks;
    const before = unit.change === 'new' ? past.filter(note => note.title.slice(REJECTED.length).split(/[「\s]/)[0] === unit.id) : [];
    if (before.length) unit.rejected = before.map(note => ({at: note.date, why: note.why || ''}));
  }
  // 体量：自己的文件（有子模块的，就是它的“其他”），和连同子模块在内的全部。拆不拆看这个。
  const weight = new Map();
  const weigh = id => {
    if (!weight.has(id)) {
      const content = id === '.' ? [] : modules.get(id).content;
      const own = {files: content.length, bytes: content.reduce((sum, one) => sum + (one.size || 0), 0), lines: content.reduce((sum, one) => sum + (one.lines || 0), 0)};
      const total = family.children(id).map(weigh).reduce((sum, one) => ({files: sum.files + one.files, bytes: sum.bytes + one.bytes, lines: sum.lines + one.lines}), own);
      weight.set(id, {own, files: total.files, bytes: total.bytes, lines: total.lines});
    }
    return weight.get(id);
  };
  /** 容器模块的“其他”：没有分给子模块的内容有多少。叶子模块、内容都分下去了的容器没有。 */
  const rest = id => { const own = modules.has(id) && family.children(id).length ? weigh(id).own : null; return own?.files ? {up: id, name: REST, ...own} : null; };
  // 生长提醒：哪里大到可以考虑拆，哪里分得太细可以考虑收回。只提醒，拆不拆、收不收由架构师定。
  const signals = [];
  for (const item of modules.values()) {
    const size = weigh(item.id), kids = family.children(item.id);
    if (size.own.files > BIG.files || size.own.lines > BIG.lines) signals.push({kind: 'split', id: item.id, name: item.name, files: size.own.files, lines: size.own.lines, ...(kids.length ? {rest: true} : {})});
    else if (kids.length > 1 && !item.template && size.files <= SMALL.files && size.lines <= SMALL.lines) signals.push({kind: 'fold', id: item.id, name: item.name, files: size.files, lines: size.lines, kids: kids.length});
  }
  return {root, project, modules, owners, unclassified, edges: [...edges.values()], issues, debt, depth, next, previous, confirmed, rules,
    family, rulesOf, layerOf, exported, weigh, rest, ends, modeOf, started, riskOf, sealedRisk, gaps: id => gaps.get(id) || [], verifiers: id => verifiers.get(id) || [], drillOf, signals, references: source.references, rank: id => ranks.get(family.parent(id))?.get(id) || 0, arrange: id => id === '.' ? (rules.size ? 'layers' : 'flat') : rulesOf(id).size ? 'layers' : arrangeOf(modules.get(id)),
    pending: units, files: source.files, others: source.others || [], scoped: Boolean(source.scoped), problems: [...source.problems, ...lostRecords(unreadableProposals(root))], heavy: source.heavy,
    upstream: id => reach(id, next), downstream: id => reach(id, previous)};
}

/**
 * 体检：一个目录下面各部分有多大、互相引用多少、哪里成环、从哪里切最省事。
 * 只说事实，不看模块声明，也不写任何东西；还没接入的工程也能用（这时 project 给出要读哪些目录，store 把缓存指到工程外）。
 */
function survey(root, {dir = '', project, store} = {}) {
  const started = Date.now(), base = String(dir || '').replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '').replace(/^\.$/, '');
  let source, owners = null, modules = null;
  // 没接入的工程体检时，缓存放到工程外面，不往工程里写任何东西。
  if (project) source = scan(root, project, store || path.join(os.tmpdir(), 'cbim-survey', shaOf([path.resolve(root)]) + '.json'));
  else { const graph = load(root); source = {files: graph.files, references: graph.references, heavy: graph.heavy}; owners = graph.owners; modules = graph.modules; }
  const prefix = base ? base + '/' : '';
  // 直接放在这个目录里的文件算一块，名字是空的。
  const partOf = file => { if (!file.startsWith(prefix)) return null; const rest = file.slice(prefix.length), cut = rest.indexOf('/'); return cut < 0 ? '' : rest.slice(0, cut); };
  const parts = new Map(), total = {files: 0, bytes: 0, lines: 0};
  for (const item of source.files) {
    const name = partOf(item.path);
    // 引擎给每个文件配的 .meta 不算数，不然个数翻倍。
    if (name === null || /(?:^|\/)\.cbim\//.test(item.path) || item.path.endsWith('.meta')) continue;
    if (!parts.has(name)) parts.set(name, {name, files: 0, bytes: 0, lines: 0, kinds: new Map(), loose: 0, owners: new Set()});
    const part = parts.get(name), kind = (item.path.match(/\.([A-Za-z0-9]+)$/)?.[1] || '无后缀').toLowerCase();
    part.files++; part.bytes += item.size || 0; part.lines += item.lines || 0;
    part.kinds.set(kind, (part.kinds.get(kind) || 0) + 1);
    total.files++; total.bytes += item.size || 0; total.lines += item.lines || 0;
    if (owners) { const owner = owners.get(item.path); if (owner) part.owners.add(owner); else part.loose++; }
  }
  if (!parts.size) throw Error(`${base || '工程'}里没有读到文件。目录写相对工程根的路径；大工程先看 roots 和 ignore 有没有把它挡掉`);
  // 块和块之间的引用。.meta 上的引用算在它所属的资产头上，所以不单独去掉。
  const pairs = new Map(), outside = {uses: new Map(), usedBy: new Map()};
  const top = file => file.split('/').slice(0, Math.max(1, base ? base.split('/').length : 1)).join('/');
  for (const ref of source.references) {
    const a = partOf(ref.from), b = partOf(ref.to);
    if (a === null && b === null) continue;
    if (a === null) { outside.usedBy.set(top(ref.from), (outside.usedBy.get(top(ref.from)) || 0) + 1); continue; }
    if (b === null) { outside.uses.set(top(ref.to), (outside.uses.get(top(ref.to)) || 0) + 1); continue; }
    if (a === b || !parts.has(a) || !parts.has(b)) continue;
    const key = a + '\0' + b;
    if (!pairs.has(key)) pairs.set(key, {from: a, to: b, count: 0, samples: []});
    const pair = pairs.get(key);
    pair.count++;
    if (pair.samples.length < 3) pair.samples.push(`${ref.from}:${ref.line} → ${ref.to}`);
  }
  const names = [...parts.keys()], out = new Map(names.map(name => [name, new Map()])), back = new Map(names.map(name => [name, new Map()]));
  for (const pair of pairs.values()) { out.get(pair.from).set(pair.to, pair.count); back.get(pair.to).set(pair.from, pair.count); }
  const loops = components(names.slice().sort(), name => [...out.get(name).keys()]).filter(group => group.length > 1);
  // 排一个上下顺序，让“下面的用上面的”这种反着的引用最少：每次把“用别人多、被别人用得少”的放到最上面。
  // 不用别人的放最下面，没人用的放最上面，其余的每次挑“用别人多、被别人用得少”的往上放。
  const left = new Set(names), head = [], tail = [];
  const sum = (map, alive) => [...map].reduce((count, [name, value]) => count + (alive.has(name) ? value : 0), 0);
  while (left.size) {
    let best = null, score = -Infinity, place = head;
    for (const name of [...left].sort()) {
      const uses = sum(out.get(name), left), used = sum(back.get(name), left);
      if (!uses) { best = name; place = tail; break; }
      const value = used ? uses - used : Infinity;
      if (value > score) { best = name; score = value; }
    }
    left.delete(best); place.push(best);
  }
  const order = [...head, ...tail.reverse()];
  const rank = new Map(order.map((name, index) => [name, index]));
  const wrong = [...pairs.values()].filter(pair => rank.get(pair.from) > rank.get(pair.to)).sort((a, b) => a.count - b.count);
  const quiet = name => !out.get(name).size && !back.get(name).size;
  return {dir: base, seconds: Math.round((Date.now() - started) / 100) / 10, total, adopted: Boolean(owners),
    parts: [...parts.values()].map(part => ({name: part.name, files: part.files, bytes: part.bytes, lines: part.lines,
      kinds: [...part.kinds].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([kind, count]) => ({kind, count})),
      uses: sum(out.get(part.name), new Set(names)), usedBy: sum(back.get(part.name), new Set(names)),
      ...(owners ? {loose: part.loose, owners: [...part.owners].sort().slice(0, 4), more: Math.max(0, part.owners.size - 4)} : {})})).sort((a, b) => b.files - a.files),
    pairs: [...pairs.values()].sort((a, b) => b.count - a.count), loops, order, wrong,
    heavy: Boolean(source.heavy),
    alone: names.filter(quiet).sort(), bottom: names.filter(name => !quiet(name) && !out.get(name).size).sort(), top: names.filter(name => !quiet(name) && !back.get(name).size).sort(),
    outside: {uses: [...outside.uses].sort((a, b) => b[1] - a[1]), usedBy: [...outside.usedBy].sort((a, b) => b[1] - a[1])},
    sharp: source.files.some(item => item.path.startsWith(prefix) && item.path.endsWith('.cs')), isModule: Boolean(modules?.has(base))};
}

module.exports = { lostRecords, load, survey, among, BIG, SMALL, REST };

},
"review/index.cjs": (module, exports, require) => {
// 增量验收：改了哪些模块，就跑它们和下游的 lint，并核对结构有没有问题、有没有等架构师确认的改动。
const path = require('node:path');
const { spawn } = require('node:child_process');
const { load, lostRecords } = require('../graph/index.cjs');
const { structure, historyTrouble } = require('../module/index.cjs');
const { readJson, writeText, sha, local } = require('../files/index.cjs');

const held = file => { try { return readJson(file, {}); } catch { return {}; } };
// 失败的清单开头通常是总数和前几条，结尾是汇总：两头都留，中间省略。
const HEAD = 1400, TAIL = 600;
const clip = text => text.length > HEAD + TAIL + 200 ? `${text.slice(0, HEAD)}\n…（中间省略 ${text.length - HEAD - TAIL} 字）…\n${text.slice(-TAIL)}` : text;
const logFile = (root, id, check) => local(root, `lint/${(id || 'root').replace(/[\\/]/g, '_')}.${check}.txt`);

// 模块自己的 lint，加上上级模板要求每个子模块都跑的。
const checksOf = item => [...item.checks, ...(item.inherited || [])];

function run(root, item, check, changed) {
  return new Promise(done => {
    let first = '', rest = '', timer;
    const started = Date.now();
    const child = spawn(check.run, {cwd: path.join(root, check.from || item.id), shell: true, windowsHide: true, detached: process.platform !== 'win32',
      env: {...process.env, CBIM_ROOT: root, CBIM_MODULE: item.id, CBIM_CHANGED: JSON.stringify(changed)}, stdio: ['ignore', 'pipe', 'pipe']});
    const finish = (ok, note) => {
      clearTimeout(timer);
      const whole = [note, first + (rest ? '\n…\n' + rest : '')].filter(Boolean).join('\n').trim();
      let output = clip(whole);
      // 省略过的失败输出把全文存下来，执行方不用为了看全而重跑一遍。
      if (!ok && output !== whole) {
        const file = logFile(root, item.id, check.id);
        try { writeText(file, whole + '\n'); output += `\n完整输出在 ${path.relative(root, file).replaceAll('\\', '/')}`; } catch { /* 只读工程没有地方存，照常给出省略后的输出。 */ }
      }
      // 通过的 lint 想提醒执行方时，输出以“提示：”或“注意：”开头的行。
      const hints = ok ? whole.split('\n').map(line => line.trim()).filter(line => /^(提示|注意)[:：]/.test(line)).slice(0, 5) : [];
      done({id: check.id, what: check.what, ok, seconds: Math.round((Date.now() - started) / 100) / 10, output, ...(hints.length ? {hints} : {})});
    };
    const collect = data => { if (first.length < 60000) first += data; else rest = (rest + data).slice(-20000); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', error => finish(false, error.message));
    child.on('close', code => finish(code === 0, code === 0 ? '' : `退出码 ${code}`));
    const limit = check.timeout || 120;
    timer = setTimeout(() => {
      // 命令经由 shell 启动，只结束 shell 会留下真正的检查进程。
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {windowsHide: true});
      else try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      finish(false, `超过 ${limit} 秒没有结束`);
    }, limit * 1000);
  });
}

// 一次检查的结果在自身和全部上游都没变时仍然有效。
function inputs(graph, item) {
  const ids = [...new Set([item.id, ...(item.inherited || []).map(check => check.from), ...[...graph.upstream(item.id)].sort()])];
  return sha(...ids.flatMap(id => { const one = graph.modules.get(id); return [id, one.contentDigest, sha(JSON.stringify(structure(one)))]; }));
}

function results(graph) {
  const store = held(local(graph.root, 'checks.json')), found = {};
  for (const item of graph.modules.values()) {
    const last = store[item.id];
    found[item.id] = checksOf(item).map(check => {
      const result = last?.results.find(entry => entry.id === check.id);
      return {id: check.id, what: check.what, run: check.run, ok: result ? result.ok : null, output: result?.output || '',
        at: last?.at || '', stale: Boolean(result) && last.inputs !== inputs(graph, item)};
    });
  }
  return found;
}

/**
 * 运行给定模块的 lint。内容和结构没变时，上次通过的那几条沿用结果；force 时全部重跑。
 * 标了 slow 的只在 slow 为真时跑：平时干活不等它，提交前和显式要求时才跑。
 */
async function lint(graph, ids, {force = false, slow = false, changed = []} = {}) {
  const file = local(graph.root, 'checks.json');
  const reports = [];
  for (const id of ids) {
    const item = graph.modules.get(id);
    if (!item || !checksOf(item).length) continue;
    const stamp = inputs(graph, item), last = held(file)[id];
    // 内容或结构变了，旧结果全部作废。
    const valid = last?.inputs === stamp ? last.results : [];
    const wanted = checksOf(item).filter(check => slow || !check.slow), skipped = checksOf(item).filter(check => !slow && check.slow).map(check => check.id);
    const need = wanted.filter(check => force || !valid.find(result => result.id === check.id)?.ok);
    const outcome = [];
    for (const check of need) outcome.push(await run(graph.root, item, check, changed));
    const kept = valid.filter(result => checksOf(item).some(check => check.id === result.id) && !outcome.some(one => one.id === result.id));
    if (need.length || !last || last.inputs !== stamp) writeText(file, JSON.stringify({...held(file), [id]: {inputs: stamp, at: need.length ? new Date().toISOString() : last?.at || '', results: [...kept, ...outcome]}}));
    if (!wanted.length) { reports.push({module: id, cached: true, results: [], ran: [], skipped}); continue; }
    reports.push({module: id, cached: !need.length, results: wanted.map(check => outcome.find(one => one.id === check.id) || valid.find(result => result.id === check.id)),
      ran: outcome.map(one => ({id: one.id, seconds: one.seconds})), skipped});
  }
  return reports;
}

const failures = reports => reports.flatMap(report => report.results.filter(result => !result.ok)
  .map(result => ({module: report.module, ...result})));

/**
 * 按需检查：默认查从上次通过以来有变化的模块和它们的下游。
 * ok 说的是能不能继续干活；gate 说的是能不能提交：还有结构改动等架构师确认时不能。
 */
async function check(root, {ids, all = false, slow = false, own = false} = {}) {
  // 全部重跑和提交前，把每个文件都重看一遍，不信上次记下的目录清单。
  const graph = load(root, {full: all || slow});
  for (const id of ids || []) if (!graph.modules.has(id)) throw Error(`没有模块 ${id}`);
  let chosen = [...graph.modules.keys()];
  // own：只看点名的这几个，不带下游。用来回答“我自己的模块过没过”。
  if (ids?.length) chosen = [...new Set(ids.flatMap(id => own ? [id] : [id, ...graph.downstream(id)]))];
  chosen.sort((a, b) => graph.depth.get(a) - graph.depth.get(b));
  const reports = await lint(graph, chosen, {force: all, slow: slow || all});
  // 指定了模块时，只有碰到这些模块的结构问题算在结果里，别处的另外数。
  const open = graph.issues.filter(issue => !issue.debt), inside = new Set(chosen);
  const blocking = ids?.length ? open.filter(issue => own ? inside.has(issue.ids[0]) : issue.ids.some(id => inside.has(id))) : open, failed = failures(reports);
  const ok = !failed.length && !blocking.length;
  return {ok, gate: ok && !open.length && !graph.pending.some(unit => unit.needs), failed, issues: blocking, elsewhere: open.length - blocking.length, scope: ids?.length ? chosen : null, asked: ids?.length ? [...new Set(ids)] : null,
    hints: reports.flatMap(report => report.results.filter(result => result.ok && result.hints?.length).map(result => ({module: report.module, id: result.id, lines: result.hints}))),
    lints: reports.filter(report => report.results.some(result => !result.ok)).map(report => ({module: report.module,
      bad: report.results.filter(result => !result.ok).map(result => result.id), good: report.results.filter(result => result.ok).map(result => result.id)})),
    runs: reports.filter(report => report.ran.length).map(report => ({module: report.module, checks: report.ran})),
    skipped: reports.filter(report => report.skipped.length).map(report => ({module: report.module, ids: report.skipped})), debt: graph.issues.length - blocking.length - (open.length - blocking.length),
    eased: graph.issues.filter(issue => issue.debt && issue.owners).length, signals: graph.signals.filter(signal => !ids?.length || inside.has(signal.id)),
    pending: graph.pending, architects: graph.confirmed.architects.map(person => person.name),
    // 声明文件读不出来的模块（不管这次查的是哪几个）：它们的改动这时不在 pending 里。
    unreadable: graph.issues.filter(issue => issue.kind === 'broken').flatMap(issue => issue.ids),
    ran: reports.filter(report => !report.cached).map(report => report.module),
    reused: reports.filter(report => report.cached && report.results.length).map(report => report.module),
    // 历史记录一条一个文件，会越攒越多，所以只在检查时把每个文件都读一遍。
    withoutChecks: chosen.filter(id => !checksOf(graph.modules.get(id)).length), problems: [...graph.problems, ...lostRecords(historyTrouble(root))],
    // 大工程刚接入、没归模块的文件成千上万时不逐个催。
    unclassified: graph.unclassified.length > CROWD ? [] : graph.unclassified};
}

const turnFile = (root, session) => local(root, `turns/${sha(session)}.json`);
// 大工程刚接入时，没归到模块的文件有几十万个：不逐个记，这一轮也就不催“新文件不属于任何模块”。
const CROWD = 20000;
const stateOf = graph => ({
  modules: Object.fromEntries([...graph.modules.values()].map(item => [item.id, [item.contentDigest, sha(JSON.stringify(structure(item)))]])),
  issues: graph.issues.map(issue => issue.key), ...(graph.unclassified.length > CROWD ? {unclassified: [], crowd: true} : {unclassified: graph.unclassified}),
});

/** 一轮开始：记下起点。上一轮留下的问题还没解决时沿用原来的起点。 */
function begin(root, session) {
  const file = turnFile(root, session);
  if (held(file).open) return;
  writeText(file, JSON.stringify(stateOf(load(root))));
}

/** 一轮结束：返回要求继续处理的说明，没有要处理的返回 null。同一份问题只要求一次。 */
async function end(root, session) {
  const file = turnFile(root, session), start = held(file), graph = load(root);
  if (!start.modules) { writeText(file, JSON.stringify(stateOf(graph))); return null; }
  const changed = [...graph.modules.values()].filter(item => {
    const before = start.modules[item.id];
    return !before || before[0] !== item.contentDigest || before[1] !== sha(JSON.stringify(structure(item)));
  });
  const affected = [...new Set(changed.flatMap(item => [item.id, ...graph.downstream(item.id)]))]
    .sort((a, b) => graph.depth.get(a) - graph.depth.get(b));
  const failed = failures(await lint(graph, affected));
  const issues = graph.issues.filter(issue => !issue.debt && !start.issues.includes(issue.key));
  const known = new Set(start.unclassified);
  const loose = start.crowd || graph.unclassified.length > CROWD ? [] : graph.unclassified.filter(name => !known.has(name));
  // 这一轮动了结构却没说为什么的，架构师没法判断。
  const silent = graph.pending.filter(unit => unit.needs && !unit.reasons.length && (unit.kind === 'project' ? false : changed.some(item => item.id === unit.id)));

  const parts = [];
  if (issues.length) parts.push('结构：\n' + issues.map(issue => `- ${issue.text}。${issue.fix}。`).join('\n'));
  if (failed.length) parts.push('lint 没通过：\n' + failed.map(item => `- ${item.module} / ${item.id} ${item.what}\n${item.output}`).join('\n'));
  if (loose.length) {
    parts.push(`新文件不属于任何模块：${loose.slice(0, 12).join('、')}${loose.length > 12 ? ` 等 ${loose.length} 个` : ''}\n` +
      '放进职责对得上的现有模块；现有模块都装不下时提议新建一个，并说明理由。');
  }
  if (silent.length) {
    parts.push(`这些模块的结构改了，但没有写理由：${silent.map(unit => unit.id).join('、')}\n` +
      '用 change 的 update 带上 why 说明为什么要这样改。结构由架构师确认，你只负责把理由讲清楚。');
  }
  if (!parts.length) { writeText(file, JSON.stringify(stateOf(graph))); return null; }
  const signature = sha(...parts);
  const repeated = start.signature === signature;
  writeText(file, JSON.stringify({...start, open: true, signature}));
  return repeated ? null : `CBIM 检查出需要处理的问题，处理后结束本轮会自动复检。\n\n${parts.join('\n\n')}`;
}

module.exports = { check, begin, end, results };

},
"change/index.cjs": (module, exports, require) => {
// 结构图的全部写操作。执行方写下的是提议；确认和驳回由架构师做，这里只负责落盘。
const fs = require('node:fs');
const path = require('node:path');
const { load, among } = require('../graph/index.cjs');
const { writeText, local } = require('../files/index.cjs');
const { SHORTCUTS, shortcutsFile, readShortcuts, SECTIONS, FIELDS, RISKS, RISKIER, REQUIRE, required, folderOf, readProject, layersOf, writeModule, declaration, knowledgeOf, addNote, recordHistory, parseKnowledge, tree, governs } = require('../module/index.cjs');
const { identity, createIdentity, validKey, seal, writeConfirmed, projectStructure, proposals, propose, settle, prune, same, scopeText } = require('../confirm/index.cjs');

const projectFile = root => path.join(root, '.cbim/project.json');
const debtFile = root => path.join(root, '.cbim/debt.json');
const saveProject = (root, project) => writeText(projectFile(root), JSON.stringify(project, null, 2) + '\n');

function locked(root, work) {
  const lock = local(root, 'lock');
  fs.mkdirSync(path.dirname(lock), {recursive: true});
  for (let tries = 0; ; tries++) {
    try { fs.mkdirSync(lock); break; } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let age = 0;
      try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch { continue; }
      if (age > 60000) { fs.rmSync(lock, {recursive: true, force: true}); continue; }
      if (tries > 100) throw Error('另一个任务正在修改结构图，稍后再试');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try { return work(); } finally { fs.rmSync(lock, {recursive: true, force: true}); }
}

// 只看 .cbim/ 里的文件，内容文件从不由这里改动。ids 是要看的模块。
function knowledgeFiles(root, ids) {
  const held = new Map();
  const visit = folder => {
    for (const entry of fs.readdirSync(folder, {withFileTypes: true})) {
      const file = path.join(folder, entry.name);
      if (!entry.isDirectory()) held.set(file, fs.readFileSync(file));
      else if (entry.name !== 'local') visit(file);
    }
  };
  for (const item of [path.join(root, '.cbim'), ...new Set(ids.map(id => folderOf(root, id)))]) if (fs.existsSync(item)) visit(item);
  return held;
}

// 一次写多条时，上一条写完后读到的图就是下一条的起点，不用再读一遍：大工程读一遍图要好几秒。
let carry = null;
const CHAINED = new Set(['create', 'update', 'split', 'fold', 'merge', 'remove', 'loose', 'project', 'architect']);

const tighter = tight => `管得更严了，这 ${tight.length} 个原来不拦的问题现在开始拦：${tight.slice(0, 8).map(issue => issue.text).join('；')}${tight.length > 8 ? ' 等' : ''}。解决它们，或请架构师用 debt 逐条记下为什么暂不解决。`;

/** 执行一次写入。违反层间规则、出现新的环，或 strict 中的模块声明与实际不符时，全部还原并说明原因。 */
function transaction(root, work, strict = []) {
  return locked(root, () => {
    const before = carry?.graph || load(root), known = new Set(before.issues.map(issue => issue.key));
    if (carry) carry.graph = null;
    const ids = [...strict, ...before.modules.keys()], held = knowledgeFiles(root, ids);
    const restore = () => {
      // 写到一半出错时图可能已经读不出来：这时按写入前知道的模块还原，不让还原本身再失败。
      let now = [];
      try { now = [...load(root).modules.keys()]; } catch { /* 用写入前的清单。 */ }
      for (const file of knowledgeFiles(root, [...ids, ...now]).keys()) if (!held.has(file)) fs.rmSync(file);
      for (const [file, data] of held) { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, data); }
    };
    let touched, after;
    try {
      touched = work(before) || [];
      after = load(root);
    } catch (error) { restore(); throw error; }
    const fresh = after.issues.filter(issue => !issue.debt && !known.has(issue.key));
    // 代码先越了界时，这个问题写入前就有，不算新出现；但这次写入是要把它声明成正当的依赖，照样拒绝。
    const declared = graph => new Set([...graph.modules.values()].flatMap(item => item.dependsOn.map(one => `${item.id}>${one.on}`)));
    const had = declared(before), claimed = new Set([...declared(after)].filter(pair => !had.has(pair)));
    const excused = after.issues.filter(issue => !issue.debt && known.has(issue.key) && ['layer', 'hidden', 'bound'].includes(issue.kind) && claimed.has(issue.ids.join('>')));
    const refused = [...fresh.filter(issue => ['cycle', 'broken', 'layer', 'downward'].includes(issue.kind) ||
      (strict.includes(issue.ids[0]) && ['undeclared', 'unknown', 'unexplained', 'internal', 'knowledge', 'unlayered', 'hidden', 'bound'].includes(issue.kind))), ...excused];
    if (refused.length) {
      restore();
      // 新建的空目录一并收走，免得留下没有内容的 .cbim/。
      for (const id of strict) if (!before.modules.has(id)) try { fs.rmdirSync(folderOf(root, id)); } catch { /* 目录里还有别的。 */ }
      throw Error('没有写入，先解决：\n' + refused.map(issue => `- ${issue.text}。${issue.fix}。`).join('\n'));
    }
    if (carry) carry.graph = after;
    // 往严里改马上生效：原来不拦的问题现在开始拦，当场说清楚。
    const eased = new Set(before.issues.filter(issue => issue.debt).map(issue => issue.key));
    const tight = after.issues.filter(issue => !issue.debt && eased.has(issue.key));
    return {touched, graph: after, follow: [...fresh.map(issue => `${issue.text}。${issue.fix}。`), ...(tight.length ? [tighter(tight)] : [])],
      was: before.pending.filter(unit => unit.needs).map(unit => unit.id)};
  });
}

function cleanId(id) {
  const value = path.posix.normalize(String(id || '').replaceAll('\\', '/')).replace(/\/+$/, '');
  if (!value || value === '.' || value.startsWith('..') || path.posix.isAbsolute(value) || /^[a-z]:/i.test(value) || value.split('/').includes('.cbim')) {
    throw Error('id 写模块目录相对工程根的路径，例如 src/battle');
  }
  return value;
}

function existing(graph, id) {
  const item = graph.modules.get(cleanId(id));
  if (!item) throw Error(`没有模块 ${id}。现有：${[...graph.modules.keys()].join('、') || '无'}`);
  return item;
}

/** 这一次动了声明的哪几处。依赖、公开面、lint 写出加了谁、去了谁、改了谁的什么；内容一样只是写法不同的不算。 */
function touched(before, next) {
  const parts = (added, removed, altered = []) => [added.length && `加 ${added.join('、')}`, removed.length && `去 ${removed.join('、')}`, ...altered].filter(Boolean).join('，');
  const between = (old, now, differ) => parts([...now.keys()].filter(key => !old.has(key)), [...old.keys()].filter(key => !now.has(key)),
    [...now.keys()].filter(key => old.has(key)).flatMap(key => differ(key, old.get(key), now.get(key))));
  const out = [];
  for (const key of FIELDS) {
    const a = before[key], b = next[key];
    let detail;
    if (key === 'public' || key === 'exports') detail = between(new Map((a || []).map(one => [String(one), 1])), new Map((b || []).map(one => [String(one), 1])), () => []);
    else if (key === 'dependsOn') {
      const map = list => new Map((list || []).map(one => typeof one === 'string' ? [cleanId(one), ''] : [cleanId(one.on), String(one.why || '').trim()]));
      detail = between(map(a), map(b), (on, was, now) => was === now ? [] : [`改了 ${on} 的用途`]);
    } else if (key === 'checks') {
      const map = list => new Map((list || []).map(one => [String(one.id), one]));
      const NAMES = [['what', '说明'], ['run', '命令'], ['timeout', '限时'], ['slow', '快慢']];
      detail = between(map(a), map(b), (id, was, now) => {
        const changed = NAMES.filter(([field]) => String(was[field] || '') !== String(now[field] || '')).map(([, name]) => name);
        return changed.length ? [`改了 ${id} 的${changed.join('、')}`] : [];
      });
    } else if (key === 'layers' || key === 'template') {
      // 子模块的分层和模板整份比较，说不出加了谁去了谁。
      const blank = value => !value || (Array.isArray(value) && !value.length);
      if (!(blank(a) && blank(b)) && JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) out.push(key === 'layers' ? '子模块的分层' : '子模块模板');
      continue;
    } else {
      const now = String(b ?? '').trim();
      if (String(a ?? '').trim() !== now) out.push(key === 'checkGap' ? (now ? '改了“还差什么检查”的说明' : '登记了 lint，“还差什么检查”的说明清掉了') : key === 'mode' ? '管得多严' : key === 'risk' ? '风险等级' : key);
      continue;
    }
    if (detail) out.push(`${key} ${detail}`);
  }
  return out;
}

const fieldsOf = request => Object.fromEntries(FIELDS.filter(key => request[key] !== undefined).map(key => [key, request[key]]));

// 整节替换用 knowledge，只补一段用 knowledgeAdd，不必重抄原文。
function knowledgeFrom(request, old = {}, root = '') {
  const merged = {};
  if (request.knowledgeFile) {
    const file = path.resolve(root, request.knowledgeFile);
    if (!fs.existsSync(file)) throw Error(`knowledgeFile 指的文件不存在：${request.knowledgeFile}（相对工程根）`);
    const parsed = parseKnowledge(fs.readFileSync(file, 'utf8'));
    if (!Object.keys(parsed).length) throw Error('knowledgeFile 里没有读到小节。用二级标题写：' + Object.values(SECTIONS).map(section => '## ' + section.title).join('、'));
    Object.assign(merged, parsed);
  }
  for (const [source, add] of [[request.knowledge || {}, false], [request.knowledgeAdd || {}, true]]) {
    for (const [key, text] of Object.entries(source)) {
      if (!SECTIONS[key]) throw Error(`知识没有 ${key} 这一节，可用：${Object.entries(SECTIONS).map(([name, section]) => `${name}（${section.title}）`).join('、')}`);
      const before = (merged[key] ?? old[key] ?? '').trim();
      merged[key] = add && before ? `${before}\n\n${text}` : text;
    }
  }
  return merged;
}

// 取舍和纠正谁都能记，不用确认：它们帮后来的人少走弯路，不改变结构。
function notes(root, item, request) {
  const file = path.join(folderOf(root, item.id), 'NOTES.md'), title = `${item.name} 的记录`;
  if (request.decision) addNote(file, title, request.decision);
  request.noted = [request.decision && ['取舍', request.decision], request.lesson && ['纠正', request.lesson]].filter(Boolean)
    .map(([kind, note]) => `${kind}「${String(note.title || '').trim()}」记在 ${item.id}/.cbim/NOTES.md，不用确认；以后 read 这个模块时会看到`);
  if (request.lesson) {
    if (!request.lesson.wrong || !request.lesson.right) throw Error('lesson 写成 {"title": "一句话", "wrong": "错在哪", "right": "应该怎样"}');
    addNote(file, title, {...request.lesson, title: request.lesson.title || request.lesson.wrong});
  }
}

/** 新模块的上级：离它最近的那个已有模块，没有就是工程根。 */
const upOf = (ids, id) => tree([...ids, id]).parent(id);
/** 新建一个模块要写齐什么。上级有模板时，类别、层和公开面按模板补上，lint 用模板的。 */
function drafted(request, template, level, where) {
  const fields = fieldsOf(request);
  if (template) for (const key of ['kind', 'layer', 'public']) if (fields[key] === undefined && template[key]?.length) fields[key] = template[key];
  const missing = [!String(fields.summary || '').trim() && 'summary（一句话职责）', !fields.public?.length && 'public（别人可以用的文件；全部公开写 ["**"]）',
    level.length && !level.some(layer => layer.id === fields.layer) && `layer（${where}${level.map(layer => `${layer.id} ${layer.name}`).join('、')}）`,
    !fields.checks?.length && !fields.checkGap && !template?.checks.length && 'checks（lint），暂时写不出来就用 checkGap 说明还差什么'].filter(Boolean);
  if (missing.length) throw Error(`新建模块 ${request.id} 还缺：\n${missing.map(item => '- ' + item).join('\n')}`);
  return fields;
}
/** 模块没了或换了名字以后，别人声明里指向它的地方跟着改。 */
function repoint(item, rename) {
  const dependsOn = [...new Map(item.dependsOn.map(one => ({...one, on: rename(one.on)})).filter(one => one.on !== item.id).map(one => [one.on, one])).values()];
  const template = item.template && {...item.template, uses: [...new Set(item.template.uses.map(rename))]};
  return {...declaration(item), dependsOn, template};
}

const why = request => { if (!String(request.why || '').trim()) throw Error('写清 why：为什么要这样改结构。架构师靠这句话判断'); return request.why; };
/** 模块只拥有自己目录里的内容：请求里想把目录之外的内容归给模块的，当场说清该怎么做。 */
function inside(request) {
  if (request.files !== undefined || (request.children || []).some(one => one?.files !== undefined)) {
    throw Error('模块只拥有自己目录里的内容，不能用 files 把目录之外的内容归给它：模块树要永远和文件树一致。' +
      '把这些内容移进模块的目录；目录还没整理好、移不动的，先不要为它单独建模块，留在包住它的大模块里；确实不属于任何模块的，用 loose 说明不纳入');
  }
}
/** 被接替的模块自己也接替过别人（先移动、再合并或收回）时，一并算在接替者头上：架构师确认一次就都跟上。 */
const heirs = (root, ids) => [...new Set([...ids, ...proposals(root).filter(item => ids.includes(item.id)).flatMap(item => item.replaces || [])])];

const actions = {
  create(root, request) {
    const id = cleanId(request.id);
    const result = transaction(root, graph => {
      if (graph.modules.has(id)) throw Error(`${id} 已经是模块，用 update 修改`);
      const up = upOf(graph.modules.keys(), id);
      const fields = drafted(request, graph.modules.get(up)?.template, [...graph.rulesOf(up).values()], up === '.' ? '' : `${up} 里的层：`);
      why(request);
      fs.mkdirSync(path.join(root, id), {recursive: true});
      writeModule(root, id, fields, knowledgeFrom(request, {}, root));
      notes(root, {id, name: fields.name || id}, request);
      return [id];
    }, [id]);
    propose(root, id, request.why);
    // 以前提议过、被驳回的：把当时的理由告诉这一个执行方，不让同一件事反复占架构师的时间。
    for (const one of result.graph.pending.find(unit => unit.id === id)?.rejected || []) {
      result.follow.push(`${id} 以前提议过，被架构师驳回了${one.at ? `（${one.at}）` : ''}：${one.why}。理由没变就不要再提：用 remove 撤回这次新建，把内容放进现有模块；情况变了，用 update 在 why 里写清哪里和上次不一样`);
    }
    return result;
  },

  update(root, request) {
    const id = cleanId(request.id), fields = fieldsOf(request);
    const structural = Object.keys(fields).length || request.knowledge || request.knowledgeAdd || request.knowledgeFile || request.depend || request.undepend;
    if (!structural && !request.decision && !request.lesson && !request.why) throw Error('没有要更新的内容');
    let changed = [];
    const result = transaction(root, graph => {
      const item = existing(graph, id);
      if (structural) {
        // 还没确认过的新模块已经有新建时的理由，继续完善它不用每次再写一条。
        if (graph.confirmed.modules[id]) why(request);
        const next = {...declaration(item), ...fields};
        // 登记了 lint，原来写的“还差什么”就过时了。
        if (fields.checks?.length && fields.checkGap === undefined) next.checkGap = '';
        if (request.depend || request.undepend) {
          const drop = new Set([...(request.undepend || []), ...(request.depend || []).map(one => one.on)].map(cleanId));
          next.dependsOn = [...(next.dependsOn || []).filter(one => !drop.has(one.on)), ...(request.depend || []).map(one => ({on: cleanId(one.on), why: one.why || ''}))];
        }
        const learned = {...item.knowledge, ...knowledgeFrom(request, item.knowledge, root)};
        // 记下这一次动了哪几处，架构师看理由时能对上。
        changed = [...touched(declaration(item), next),
          ...Object.keys(SECTIONS).filter(key => (learned[key] || '') !== (item.knowledge[key] || '')).map(key => `知识·${SECTIONS[key].title}`)];
        writeModule(root, id, next, learned);
      }
      notes(root, item, request);
      return [id];
    }, [id]);
    // 只带 why 的 update 用来给已经做出的结构改动补上理由。
    if (request.why) propose(root, id, request.why, changed.length ? {changed} : {});
    // 只记了取舍或纠正：结构没变，回执不提“等确认”。
    // 这次动了声明和知识的哪几处也写进回执：并进一个还没确认的模块时，看得出这一次改了什么。
    const moved = changed.length ? [`${id}：${changed.join('；')}`] : [];
    // 写的内容和原来一模一样：回执直说，免得以为改上了。
    const unchanged = Boolean(structural) && !changed.length;
    return request.noted?.length ? {...result, moved, unchanged, noted: request.noted, plain: !structural && !request.why} : {...result, moved, unchanged};
  },

  // 模块长大了，架构师把它拆成几个子模块，它自己变成容器。还没分下去的文件算它的“其他”，仍按它的声明管；依赖它的模块不用改，只要它把对应的子模块公开出来。
  split(root, request) {
    const id = cleanId(request.id), parts = request.children || [];
    if (!parts.length) throw Error('children 写成 [{"id": "上级/子目录", "summary": "…", …}]，每一项和 create 的写法一样');
    why(request);
    const ids = parts.map(one => cleanId(one.id));
    let changed = [];
    const result = transaction(root, graph => {
      const item = existing(graph, id);
      for (const child of ids) {
        if (!child.startsWith(id + '/')) throw Error(`${child} 不在 ${id} 下面。子模块的目录要在上级的目录里`);
        if (graph.modules.has(child)) throw Error(`${child} 已经是模块，用 update 修改`);
      }
      const next = {...declaration(item), ...fieldsOf(request)};
      changed = touched(declaration(item), next);
      writeModule(root, id, next, {...item.knowledge, ...knowledgeFrom(request, item.knowledge, root)});
      const family = tree([...graph.modules.keys(), ...ids]);
      for (const [index, one] of parts.entries()) {
        const up = family.parent(ids[index]), from = up === id ? next : ids.includes(up) ? parts[ids.indexOf(up)] : graph.modules.get(up);
        const fields = drafted({...one, id: ids[index]}, from.template, layersOf(from.layers || []), `${up} 里的层：`);
        fs.mkdirSync(path.join(root, ids[index]), {recursive: true});
        writeModule(root, ids[index], fields, knowledgeFrom(one, {}, root));
      }
      return [id, ...ids];
    }, [id, ...ids]);
    propose(root, id, `拆出 ${ids.join('、')}：${request.why}`, changed.length ? {changed} : {});
    for (const [index, child] of ids.entries()) propose(root, child, parts[index].why || `从 ${id} 拆出：${request.why}`);
    return result;
  },

  // 拆分的反面：模块不需要分那么细了，把子模块收回上级。模块越少，要架构师盯的结构越少。
  fold(root, request) {
    const id = cleanId(request.id);
    why(request);
    let gone = [], chosen = [];
    const lost = [];
    const result = transaction(root, graph => {
      const item = existing(graph, id), kids = graph.family.children(id);
      chosen = request.children ? request.children.map(cleanId) : kids;
      if (!kids.length) throw Error(`${id} 没有子模块`);
      for (const child of chosen) if (!kids.includes(child)) throw Error(`${child} 不是 ${id} 的子模块。它的子模块：${kids.join('、')}`);
      gone = chosen.flatMap(child => [child, ...graph.family.all(child)]);
      const inside = new Set([id, ...gone]), rename = on => gone.includes(on) ? id : on;
      const next = declaration(item), learned = {...item.knowledge};
      for (const from of gone) {
        const source = graph.modules.get(from), rel = from.slice(id.length + 1);
        // 上级没写公开面就是全部公开，不用再加。
        if (next.public.length && !next.public.includes('**')) next.public = [...new Set([...next.public, ...(source.public.length ? source.public.map(one => `${rel}/${one}`) : [`${rel}/**`])])];
        next.dependsOn = [...source.dependsOn, ...next.dependsOn];
        if (source.checks.length) lost.push(`${from}（${source.checks.map(check => check.id).join('、')}）`);
        // 刻意行为和标准防的是做错事，跟着内容走；职责和边界随模块一起消失。
        for (const key of ['deliberate', 'standard']) if (source.knowledge[key]) learned[key] = [learned[key], `（原 ${rel}）${source.knowledge[key]}`].filter(Boolean).join('\n\n');
        for (const note of [...source.notes].reverse()) addNote(path.join(folderOf(root, id), 'NOTES.md'), `${item.name} 的记录`, {...note, title: `[${from}] ${note.title}`, why: note.why || (note.lesson ? '' : '原记录')});
      }
      // 被收回的子模块原来依赖还留着的兄弟：收回以后是上级的“其他”用兄弟，不写成上级依赖子模块。
      next.dependsOn = [...new Map(next.dependsOn.filter(one => !inside.has(one.on) && !one.on.startsWith(id + '/')).map(one => [one.on, one])).values()];
      // 子模块全收回来以后，说子模块的那几项就没有意义了。
      if (gone.length === graph.family.all(id).length) Object.assign(next, {layers: [], arrange: '', exports: [], template: null});
      writeModule(root, id, next, learned);
      for (const other of graph.modules.values()) {
        if (inside.has(other.id) || !(other.dependsOn.some(one => gone.includes(one.on)) || other.template?.uses.some(on => gone.includes(on)))) continue;
        writeModule(root, other.id, repoint(other, rename));
      }
      for (const from of gone) fs.rmSync(folderOf(root, from), {recursive: true});
      return [id];
    }, [id]);
    propose(root, id, `收回子模块 ${chosen.join('、')}：${request.why}`, {replaces: heirs(root, gone)});
    // 理由是写入之后才记下的：重新读一遍，等确认的项数才对。
    result.graph = load(root);
    if (lost.length) result.follow.push(`这些子模块自己的 lint 没有带过来：${lost.join('、')}。还需要的话登记成 ${id} 的 lint（脚本在版本管理里找得回来）。`);
    return result;
  },

  // 只能并入包含它的那个模块：模块只拥有自己目录里的内容，内容不在对方目录里就先移进去，不能留在原处让对方“指过去”。
  merge(root, request) {
    const from = cleanId(request.id), into = cleanId(request.into);
    why(request);
    const result = transaction(root, graph => {
      const source = existing(graph, from), target = existing(graph, into);
      if (from === into) throw Error('不能并入自己');
      if (into.startsWith(from + '/')) throw Error(`${into} 在 ${from} 里面，上级不能并入自己的子模块。要把子模块收回上级，用 fold`);
      if (!from.startsWith(into + '/')) {
        throw Error(`${from} 不在 ${into} 的目录里面。模块只拥有自己目录里的内容：先把它移进去，` +
          `{"action": "move", "id": "${from}", "to": "${into}/${path.posix.basename(from)}", "why": "…"}，改好引用里写死的旧路径，再合并`);
      }
      const rename = list => list.map(item => item.on === from ? {...item, on: into} : item);
      const unique = list => [...new Map(list.map(item => [item.on, item])).values()];
      writeModule(root, into, {
        ...declaration(target),
        public: target.public.concat(source.public.map(item => `${from.slice(into.length + 1)}/${item}`)),
        dependsOn: unique([...source.dependsOn, ...target.dependsOn]).filter(item => item.on !== from && item.on !== into && !item.on.startsWith(into + '/')),
        checks: target.checks, ...fieldsOf(request),
      }, {...target.knowledge, ...knowledgeFrom(request, target.knowledge)});
      for (const item of graph.modules.values()) {
        if (item.id !== from && item.id !== into && item.dependsOn.some(entry => entry.on === from)) {
          writeModule(root, item.id, {...declaration(item), dependsOn: unique(rename(item.dependsOn))});
        }
      }
      for (const note of [...source.notes].reverse()) addNote(path.join(folderOf(root, into), 'NOTES.md'), `${target.name} 的记录`, {...note, title: `[${from}] ${note.title}`, why: note.why || (note.lesson ? '' : '原记录')});
      fs.rmSync(folderOf(root, from), {recursive: true});
      return [into];
    }, [into]);
    propose(root, into, `${from} 并入：${request.why}`, {replaces: heirs(root, [from])});
    result.graph = load(root);
    return result;
  },

  move(root, request) {
    const from = cleanId(request.id), to = cleanId(request.to);
    why(request);
    return locked(root, () => {
      const graph = load(root);
      existing(graph, from);
      if (fs.existsSync(path.join(root, to))) throw Error(`${to} 已经存在`);
      const moved = id => id === from || id.startsWith(from + '/') ? to + id.slice(from.length) : id;
      fs.mkdirSync(path.dirname(path.join(root, to)), {recursive: true});
      fs.renameSync(path.join(root, from), path.join(root, to));
      for (const item of graph.modules.values()) {
        writeModule(root, moved(item.id), {...declaration(item),
          // 被依赖的模块移进了依赖它的模块里面：上级不依赖子模块，这一条不留。
          dependsOn: item.dependsOn.map(entry => ({...entry, on: moved(entry.on)})).filter(entry => !entry.on.startsWith(moved(item.id) + '/')),
          template: item.template && {...item.template, uses: item.template.uses.map(moved)}});
        if (moved(item.id) !== item.id) propose(root, moved(item.id), `从 ${item.id} 移来：${request.why}`, {replaces: [item.id]});
      }
      const after = load(root), known = new Set(graph.issues.map(issue => issue.key));
      return {touched: [to], graph: after, follow: ['目录已移动。引用里写死的旧路径由你改，改完运行 check。',
        ...after.issues.filter(issue => !issue.debt && !known.has(issue.key)).map(issue => issue.text)]};
    });
  },

  remove(root, request) {
    const id = cleanId(request.id);
    why(request);
    const result = transaction(root, graph => {
      existing(graph, id);
      const users = graph.previous(id);
      if (users.length) throw Error(`还有模块在用 ${id}：${users.join('、')}。先让它们不再依赖它`);
      fs.rmSync(folderOf(root, id), {recursive: true});
      return [];
    });
    propose(root, id, request.why);
    return result;
  },

  loose(root, request) {
    const items = request.items || [];
    if (!items.length) throw Error('items 写成 [{"path": "路径或通配", "why": "为什么不纳入"}]');
    const result = transaction(root, () => {
      const project = readProject(root);
      for (const item of items) {
        if (!item.path || !String(item.why || '').trim()) throw Error('每一项都要有 path 和 why');
        project.loose = project.loose.filter(entry => entry.path !== item.path).concat({path: item.path, why: item.why});
      }
      saveProject(root, project);
    });
    propose(root, '.', items.map(item => `不纳入 ${item.path}：${item.why}`).join('；'));
    return result;
  },

  // 层、只看哪些目录、忽略什么、怎么读引用，都是工程一级的结构。
  project(root, request) {
    why(request);
    const result = transaction(root, () => {
      const project = readProject(root);
      if (request.layers !== undefined) layersOf(request.layers);
      for (const key of ['name', 'summary', 'layers', 'roots', 'ignore', 'resolvers']) if (request[key] !== undefined) project[key] = request[key];
      saveProject(root, project);
    });
    propose(root, '.', request.why);
    return result;
  },

  // 架构师名单是工程一级的结构：加一位、改他管哪几支、去掉一位，都要管整个工程的架构师确认。
  architect(root, request) {
    why(request);
    const key = String(request.key || '').trim(), name = String(request.name || '').trim();
    const result = transaction(root, graph => {
      const project = readProject(root);
      if (request.remove === true) {
        const left = project.architects.filter(person => key ? person.key !== key : person.name !== name);
        if (left.length === project.architects.length) throw Error(`名单里没有这位架构师。现有：${project.architects.map(person => person.name).join('、') || '无'}`);
        project.architects = left;
      } else {
        if (!name || !validKey(key)) throw Error('写成 {"action": "architect", "name": "名字", "key": "他的公钥", "scope": ["他管的模块"], "why": "…"}。公钥由他在自己的电脑上用 identity 取得；scope 不写就是管整个工程');
        const scope = (request.scope || []).map(cleanId);
        for (const id of scope) if (!graph.modules.has(id)) throw Error(`scope 里的 ${id} 不是模块。写最上面那个模块就包括它下面的全部`);
        project.architects = [...project.architects.filter(person => person.key !== key), {name, key, ...(scope.length ? {scope} : {})}];
      }
      if (!project.architects.some(person => !person.scope?.length)) throw Error('名单里至少要留一位管整个工程的架构师，不然工程一级的结构就没有人能确认了');
      saveProject(root, project);
    });
    propose(root, '.', request.why);
    return result;
  },

  // 这台电脑上的架构师身份。分支架构师先在自己的电脑上取得公钥，交给管整个工程的架构师加进名单。
  identity(root, request) {
    const had = identity(), person = createIdentity(request.name);
    return {touched: [], follow: [], plain: true, noted: [`这台电脑的架构师身份是「${person.name}」${had ? '' : '（刚建好，私钥只留在这台电脑上）'}，公钥：${person.publicKey}\n把公钥交给管整个工程的架构师，由他用 architect 加进名单并确认；之后这台电脑就能确认名单里写明的那几支`]};
  },

  // 快捷任务是工程里常做的事，全队共用。它不是结构，写了就生效，不用确认。
  shortcut(root, request) {
    return locked(root, () => {
      const label = String(request.label || '').trim().replace(/\s+/g, ' '), items = readShortcuts(root), had = items.findIndex(item => item.label === label);
      const usage = '写成 {"action": "shortcut", "label": "新增一张配置表", "prompt": "在 {module} 里照现有的表新增一张配置表：", "on": ["src/config"]}；去掉写 {"action": "shortcut", "label": "…", "remove": true}';
      if (!label) throw Error(usage);
      let note;
      if (request.remove === true) {
        if (had < 0) throw Error(`没有叫「${label}」的快捷任务。现有：${items.map(item => item.label).join('、') || '无'}`);
        items.splice(had, 1);
        note = `去掉了快捷任务「${label}」`;
      } else {
        const prompt = String(request.prompt || '').trim(), on = [...new Set((request.on || []).map(cleanId))];
        if (!prompt) throw Error(usage);
        if (label.length > SHORTCUTS.label) throw Error(`名字最多 ${SHORTCUTS.label} 个字，它要放在按钮和菜单上`);
        if (prompt.length > SHORTCUTS.prompt) throw Error(`要说的话最多 ${SHORTCUTS.prompt} 个字`);
        for (const id of on) if (!fs.existsSync(path.join(folderOf(root, id), 'module.json'))) throw Error(`on 里的 ${id} 不是模块`);
        if (had < 0 && items.length >= SHORTCUTS.count) throw Error(`快捷任务最多 ${SHORTCUTS.count} 个，先去掉不用的`);
        const item = {label, prompt, on};
        if (had < 0) items.push(item); else items[had] = item;
        note = `${had < 0 ? '加了' : '改了'}快捷任务「${label}」，${on.length ? `挂在 ${on.join('、')} 上（连同下面的子模块）` : '整个工程都能用'}。它在面板的快捷任务里，点了会把这段话放进输入框`;
      }
      writeText(shortcutsFile(root), JSON.stringify({items: items.map(item => ({label: item.label, prompt: item.prompt, ...(item.on.length ? {on: item.on} : {})}))}, null, 2) + '\n');
      return {touched: [], follow: [], plain: true, noted: [note]};
    });
  },

  // 结构债写下来只是提议，架构师确认后才不再拦。
  debt(root, request) {
    why(request);
    return locked(root, () => {
      const graph = load(root);
      const open = graph.issues.filter(issue => !issue.debt && (!request.keys || request.keys.includes(issue.key)));
      if (!open.length) throw Error('没有对应的结构问题');
      const live = graph.debt.filter(item => graph.issues.some(issue => issue.key === item.key || issue.kind === 'cycle') && !open.some(issue => issue.key === item.key));
      writeText(debtFile(root), JSON.stringify({items: [...live, ...open.map(issue => ({key: issue.key, text: issue.text, why: request.why}))]}, null, 2) + '\n');
      propose(root, '.', `暂不解决 ${open.map(issue => issue.text).join('；')}：${request.why}`);
      return {touched: open.map(issue => issue.key), graph: load(root), follow: ['结构债要架构师确认后才不再拦。']};
    });
  },

  /** 把等架构师确认的改动整理成一份可以发走的内容。架构师在自己的电脑上用 confirm 的 proposal 收下。 */
  export(root) {
    const graph = load(root), units = graph.pending.filter(unit => unit.needs);
    if (!units.length) throw Error('没有等架构师确认的结构改动');
    const proposal = {format: 4, modules: {}, reasons: units.flatMap(unit => unit.reasons.map(item => ({id: unit.id, why: item.why}))),
      replaces: Object.fromEntries(units.filter(unit => unit.replaces.length).map(unit => [unit.id, unit.replaces]))};
    for (const unit of units) {
      if (unit.kind === 'project') proposal.project = projectStructure(graph.project, graph.debt);
      else proposal.modules[unit.id] = graph.modules.get(unit.id)?.body || null;
    }
    return {touched: units.map(unit => unit.id), graph, follow: [], proposal};
  },

  confirm(root, request) { return decide(root, request, true); },
  reject(root, request) { return decide(root, request, false); },
};

const label = unit => unit.kind === 'project' ? '工程结构' : `${{new: '新建', changed: '修改', removed: '删除'}[unit.change]} ${unit.id}「${unit.name}」`;

function restoreProject(root, body) {
  const project = JSON.parse(fs.readFileSync(projectFile(root), 'utf8'));
  saveProject(root, {...project, name: body.name, summary: body.summary, layers: body.layers, architects: body.architects, roots: body.roots,
    ignore: body.ignore, loose: body.loose, resolvers: body.resolvers});
  writeText(debtFile(root), JSON.stringify({items: body.debt}, null, 2) + '\n');
}
function restoreModule(root, id, body) {
  fs.mkdirSync(path.join(root, id), {recursive: true});
  writeModule(root, id, Object.fromEntries(FIELDS.map(key => [key, body[key]])), knowledgeOf(body));
}
function dropModule(root, id) {
  for (const name of ['module.json', 'KNOWLEDGE.md']) fs.rmSync(path.join(folderOf(root, id), name), {force: true});
  try { fs.rmdirSync(folderOf(root, id)); } catch { /* 还有记录或脚本，留着。 */ }
}

/**
 * 架构师的决定。确认：把现在的结构签进确认版。驳回：把结构文件退回确认版，并把理由留给后来的人。
 * 只有持有架构师密钥的电脑能做；执行方不能替架构师决定。
 */
function decide(root, request, accept) {
  if (request.userApproved !== true) {
    throw Error(`${accept ? '确认' : '驳回'}是架构师本人的决定，不是执行方的。把待确认的内容原样告诉用户，等用户明确说${accept ? '确认' : '驳回'}哪几项，再带 userApproved: true`);
  }
  if (!accept && !String(request.why || '').trim()) throw Error('驳回要写 why：哪里不对、应该怎样。这句话会留给以后的执行方');
  return locked(root, () => {
    const person = identity();
    let graph = load(root);
    // 确认记录被绕开时（不见了、换了签名人），能确认的仍是版本管理里上一版的架构师，不是工作区里现写的名单。
    const allowed = graph.confirmed.structure || graph.confirmed.lost ? graph.confirmed.architects : graph.project.architects;
    const me = person && allowed.find(item => item.key === person.publicKey);
    if (!person || (allowed.length && !me)) {
      throw Error(`这台电脑不是架构师的电脑，不能${accept ? '确认' : '驳回'}。架构师：${allowed.map(item => item.name).join('、') || '还没有'}。` +
        '用 export 把待确认的内容导出，发给架构师在他的电脑上确认');
    }
    const proposal = typeof request.proposal === 'string' ? JSON.parse(request.proposal) : request.proposal;
    if (proposal) {
      if (!accept) throw Error('收到的提议不想要就不用处理，驳回只针对这台电脑上的改动');
      // 别人发来的提议：先把结构文件写到这里，再签。内容由对方提交。
      if (proposal.project) restoreProject(root, proposal.project);
      for (const [id, body] of Object.entries(proposal.modules || {})) if (body) restoreModule(root, cleanId(id), body); else dropModule(root, cleanId(id));
      for (const item of proposal.reasons || []) propose(root, item.id, item.why, {replaces: proposal.replaces?.[item.id] || []});
      graph = load(root);
    }
    const ids = proposal ? [...Object.keys(proposal.modules || {}), ...(proposal.project ? ['.'] : [])] : request.ids || [];
    // 只管几支的架构师只能定自己那几支；说“全部”时就是他范围里的全部。
    const within = unit => !me?.scope?.length || (governs(me, unit.id) && unit.replaces.every(id => governs(me, id)));
    const chosen = graph.pending.filter(unit => request.all === true ? within(unit) : ids.includes(unit.id));
    const beyond = chosen.filter(unit => !within(unit));
    if (beyond.length) {
      throw Error(`你（${me.name}）${scopeText(me)}，这几项不在范围里：${beyond.map(label).join('；')}。` +
        `它们由 ${[...new Set(beyond.flatMap(unit => unit.who || []))].join('、') || '管整个工程的架构师'}${accept ? '确认' : '驳回'}`);
    }
    if (!chosen.length) throw Error(`没有对应的待确认项。现在等确认的：${graph.pending.map(unit => unit.id).join('、') || '无'}`);
    if (!accept && chosen.some(unit => unit.kind === 'project') && !graph.confirmed.structure) throw Error('工程结构还没有确认过的版本可以退回');

    const data = {structure: graph.confirmed.structure, modules: {...graph.confirmed.modules}}, follow = [], noted = [];
    for (const unit of chosen) {
      const before = graph.confirmed.modules[unit.id]?.body, item = graph.modules.get(unit.id);
      if (accept) {
        if (unit.kind === 'project') {
          const project = readProject(root);
          if (!project.architects.some(one => one.key === person.publicKey)) {
            if (project.architects.length) throw Error('新的架构师名单里要保留你自己，否则这次确认之后就没有人能确认了');
            saveProject(root, {...JSON.parse(fs.readFileSync(projectFile(root), 'utf8')), architects: [{name: person.name, key: person.publicKey}]});
          }
          // 已经不存在的问题不再记债。
          const live = graph.debt.filter(entry => graph.issues.some(issue => issue.key === entry.key || (issue.kind === 'cycle' && entry.key.startsWith('cycle:'))));
          if (live.length !== graph.debt.length) writeText(debtFile(root), JSON.stringify({items: live}, null, 2) + '\n');
          data.structure = seal(person, '', projectStructure(readProject(root), live));
        } else if (unit.change === 'removed') delete data.modules[unit.id];
        else {
          data.modules[unit.id] = seal(person, unit.id, proposal?.modules?.[unit.id] || item.body);
          // 它接替了谁，确认版里依赖旧名字的也跟着改，不必逐个再确认。
          for (const old of unit.replaces) {
            delete data.modules[old];
            for (const [other, entry] of Object.entries(data.modules)) {
              if (!entry.body.dependsOn.some(one => one.on === old)) continue;
              const dependsOn = [...new Map(entry.body.dependsOn.map(one => one.on === old ? {...one, on: unit.id} : one).filter(one => one.on !== other).map(one => [one.on, one])).values()];
              data.modules[other] = seal(person, other, {...entry.body, dependsOn});
            }
          }
        }
      } else {
        if (unit.kind === 'project') restoreProject(root, graph.confirmed.structure.body);
        else if (unit.change === 'new') {
          dropModule(root, unit.id);
          // 理由也留给上级：下一个想在这里新建模块的执行方，读上级时先看到。
          const up = upOf([...graph.modules.keys()].filter(one => one !== unit.id), unit.id);
          if (up !== '.') addNote(path.join(folderOf(root, up), 'NOTES.md'), `${graph.modules.get(up).name || up} 的记录`, {title: `新建子模块 ${unit.id} 的提议被驳回`, wrong: `提议${label(unit)}`, right: request.why});
        }
        else {
          restoreModule(root, unit.id, before);
          if (item && !same(item.body.scripts, before.scripts)) follow.push(`${unit.id} 的 lint 脚本和确认版不同，脚本内容请用版本管理还原`);
          addNote(path.join(folderOf(root, unit.id), 'NOTES.md'), `${before.name} 的记录`,
            {title: `提议被驳回：${unit.items[0]?.text.slice(0, 40) || '结构改动'}${unit.items.length > 1 ? ` 等 ${unit.items.length} 项` : ''}`, wrong: `提议${unit.items.map(one => one.text).join('；')}`, right: request.why});
        }
      }
      recordHistory(root, {title: `${accept ? '确认' : '驳回'}：${label(unit)}`,
        why: accept ? unit.reasons.map(one => one.why).join('；') || request.why || '提议时没有写理由' : request.why,
        impact: `${person.name}${accept ? '' : '。被驳回的改动：' + unit.items.map(one => one.text).join('；')}`});
    }
    if (accept) {
      if (!data.structure) throw Error('先确认工程结构（id 写 "."），再确认模块');
      writeConfirmed(root, data);
      // “只许变好”从确认这一刻算起：这一支现在已有的问题记作起点，和结构一起签下。
      // 以后再确认时起点只会变小（已经解决的去掉），新出现的问题不会被悄悄收进来。
      const next = load(root);
      let again = false;
      for (const unit of chosen) {
        if (unit.kind !== 'module' || unit.change === 'removed' || next.modeOf(unit.id) !== 'improve') continue;
        const last = graph.confirmed.modules[unit.id];
        const fresh = !last || !graph.started(unit.id);
        const mine = next.issues.filter(issue => (!issue.debt || issue.ratchet) && (issue.owners || []).some(id => next.family.within(id, unit.id) && next.modeOf(id) === 'improve'));
        // 这次确认提高了风险等级的，按新等级多出来的验收缺口也记作起点：和新接入的旧区域一样，从现在算起。
        const raised = mine.filter(issue => issue.kind === 'spec' && RISKIER[next.riskOf(issue.ids[0])] > RISKIER[graph.sealedRisk(issue.ids[0])]).map(issue => issue.key);
        const known = fresh ? mine.map(issue => issue.key) : [...(last?.known || []).filter(key => mine.some(issue => among([{key}], issue))), ...raised];
        if (!known.length) continue;
        data.modules[unit.id] = seal(person, unit.id, data.modules[unit.id].body, [...new Set(known)].sort());
        again = true;
        if (fresh) noted.push(`${unit.id} 只许变好：现有的 ${known.length} 个问题记作起点，不拦；以后新出现的会拦。`);
        else if (raised.length) noted.push(`${unit.id} 只许变好：提高风险等级后多出来的 ${raised.length} 个验收缺口记作起点，不拦；以后新出现的会拦。`);
      }
      if (again) writeConfirmed(root, data);
    }
    settle(root, chosen.flatMap(unit => [unit.id, ...unit.replaces]));
    const after = load(root);
    if (!accept) follow.push(...after.issues.filter(issue => !issue.debt).map(issue => `${issue.text}。${issue.fix}。`));
    else {
      // 收紧了管法，原来不拦的问题现在开始拦，要让架构师马上知道。
      const eased = new Set(graph.issues.filter(issue => issue.debt).map(issue => issue.key));
      const tight = after.issues.filter(issue => !issue.debt && eased.has(issue.key));
      if (tight.length) follow.push(tighter(tight));
    }
    return {touched: chosen.map(unit => unit.id), graph: after, follow, noted, decided: accept ? 'confirm' : 'reject'};
  });
}

function change(root, request) {
  if (Array.isArray(request)) {
    if (request.some(one => ['confirm', 'reject'].includes(one?.action))) throw Error('确认和驳回单独做，不能和别的请求写在一起');
    const done = [], fresh = new Set(), noted = [], moved = [];
    let last, plain = true, same = true;
    carry = {graph: null};
    try {
    for (const [index, one] of request.entries()) {
      try { last = change(root, one); if (!CHAINED.has(one?.action)) carry.graph = null; } catch (error) {
        throw Error(`第 ${index + 1} 条（${one?.action || '?'} ${one?.id || ''}）没有写入：${error.message}${done.length ? `\n前面 ${done.length} 条已经生效：${done.join('、')}` : ''}`);
      }
      done.push(...(last.touched || []));
      for (const id of last.fresh || []) fresh.add(id);
      plain &&= Boolean(last.plain);
      same &&= Boolean(last.unchanged);
      noted.push(...(last.noted || []));
      moved.push(...(last.moved || []));
    }
    } finally { carry = null; }
    if (!last) throw Error('数组是空的');
    const own = new Set(request.flatMap(one => [one?.id, ['project', 'loose', 'debt'].includes(one?.action) && '.']).filter(Boolean));
    return {...last, touched: [...new Set(done)], follow: last.follow || [], fresh: [...fresh], noted, moved, plain, unchanged: same, proposed: (last.proposed || []).length ? [...new Set([...(last.proposed || []), ...done.filter(id => own.has(id))])] : [...own].filter(id => done.includes(id) || id === '.')};
  }
  const action = actions[request.action];
  if (!action) throw Error(`没有操作 ${request.action}，可用：${Object.keys(actions).join('、')}`);
  inside(request);
  const {graph, was, ...result} = action(root, request);
  tidy(root, graph);
  const waiting = graph ? graph.pending.filter(unit => unit.needs) : [];
  // 这次写下的和之前就在等的分开数，免得执行方以为都是自己造成的。
  const own = waiting.filter(unit => result.touched?.includes(unit.id) || (unit.id === '.' && ['project', 'loose', 'debt'].includes(request.action))).map(unit => unit.id);
  return {ok: true, ...result, pending: graph ? waiting.length : undefined, proposed: own, fresh: was ? own.filter(id => !was.includes(id)) : own};
}

/**
 * 理由随仓库走，所以不留过时的：只保留现在还在等确认的那几项的理由，返回清掉了几条。
 * 声明文件一时读不出来的模块，它的改动这时不在清单里，理由照样留着。
 * 传图，或检查的结果（带 pending 和 unreadable）。
 */
function tidy(root, graph) {
  if (!graph) return 0;
  const unreadable = graph.unreadable || (graph.issues || []).filter(issue => issue.kind === 'broken').flatMap(issue => issue.ids);
  try { return prune(root, [...graph.pending.map(unit => unit.id), ...unreadable]); } catch { return 0; }
}

const HELP = `请求是一个 JSON。你写下的结构改动是提议，架构师确认后才算数；每次都要带 why，说明为什么要这样改。
命令行里把请求存成文件，运行 change <文件>；或运行 change -，从标准输入读。插件里直接把请求传给 cbim_change。
数组字段整份替换，knowledge 按小节替换，没写的保持原样。只补一段时用 knowledgeAdd，会接在原文后面。
一次要写多条时传一个数组，按顺序执行，遇到失败就停并说明前面几条已经生效。

模块越少越好。AI 能维护很大、很复杂的模块，不要因为文件多、代码长就新建或拆分：新内容先放进职责对得上的现有模块。
只有内容大到一次任务读不完相关部分，或者里面有一块需要不同的规则、不同的人把关时，才提议新建或拆分；拆不拆由架构师定。

模块是一棵树，和目录树对应：目录在另一个模块里面，就是它的子模块；最上面是工程根。
- 每一级自己说明子模块之间的关系：分层（写 layers）、平铺（默认，兄弟之间按声明单向依赖）、只归类（arrange: "group"，不加规则）。
- 两个模块能不能依赖，在它们最近的共同上级那一级判断：看双方在那一级各自属于哪个子模块、哪一层。
- 外面只能用上级公开出来的子模块（上级的 exports）。声明依赖一个模块，就包括它公开出来的子模块。
- 上级只是容器，绝不依赖自己的子模块：dependsOn 里不能写自己下面的模块，写了当场拒绝。上级里没分下去的内容是它的「其他」，
  和别的子模块是兄弟：「其他」用兄弟模块是兄弟之间的依赖，不用声明；兄弟模块要用「其他」，在自己的 dependsOn 里写上级的 id。
- 上级的 dependsOn 是上限：子模块跨出上级的依赖，上级必须也写了（写对方或对方的上级都行）。超出时先提议给上级加依赖。

管得多严，一支一支地定（mode，不写就跟上级，最上面默认严格）：
- strict 严格：结构问题都拦。新写的、整理好的地方用它。
- improve 只许变好：架构师确认那一刻已有的问题记作起点，不拦；之后新带来的拦。结构基本清楚的旧区域用它。
- observe 只观察：问题都列出来，都不拦。还没整理的旧区域先用它圈进来，整理好一块收紧一块。
  {"action": "create", "id": "Client", "mode": "observe", …}，或 {"action": "update", "id": "Client/UI", "mode": "strict", "why": "…"}；改回跟上级写 "mode": ""。
  往严里改马上生效，原来不拦的问题当场开始拦；往松里改要架构师确认才生效，确认前按原来的管。

风险等级，出了错有多严重（risk，不写就跟上级，最上面是未分级，不提要求）。等级越高，要写齐的意图、契约和验证越多：
${Object.entries(REQUIRE).map(([risk, need]) => `- ${risk} ${RISKS[risk]}：知识写齐 ${required(risk).map(key => SECTIONS[key].title).join('、')}${need.contract === 'used' ? '，被别的模块用到的还要写契约' : ''}${need.checks === 'real' ? '；必须有能自动跑的 lint' : need.checks === 'gap' ? '；有 lint 或用 checkGap 写清还差什么' : ''}`).join('\n')}
  {"action": "update", "id": "src/pay", "risk": "high", "why": "…"}；改回跟上级写 "risk": ""。缺的内容是“验收缺口”，check 不通过，写一次知识就补上。
  往高里改马上生效；往低里改要架构师确认才生效，确认前按原来的等级要求。资金、账号、存档、同步、安全这类标高。
划模块、拆模块之前，先用 survey（体检）看那个目录里有哪几块、谁用谁、哪里成环。它只读。

新建模块，目录里可以已有内容：
{"action": "create", "id": "src/battle", "name": "战斗", "layer": "rule", "group": "战斗", "kind": "规则", "summary": "一句话职责",
 "public": ["index.js"], "dependsOn": [{"on": "src/config", "why": "取伤害系数"}],
 "checks": [{"id": "rules", "what": "检查什么", "run": "node .cbim/lint.mjs"}],
 "knowledge": {${Object.keys(SECTIONS).map(key => `"${key}": "…"`).join(', ')}}, "why": "为什么需要这个模块"}

改声明或知识：{"action": "update", "id": "src/battle", "dependsOn": [...], "knowledge": {"standard": "…"}, "why": "…"}
给现有模块加一项职责（先想能不能不新建模块）：{"action": "update", "id": "src/battle", "knowledgeAdd": {"duty": "新加的那一条"}, "why": "为什么归它管"}
  update 能改的声明字段：name、summary、kind、layer、group、public、dependsOn、checks、checkGap、mode、risk，以及说子模块的 layers、arrange、exports、template。往知识的一节后面接一段用 knowledgeAdd: {"standard": "…"}。
只增删或改一条依赖：{"action": "update", "id": "src/battle", "depend": [{"on": "src/config", "why": "新的用途"}], "undepend": ["src/old"], "why": "…"}
知识写在一份 Markdown 里（二级标题是小节名，路径相对工程根，新建和修改都能用；修改时只换文件里出现的那几节，没出现的保持不变）：{"action": "create", …, "knowledgeFile": "drafts/battle.md"}
记一条取舍或纠正，不改结构，不用确认：
{"action": "update", "id": "src/battle", "decision": {"title": "决定了什么", "why": "为什么", "rejected": "没有采用什么", "impact": "影响谁"}}
{"action": "update", "id": "src/battle", "lesson": {"title": "一句话", "wrong": "错在哪", "right": "应该怎样"}}

拆分（模块长大了，架构师要把它分成几个子模块）：
{"action": "split", "id": "client", "why": "…",
 "layers": [{"id": "biz", "name": "业务"}, {"id": "engine", "name": "引擎"}], "exports": ["engine"],
 "children": [{"id": "client/biz", "name": "业务", "layer": "biz", "summary": "…", "public": ["**"], "dependsOn": [{"on": "client/engine", "why": "…"}], "checkGap": "…"},
              {"id": "client/engine", "name": "引擎", "layer": "engine", "summary": "…", "public": ["api/**"], "checkGap": "…"}]}
  children 每一项和 create 的写法一样。不分层就不写 layers；只归类写 "arrange": "group"。拆了以后上级只是容器：还没分下去的文件算它的“其他”，复用上级的 .cbim/（知识、公开面和 lint 跟上级的走）。
  依赖它的模块不用改：把它们用到的子模块写进 exports 公开出来就行。
收回（不需要分那么细了，把子模块并回上级）：{"action": "fold", "id": "client", "children": ["client/engine"], "why": "…"}
  不写 children 就是全部收回，连同更下面的。子模块的刻意行为、标准和记录会带到上级；它们自己的 lint 不带，需要的重新登记。
给子模块定模板（之后按模板新建的子模块不用确认，只等过目）：
{"action": "update", "id": "client/data", "arrange": "group", "why": "…",
 "template": {"what": "一个玩法一个数据模块", "kind": "玩法数据", "public": ["index.js"], "uses": ["client/framework"],
              "checks": [{"id": "shape", "what": "数据模块的格式", "run": "node .cbim/child-lint.mjs"}]},
 "knowledge": {"children": "每个子模块都要遵守的格式、命名和做法"}}
  模板的 lint 在这个模块（上级）的目录里运行，脚本放在它的 .cbim/ 里，用环境变量 CBIM_MODULE 知道正在查哪个子模块。
  按模板新建只要写：{"action": "create", "id": "client/data/fishing", "summary": "…", "why": "…"}，类别、层、公开面和 lint 用模板的。
  子模块自己加 lint、再往下分、或依赖了模板 uses 以外的模块，就超出了模板，要架构师确认。
合并：{"action": "merge", "id": "src/b/a", "into": "src/b", "why": "…"}
  只能并入包含它的模块。内容不在对方目录里的，先用 move 移进去，改好写死的旧路径，再合并。
移动：{"action": "move", "id": "src/a", "to": "src/core/a", "why": "…"}
  目录真的会被移过去，模块树跟着变。引用里写死的旧路径由你改。
注销：{"action": "remove", "id": "src/a", "why": "…"}
不纳入：{"action": "loose", "items": [{"path": "drafts", "why": "…"}]}
工程根这一级：{"action": "project", "summary": "…", "layers": [{"id": "app", "name": "入口", "summary": "…"}, {"id": "rule", "name": "规则"}], "roots": ["Assets/Scripts"], "ignore": ["Library"], "why": "…"}
  层从上到下排列，默认可以用它下面的所有层。uses 写明只能用哪几层；within: false 同层不能互相用；free: true 规则内的新依赖不用确认；observe: true 只观察不拦。
暂不解决的结构问题：{"action": "debt", "keys": ["cycle:a+b"], "why": "为什么现在不修，什么时候修"}
架构师名单是工程一级的结构，要管整个工程的架构师确认。大工程可以让一支子树由它自己的负责人确认：
  负责人在自己的电脑上取得公钥：{"action": "identity", "name": "小王"}
  加进名单并写明他只管哪几支：{"action": "architect", "name": "小王", "key": "他的公钥", "scope": ["Client"], "why": "…"}；不写 scope 就是管整个工程。
  快捷任务（工程里常做的事，全队共用；不是结构，不用确认，也不用写 why）：
  {"action": "shortcut", "label": "新增一张配置表", "prompt": "在 {module} 里照现有的表新增一张配置表：", "on": ["src/config"]}
  label 是按钮上的名字；prompt 是点了以后放进输入框的话，结尾留给用户补充，{module} 会换成他选中的模块；on 不写就是整个工程的。
  同名再写一次是修改；去掉写 {"action": "shortcut", "label": "新增一张配置表", "remove": true}。
  去掉：{"action": "architect", "name": "小王", "remove": true, "why": "…"}
导出待确认的内容发给架构师：{"action": "export"}
确认和驳回只有架构师本人说了才能做：{"action": "confirm", "ids": ["src/battle", "."], "userApproved": true}
  {"action": "reject", "ids": ["src/battle"], "why": "哪里不对、应该怎样", "userApproved": true}

knowledge 的小节，写代码里看不出来的：
${Object.entries(SECTIONS).map(([key, section]) => `- ${key} ${section.title}：${section.hint}`).join('\n')}
checks 暂时写不出来时用 checkGap 说明还差什么。lint 写好以后登记：{"action": "update", "id": "src/battle", "checks": [{"id": "rules", "what": "查什么", "run": "node .cbim/lint.mjs"}]}，原来的 checkGap 会自动清掉。

新建模块必填：id、summary、public、checks 或 checkGap、why；上级那一级分了层时还要 layer。上级有模板时，模板里有的可以不写。其余可省。
- public：别人可以用的文件，相对模块目录，可以用通配符。纯文档或纯配置的模块就写那几份文件，例如 ["规则.md", "*.json"]；全部公开写 ["**"]。
- kind：类别，自由文字（规则、界面、配置、文档……），只用于显示。
- group：同一层里把相关模块归在一起的名字，通常是业务系统名。只影响图上的分组和 map 的 scope 筛选。
- checkGap 和 checks 可以同时有，意思是“已有的 lint 之外还差什么”；清空写 "checkGap": ""。
- 跑得久的 lint 加 "slow": true：平时的 check 和一轮结束时不跑它，check --slow、check --all 和 check --gate 才跑。
- lint 失败时输出很长就只显示开头和结尾，全文存在 .cbim/local/lint/ 里。通过的 lint 想提醒执行方，就输出以“提示：”开头的行，check 会带出来。lint 不要往模块目录里写文件（内容一变结果就过期），要落盘就写到工程的 .cbim/local/。
- checks 的 run 在模块自己的目录里执行，所以脚本放在模块的 .cbim/ 里，写成 node .cbim/lint.mjs。退出码 0 算通过；默认 120 秒超时，用 timeout 改（单位秒）。
  运行时有环境变量 CBIM_ROOT（工程根）、CBIM_MODULE（模块 id）、CBIM_CHANGED（这次变了的文件，JSON 数组）。
- 知识很长时不用塞进 JSON：直接编辑模块的 .cbim/KNOWLEDGE.md（二级标题就是小节名），再用 update 只带 why 说明理由。不补理由的话，架构师看到的是“理由：没有写”，一轮结束时也会被要求补上。上面这几节以外的标题会原样保留，例如“## 怎么用”。

- 模块树永远和文件树一致：一个模块就是一个目录，只拥有这个目录里的内容，子模块的目录一定在上级的目录里面。
  不能把目录之外的内容归给模块。内容散在别处的，先把它移进模块的目录；目录还没整理好的那一块先不单独建模块，留在包住它的大模块里。
- 文件归离它最近的那个带 .cbim/ 的上级目录：子模块目录里的归子模块。有子模块的模块只是容器，只有最下面一级的模块有自己的文件；
  容器目录里没分给子模块的内容，结构图里列成它的「其他」，没有自己的声明，知识、公开面和 lint 跟上级的走。新内容优先放进对得上的子模块。
- layer 写的是上级那一级的层：工程根的层见 map 最外面，模块里的层见 map 里那个模块下面。
- 还没确认过的新模块，继续 update 完善它不用再写 why；已经确认过的模块每次改结构都要写。

写下之后文件立刻落盘，你可以接着干活；但结构部分在架构师确认前只是提议，map 和 read 里会标出来。
层间规则从写下那一刻起就按提议的拦（还没有确认版的层时）；已经确认过的层和规则，在架构师确认新的之前仍按确认版判断，你改了也不生效。每一级都是这样。`;

module.exports = { change, tidy, HELP, ACTIONS: Object.keys(actions) };

},
"view/index.cjs": (module, exports, require) => {
// 把图和知识整理成两种样子：给 AI 读的文字，给面板画的数据。
const graphs = require('../graph/index.cjs');
const { load } = graphs;
const { results } = require('../review/index.cjs');
const { sha, matchesAny, listAll } = require('../files/index.cjs');
const { SECTIONS, ARRANGE, MODES, RISKS, REQUIRE, required, readShortcuts, governs, readHistory } = require('../module/index.cjs');
const { identity, templateText, scopeText } = require('../confirm/index.cjs');
const path = require('node:path');
const fs = require('node:fs');

const places = files => {
  const groups = new Map();
  for (const file of files) {
    const key = file.includes('/') ? file.split('/').slice(0, 2).join('/') + (file.split('/').length > 2 ? '/' : '') : file;
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  return [...groups].sort((a, b) => b[1] - a[1]);
};

const title = unit => unit.kind === 'project' ? '工程结构' : `${unit.template && unit.change === 'new' ? '按模板新建' : {new: '新建', changed: '修改', removed: '删除'}[unit.change]} ${unit.id}「${unit.name}」`;
// 一级里的层按写下的上下顺序排；已确认但被执行方删掉的层仍然算数，排在后面。up 是工程根（'.'）或有子模块的模块。
const layersOf = (graph, up = '.') => {
  const rules = graph.rulesOf(up), now = up === '.' ? graph.project.layers : graph.modules.get(up)?.layers || [];
  return [...new Set([...now.map(layer => layer.id), ...rules.keys()])].map(id => rules.get(id));
};
const ruleOf = (graph, layer, up = '.') => `可以用 ${layer.uses.map(id => graph.rulesOf(up).get(id)?.name || id).join('、') || '无'}${layer.within ? '' : '，同层之间不能互相用'}${layer.observe ? '，只观察不拦' : ''}`;
// 体量：拆不拆、合不合，看的是这个。
// 大数写成“万”：百万文件的工程里，逐位的数字没人读。
const count = (value, unit = '') => value >= 10000 ? `${(value / 10000).toFixed(value >= 100000 ? 0 : 1)} 万${unit}` : `${value}${unit && ' ' + unit}`;
const bytesOf = bytes => bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(1)} GB` : `${(bytes / 1048576).toFixed(bytes >= 10485760 ? 0 : 1)} MB`;
const sizeOf = weight => `${count(weight.files, '个文件')}${weight.lines >= 1000 ? `，${count(weight.lines, '行代码')}` : ''}${weight.bytes >= 1048576 ? `，${bytesOf(weight.bytes)}` : ''}`;
// 管得多严只在和上级不一样的地方写出来。
const modeMark = (graph, id) => { const mode = graph.modeOf(id), up = graph.family.parent(id); return mode !== (up === '.' ? 'strict' : graph.modeOf(up)) ? `【${MODES[mode]}】` : ''; };
// 风险等级同理：只在和上级不一样的地方写出来，子模块跟着上级的不重复标。
const riskMark = (graph, id) => { const risk = graph.riskOf(id), up = graph.family.parent(id); return risk && risk !== (up === '.' ? '' : graph.riskOf(up)) ? `【${RISKS[risk]}】` : ''; };
/** 风险等级从哪一级来：自己写的，还是跟着上级。 */
const riskFrom = (graph, id) => { const from = graph.family.chain(id).reverse().find(one => riskMark(graph, one)); return from && from !== id ? from : ''; };
// 每一档要写齐什么，写成一句话。
const requireText = risk => { const need = REQUIRE[risk];
  return [`知识写齐 ${required(risk).map(key => SECTIONS[key].title).join('、')}${need.contract === 'used' ? '；被别的模块用到的还要写契约' : ''}`,
    need.checks === 'real' ? '必须有能自动跑的 lint（checkGap 不能代替）' : need.checks === 'gap' ? '有 lint，或用 checkGap 写清还差什么' : ''].filter(Boolean).join('；'); };
const REVIEW = {low: '架构师只看结构', medium: '架构师看结构、契约和测试', high: '架构师连实现一起看；测试由另一个会话只看契约来写；定期做重建演练'};
const isSpec = issue => issue.kind === 'spec';
const architectsText = people => people.map(person => `${person.name}${person.scope?.length ? `（${scopeText(person)}）` : ''}`).join('、');
/** 生长提醒写成一句话。只给架构师参考。 */
const signalText = signal => { const item = signal, size = sizeOf({bytes: 0, ...signal});
  return signal.kind === 'split' ? signal.rest ? `${signal.id}「${item.name}」的「${graphs.REST}」（没有分给子模块的内容）有 ${size}，体量大了，可以考虑从里面再拆出子模块（先用体检看从哪里切）`
    : `${signal.id}「${item.name}」自己的内容有 ${size}，体量大了，可以考虑拆出子模块（先用体检看从哪里切）`
    : `${signal.id}「${item.name}」连同 ${signal.kids} 个子模块一共只有 ${size}，分得偏细，可以考虑收回`; };
const openOf = (graph, id) => { const item = graph.modules.get(id); return item.exports.length ? item.exports.join('、') : graph.arrange(id) === 'group' ? '全部' : '无'; };

/** 等确认的改动写成架构师能直接判断的几行。 */
function pendingText(units) {
  return units.flatMap(unit => {
    const items = unit.items.filter(item => unit.needs ? !item.auto : true), plain = items.filter(item => !item.section), sections = items.filter(item => item.section);
    // 同一项被改了几次时，按先后列出每次的理由。
    // 改过几次、最近是哪天写在标题上：全是“新建”时也看得出哪几项最近动过。
    const times = unit.reasons.length > 1 ? `（提议 ${unit.reasons.length} 次，最近 ${unit.reasons.at(-1).at || '不详'}）` : '';
    return [`- ${title(unit)}${times}  [${unit.id}]`, ...unit.reasons.map((item, index) => `    理由${unit.reasons.length > 1 ? `（第 ${index + 1} 次${item.at ? '，' + item.at : ''}${item.changed?.length ? '；动了 ' + item.changed.join('；') : ''}）` : ''}：${item.why}`), ...(unit.reasons.length ? [] : ['    理由：没有写']),
      ...(unit.rejected || []).map(one => `    以前驳回过${one.at ? `（${one.at}）` : ''}：${one.why}`),
      ...(unit.breaks || []).map(text => `    ！这条依赖违反结构规则，确认了检查也不会通过：${text}`),
      ...(plain.some(item => item.lower) ? ['    ！降低了风险等级：确认以后，对它和跟着它的子模块的验收要求随之放宽'] : []), ...plain.map(item => `    · ${item.text}`),
      ...(sections.length ? [`    · 知识写了：${sections.map(item => item.section).join('、')}（全文用 read ${unit.id} 看）`] : [])];
  });
}

/** 只列标题：结束时原样告诉用户用。 */
const pendingTitles = units => units.map(unit => `- ${title(unit)}${unit.reasons.length ? `（${unit.reasons.length > 1 ? `提议 ${unit.reasons.length} 次，` : ''}最近 ${unit.reasons.at(-1).at || '不详'}）` : ''}  [${unit.id}]`);

const short = (text, size = 60) => { const one = String(text).replace(/\s+/g, ' ').trim(); return one.length > size ? one.slice(0, size) + '…' : one; };
const LARGE = 80;
// 容器模块里没有分给子模块的内容：列成一个虚拟的子模块，名字统一叫「其他」，复用上级的 .cbim/。它和别的子模块是兄弟，“→”后面是它用到的兄弟模块。
const restUses = (graph, up) => graph.edges.filter(edge => edge.rest === 'from' && edge.from === up);
const restLine = (graph, rest, pad = '') => { const uses = restUses(graph, rest.up).map(edge => edge.to);
  return `${pad}- 「${rest.name}」（虚拟子模块，复用 ${rest.up} 的 .cbim/）${rest.up} 里没有分给子模块的内容${uses.length ? `  → ${uses.join('、')}` : ''}  〔${sizeOf(rest)}〕`; };
/**
 * 一屏能读完的工程总览，画成一棵树：缩进是上下级，每一级写明子模块之间是分层、平铺还是只归类。
 * scope 写一个模块就只看它这一支；也可以写目录、层或分组。
 */
function map(root, scope = '') {
  const graph = load(root), family = graph.family, want = String(scope || '').trim().replace(/\/+$/, '');
  const mark = new Map(graph.pending.filter(unit => unit.kind === 'module').map(unit => [unit.id, unit.change === 'new' ? (unit.needs ? '（待确认：新建）' : '（按模板新建，等过目）') : unit.needs ? '（有改动待确认）' : '']));
  const all = [...graph.modules.values()];
  let top = '.', only = null;
  if (want && graph.modules.has(want)) top = want;
  else if (want) {
    const hit = all.filter(item => { const layer = graph.layerOf(item.id); return layer?.id === want || layer?.name === want || item.group === want || item.id.startsWith(want + '/'); });
    if (!hit.length) throw Error(`没有找到 ${want}。scope 写模块、目录、层或分组`);
    only = new Set(hit.map(item => item.id));
  }
  // 上级从不依赖子模块：「其他」用兄弟模块，列在「其他」那一行；由对某个上级的声明带着的子模块也不列，只列声明里写的。
  const used = new Map();
  for (const edge of graph.edges) if (edge.rest !== 'from' && !edge.via) (used.get(edge.from) || used.set(edge.from, []).get(edge.from)).push(graph.ends(edge).to);
  // 小工程整棵树都展开；大工程只展开到下一级，再往下点名去看。
  const line = (item, pad) => {
    const kids = family.children(item.id), uses = used.get(item.id) || [];
    return `${pad}- ${item.id}「${item.name}」${modeMark(graph, item.id)}${riskMark(graph, item.id)}${item.summary}${uses.length ? `  → ${uses.join('、')}` : ''}  〔${kids.length ? `${ARRANGE[graph.arrange(item.id)]}，${kids.length} 个子模块，共 ` : ''}${sizeOf(graph.weigh(item.id))}〕${mark.get(item.id) || ''}`;
  };
  const level = (up, pad, more, chosen) => {
    const kids = family.children(up).filter(id => !chosen || chosen.has(id)).map(id => graph.modules.get(id));
    const brief = kids.length > LARGE, rules = graph.rulesOf(up), lines = [];
    const under = item => !family.children(item.id).length ? [] : more > 0 ? level(item.id, pad + '  ', more - 1)
      : [`${pad}  （${family.children(item.id).length} 个子模块${graph.rest(item.id) ? `和「${graphs.REST}」` : ''}没有展开，用 map ${item.id} 看）`];
    const block = list => {
      const groups = new Map();
      for (const item of list) (groups.get(item.group) || groups.set(item.group, []).get(item.group)).push(item);
      return [...groups].flatMap(([group, items]) => brief
        ? [`${pad}- ${group ? `〔${group}〕` : '未分组'}${items.length} 个：${items.slice(0, 6).map(item => item.name).join('、')}${items.length > 6 ? '…' : ''}`]
        : [...(group ? [`${pad}〔${group}〕`] : []), ...items.flatMap(item => [line(item, pad), ...under(item)])]);
    };
    const byDepth = (a, b) => graph.rank(b.id) - graph.rank(a.id) || a.id.localeCompare(b.id);
    const gap = up === '.' ? [''] : [];
    if (rules.size) {
      for (const layer of layersOf(graph, up)) {
        const own = kids.filter(item => item.layer === layer.id).sort(byDepth);
        if (chosen && !own.length) continue;
        lines.push(...gap, `${pad}【${layer.name}】${layer.id}${layer.summary ? '　' + layer.summary : ''}（${ruleOf(graph, layer, up)}）`, ...(own.length ? block(own) : [`${pad}- 还没有模块`]));
      }
      const lost = kids.filter(item => !rules.has(item.layer));
      if (lost.length) lines.push(...gap, `${pad}还没有分层`, ...block(lost));
    } else if (up === '.') {
      const deepest = Math.max(-1, ...kids.map(item => graph.rank(item.id)));
      for (let depth = 0; depth <= deepest; depth++) {
        const own = kids.filter(item => graph.rank(item.id) === depth);
        if (own.length) lines.push('', depth ? `第 ${depth} 级` : '第 0 级（不依赖别的模块）', ...block(own));
      }
    } else lines.push(...block(kids.sort(byDepth)));
    // 只有叶子模块有自己的文件：这一级没分下去的内容列在最后，算它的“其他”。
    const rest = !chosen && graph.rest(up);
    // 分了层的一级里，它不属于哪一层：单独标出来，免得看成最后一层里的模块。
    if (rest) lines.push(...(rules.size ? [`${pad}不在层里`] : []), restLine(graph, rest, pad));
    if (brief) lines.push(...gap, `${pad}这一级模块较多，只列了分组。用 scope 看某一层、某个分组或某个目录，例如 map 的 scope 写 "${kids[0].group || kids[0].layer || kids[0].id}"。`);
    return lines;
  };
  const more = all.length <= LARGE ? 99 : 1;
  const lines = [`工程 ${graph.project.name}${graph.project.summary ? '：' + graph.project.summary : ''}`,
    `架构师：${architectsText(graph.confirmed.architects) || '还没有'}。结构由架构师确认，你写下的结构改动是提议。`];
  if (all.some(item => graph.modeOf(item.id) !== 'strict')) lines.push('标了【只许变好】的那一支：确认时已有的问题不拦，新出现的拦。标了【只观察】的：问题都列出来，都不拦。没标的跟上级，最上面默认严格。');
  if (all.some(item => graph.riskOf(item.id))) lines.push('标了【高风险】【中风险】【低风险】的那一支按风险等级验收：等级越高，要写齐的意图、契约和验证越多（read 一个模块看它要什么）。没标的跟上级；最上面没标的是未分级，不提要求。');
  if (all.some(item => family.parent(item.id) !== '.')) lines.push(`模块是一棵树：缩进表示上下级。有子模块的模块只是容器，文件都在最下面一级的模块里；容器里没分下去的内容列在「${graphs.REST}」。外面只能用上级公开出来的子模块；子模块对外的依赖不能超出上级写明的范围。`);
  if (top !== '.') {
    const item = graph.modules.get(top), up = family.chain(top).slice(0, -1);
    lines.push('', line(item, '').slice(2), ...(up.length ? [`上级：${up.join(' › ')}`] : []),
      `子模块之间：${ARRANGE[graph.arrange(top)]}；对外公开的子模块：${openOf(graph, top)}${item.template ? `；模板：${templateText(item.template)}` : ''}`,
      ...(family.children(top).length ? level(top, '', more) : ['- 没有子模块']));
  } else if (only) {
    // 按目录、层或分组筛出来的：各自放回它上级那一级去看。
    const tops = [...only].filter(id => !only.has(family.parent(id)));
    for (const up of [...new Set(tops.map(id => family.parent(id)))]) {
      lines.push(...(up === '.' ? [] : ['', `在 ${up}「${graph.modules.get(up).name}」里（${ARRANGE[graph.arrange(up)]}）`]), ...level(up, '', more, new Set(tops.filter(id => family.parent(id) === up))));
    }
  } else lines.push(...level('.', '', more));
  if (!all.length) lines.push('', '还没有模块。模块越少越好：先按最大的职责划出几个，用 change 的 create 写成提议，同时继续干活；架构师确认后才算数。');
  const open = graph.issues.filter(issue => !issue.debt), broken = open.filter(issue => !isSpec(issue)), gaps = open.filter(isSpec);
  if (broken.length) lines.push('', '要处理的结构问题', ...broken.slice(0, 20).map(issue => `- ${issue.text}`));
  // 验收缺口按模块收成一行：一个高风险模块缺五样时不占五行。
  if (gaps.length) {
    const byModule = new Map();
    for (const issue of gaps) (byModule.get(issue.ids[0]) || byModule.set(issue.ids[0], []).get(issue.ids[0])).push(issue.key.split(':').pop());
    const name = key => key === 'checks' ? 'lint' : SECTIONS[key].title;
    lines.push('', `验收缺口 ${gaps.length} 项（按风险等级要写齐的意图、契约和验证；read 那个模块看怎么补）`,
      ...[...byModule].sort(([a], [b]) => ({high: 0, medium: 1, low: 2}[graph.riskOf(a)] - {high: 0, medium: 1, low: 2}[graph.riskOf(b)]) || a.localeCompare(b)).slice(0, 20)
        .map(([id, keys]) => `- ${id}【${RISKS[graph.riskOf(id)]}】缺 ${keys.map(name).join('、')}`));
  }
  const waiting = graph.pending.filter(unit => unit.needs);
  if (waiting.length) lines.push('', `等架构师确认 ${waiting.length} 项`, ...waiting.slice(0, 20).map(unit => `- ${title(unit)}`));
  const eased = graph.issues.filter(issue => issue.debt && issue.owners).length, owed = graph.issues.length - open.length - eased;
  if (owed) lines.push('', `已接受的结构债 ${owed} 项，改到相关模块时顺手还。`);
  if (eased) lines.push('', `旧区域里暂不拦的结构问题 ${eased} 项（在只许变好或只观察的模块里）。用 read 看那个模块的“待处理”，改到时顺手减少。`);
  if (graph.signals.length) lines.push('', '生长提醒（给架构师参考；拆不拆、收不收由他定，你不要自己动手）', ...graph.signals.slice(0, 10).map(signal => `- ${signalText(signal)}`));
  if (graph.unclassified.length) {
    lines.push('', `未纳入的文件 ${graph.unclassified.length} 个`, ...places(graph.unclassified).slice(0, 15).map(([place, count]) => `- ${place}${count > 1 ? `（${count}）` : ''}`));
  }
  if (graph.problems.length) lines.push('', ...graph.problems);
  return lines.join('\n');
}

const FULL = 5;
const noteLine = note => note.lesson ? `- ${note.date} ${note.title}。错在：${note.wrong || ''} 应该：${note.right || ''}`
  : `- ${note.date} ${note.title}。${note.why || ''}${note.rejected ? ` 没有采用：${note.rejected}` : ''}${note.impact ? ` 影响：${note.impact}` : ''}`;
const gapName = key => key === 'checks' ? 'lint' : `「${SECTIONS[key].title}」`;
/** 演练结果写成一句话；高风险模块没做过的写明怎么做。 */
const drillText = (graph, id) => { const drill = graph.drillOf(id);
  return drill ? `重建演练：最近一次 ${drill.at}，${drill.passed ? '通过' : '没通过'}${/^重建演练[：:]\s*(通过|没通过|未通过|失败)[。.]?$/.test(drill.title) ? '' : `（${drill.title}）`}${drill.why ? '。' + short(drill.why, 80) : ''}`
    : graph.riskOf(id) === 'high' && !graph.family.children(id).length ? `重建演练：还没做过。规格写齐以后用 read 带 spec 取规格包，在隔离的副本里只凭它重写 ${id}，跑同样的 lint；结果用 change 的 update 带 decision 记下，标题以“重建演练”开头` : ''; };
/** 这个模块按风险等级验收到了哪一步：要什么、还缺什么、lint 和演练的情况。 */
function acceptance(graph, item) {
  const risk = graph.riskOf(item.id), from = riskFrom(graph, item.id), missing = graph.gaps(item.id), container = graph.family.children(item.id).length > 0;
  const lints = results(graph)[item.id] || [], failed = lints.filter(one => one.ok === false), unknown = lints.filter(one => one.ok === null || one.stale);
  return [`## 验收（${RISKS[risk]}${from ? `，跟上级 ${from}` : ''}）`,
    `这一档要写齐：${container ? `${REQUIRE[risk].container.map(key => SECTIONS[key].title).join('、')}（容器只要求这些，别的跟着子模块走）` : requireText(risk)}。审核：${REVIEW[risk]}。`,
    missing.length ? `- 还缺：${missing.map(gapName).join('、')}。补齐之前 check 不通过（见“待处理”）` : '- 规格已写齐',
    ...(container ? [] : [`- lint：${lints.length ? `${lints.length} 条，${failed.length ? `${failed.map(one => one.id).join('、')} 没通过` : unknown.length ? `${unknown.map(one => one.id).join('、')} 还没跑或内容变了，运行 check ${item.id} 就会跑` : '上次都通过'}` : graph.verifiers(item.id).length ? '自己没有' : item.checkGap ? `没有，还差：${item.checkGap}` : '没有'}${graph.verifiers(item.id).length ? `；由 ${graph.verifiers(item.id).join('、')} 的 lint 从外面验证（「验证」点名了它，改这个模块时那边的 lint 跟着跑）` : ''}`]),
    ...[drillText(graph, item.id)].filter(Boolean).map(text => `- ${text}`)];
}

/**
 * 规格包：只给意图、契约和对外的约定，不给实现。给另一个会话用：只看契约写测试，或在隔离的副本里只凭它重写这个模块（重建演练）。
 * 模块里任何内容文件的正文都不出现在这里，只列公开面的名字。
 */
function spec(root, id) {
  const graph = load(root), item = graph.modules.get(String(id || '').replace(/\/+$/, ''));
  if (!item) throw Error(`没有模块 ${id}。现有：${[...graph.modules.keys()].slice(0, 60).join('、') || '无'}`);
  const risk = graph.riskOf(item.id), missing = graph.gaps(item.id), up = graph.family.parent(item.id), parent = graph.modules.get(up);
  const lines = [`# 规格：${item.id}「${item.name}」`, item.summary, risk ? `风险等级：${RISKS[risk]}${riskFrom(graph, item.id) ? `（跟上级 ${riskFrom(graph, item.id)}）` : ''}` : '风险等级：未分级',
    '这份规格只有意图、契约和对外的约定，没有实现。拿到它的会话不要打开这个模块里的文件。'];
  if (missing.length) lines.push('', `！这份规格还缺：${missing.map(gapName).join('、')}。缺的地方，拿到它的人只能猜：先补齐再用它写测试或演练。`);
  else if (!risk) lines.push('', '！这个模块没有标风险等级，规格可能不完整：至少要有「职责」和「契约」，演练才有意义。');
  // 知识里点名了模块自己的、不在公开面的文件：拿到规格包的人看不到它们，“见 events.js”在这里落空。
  const told = [...Object.entries(item.knowledge).filter(([key, text]) => key !== 'children' && typeof text === 'string').map(([, text]) => text), ...(item.knowledge.extra || []).map(extra => extra.body)].join('\n');
  const hidden = item.content.map(file => path.posix.relative(item.id, file.path)).filter(name => !name.startsWith('.cbim/') && !matchesAny(item.public, name) && /\.\w+$/.test(name))
    .filter(name => told.includes(name) || told.includes(path.posix.basename(name)));
  if (hidden.length) lines.push('', `！知识里提到了 ${hidden.join('、')}：它们是实现文件，不在公开面里，拿到这份规格的人看不到。重写要用到的内容（名字、字段、算法、基准值）要写进契约，不能靠“见 ${hidden[0]}”。`);
  const lessons = item.notes.filter(note => note.lesson);
  if (lessons.length) lines.push('', '## 纠正过的错误（重写时不要再犯）', ...lessons.map(noteLine));
  if (parent?.knowledge.children) lines.push('', `## 上级 ${up} 给子模块定的标准`, parent.knowledge.children);
  for (const [key, section] of Object.entries(SECTIONS)) if (key !== 'children' && item.knowledge[key]) lines.push('', `## ${section.title}`, item.knowledge[key]);
  for (const extra of item.knowledge.extra || []) lines.push('', `## ${extra.title}`, extra.body);
  lines.push('', '## 公开面', item.public.length ? `${item.public.join('、')}。重写时保留这些名字和它们对外的行为；别的模块按这些名字用它。` : '没有写，视为全部公开：重写时现有文件的名字都要保留。');
  const uses = graph.edges.filter(edge => edge.from === item.id && edge.rest !== 'from');
  lines.push('', '## 它可以用的模块（只能用公开面，只能依赖它们契约里写的）', ...(uses.length ? uses.map(edge => {
    const to = graph.modules.get(edge.to);
    return `- ${graph.ends(edge).to}「${to.name}」：${edge.why || '没有写用途'}。公开面 ${to.public.join('、') || '全部'}。${to.knowledge.contract ? `契约（里面提到的小节指 ${to.name} 自己的知识，规格包里没有）：\n${to.knowledge.contract.split('\n').map(line => '  ' + line).join('\n')}` : '它没有写契约：只能看它的公开面，用到的行为要先问清楚'}`;
  }) : ['- 不依赖别的模块']));
  const users = graph.edges.filter(edge => edge.to === item.id && edge.rest !== 'to');
  lines.push('', '## 谁在用它（重写后它们不能坏）', users.length ? users.map(edge => graph.ends(edge).from).join('、') : '没有');
  const lints = [...item.checks, ...item.inherited];
  const outside = graph.verifiers(item.id);
  lines.push('', '## 怎么判断做对了', ...lints.map(check => `- lint ${check.id}：${check.what}（在 ${check.from || item.id} 里运行 ${check.run}）`),
    ...outside.map(id => `- ${id} 的 lint 从外面验证它：${[...graph.modules.get(id).checks, ...graph.modules.get(id).inherited].map(check => `${check.id}（${check.what}）`).join('、')}`),
    ...(lints.length || outside.length ? [] : ['- 没有 lint：做没做对只能靠人看。先补检查再演练']),
    ...(users.length ? [`- 依赖它的模块的 lint 也要通过：在工程根运行 node .cbim/cbim.cjs check ${item.id}，会连同下游一起查`] : []));
  lines.push('', '## 两种用法',
    '1. 独立写测试：开一个全新的会话，只给它这份规格，让它按「契约」写测试，不看实现。写好后登记成 lint，测试和实现的盲区就不是同一份。',
    '2. 重建演练（检验规格够不够完整）：',
    `   a. 在隔离的副本里做，例如 git worktree add ../drill-${path.posix.basename(item.id)}，不要在原工程里删东西`,
    `   b. 在副本里删掉 ${item.id} 里除了 .cbim/ 以外的文件${item.checks.length ? '（模块自己的 lint 脚本在 .cbim/ 里，保留）' : ''}`,
    '   c. 开一个全新的会话，只给它这份规格，让它在副本里重写这个模块',
    `   d. 在副本里运行 node .cbim/cbim.cjs check ${item.id}：它自己和下游的 lint 都要通过`,
    `   e. 回到原工程记下结果：{"action": "update", "id": "${item.id}", "decision": {"title": "重建演练：通过（或：没通过）", "why": "哪些 lint 过了、哪里只能猜"}}。没通过的，把重写时只能猜的约定补进「契约」，再演练一次`);
  return lines.join('\n');
}

/** 动手前需要知道的全部：选中模块的知识，加上邻居的公开面。 */
function read(root, ids, only = []) {
  const graph = load(root);
  if (!ids?.length) throw Error('ids 写要读的模块，从结构图（map）里选');
  return ids.map(id => {
    const item = graph.modules.get(id.replace(/\/+$/, ''));
    if (!item) throw Error(`没有模块 ${id}。现有：${[...graph.modules.keys()].slice(0, 60).join('、') || '无'}`);
    const up = graph.family.parent(item.id), parent = graph.modules.get(up), kids = graph.family.children(item.id);
    const layer = graph.layerOf(item.id), unit = graph.pending.find(entry => entry.id === item.id), seal = graph.confirmed.modules[item.id];
    const lines = [`# ${item.id}「${item.name}」`, item.summary,
      parent ? `上级：${graph.family.chain(item.id).slice(0, -1).map(id => `${id}「${graph.modules.get(id).name}」`).join(' › ')}。${graph.exported(item.id) ? `${up} 把它对外公开了` : `${up} 没有把它对外公开，${up} 以外的模块不能直接用它`}；它跨出 ${up} 的依赖不能超出 ${up} 写明的范围。` : '',
      layer ? `层：${layer.name}（${ruleOf(graph, layer, up)}）${item.group ? `　分组：${item.group}` : ''}` : '',
      graph.modeOf(item.id) === 'improve' ? '管得多严：只许变好。确认时已有的问题不拦，你新带来的会拦；改到相关的地方顺手减少旧问题。' : graph.modeOf(item.id) === 'observe' ? '管得多严：只观察。这一支是还没整理的旧区域，问题都列出来但不拦；不要照着这里的旧做法写新东西。' : '',
      seal ? `结构由 ${seal.by} 于 ${seal.at} 确认。${unit ? '之后的改动还没有确认：' : ''}` : '整个模块还没有经过架构师确认，下面的结构是提议。',
      ...(unit && seal ? unit.items.map(entry => `  · ${entry.text}`) : [])].filter(Boolean);
    const lessons = item.notes.filter(note => note.lesson), others = item.notes.filter(note => !note.lesson);
    if (lessons.length) lines.push('', '## 纠正过的错误（先看）', ...lessons.map(noteLine));
    // 上级给子模块定的标准和模板，子模块要照做。
    if (parent?.knowledge.children || parent?.template) lines.push('', `## 上级 ${up} 给子模块定的标准（要遵守）`, ...(parent.template ? [`模板：${templateText(parent.template)}。没有超出模板的子模块不用架构师确认，只等过目。`] : []), ...(parent.knowledge.children ? [parent.knowledge.children] : []));
    if (graph.riskOf(item.id)) lines.push('', ...acceptance(graph, item));
    for (const [key, section] of Object.entries(SECTIONS)) if (item.knowledge[key]) lines.push('', `## ${section.title}`, item.knowledge[key]);
    for (const extra of item.knowledge.extra || []) lines.push('', `## ${extra.title}`, extra.body);
    if (others.length) lines.push('', '## 记录', ...others.slice(0, FULL).map(noteLine));
    if (others.length > FULL) lines.push(`- 更早的 ${others.length - FULL} 条：${others.slice(FULL).map(entry => entry.title).join('；')}（见 ${item.id}/.cbim/NOTES.md）`);
    if (kids.length) lines.push('', `## 子模块 ${kids.length} 个（${ARRANGE[graph.arrange(item.id)]}）`,
      ...(() => {
        const row = id => { const kid = graph.modules.get(id); return `- ${id}「${kid.name}」${kid.summary}（${graph.exported(id) ? '对外公开' : '不对外'}）`; };
        const levels = layersOf(graph, item.id), lost = kids.filter(id => !graph.layerOf(id));
        // 分了层的按层从上到下列，和结构图一致。
        return levels.length ? [...levels.flatMap(one => [`【${one.name}】${one.id}${one.summary ? '　' + one.summary : ''}（${ruleOf(graph, one, item.id)}）`, ...kids.filter(id => graph.layerOf(id) === one).map(row)]), ...(lost.length ? ['还没有分层', ...lost.map(row)] : [])] : kids.map(row);
      })(),
      ...(graph.rest(item.id) ? [...(layersOf(graph, item.id).length ? ['不在层里'] : []), restLine(graph, graph.rest(item.id))] : []),
      `子模块跨出 ${item.id} 的依赖，必须在下面“依赖”写明的范围之内。${item.template ? `按模板新建子模块：${templateText(item.template)}` : ''}`);
    lines.push('', `## 公开面`, item.public.join('、') || '没有写，视为全部公开');
    // 上级只是容器，不依赖子模块：「其他」用到的兄弟模块另列一节。
    const uses = graph.edges.filter(edge => edge.from === item.id && edge.rest !== 'from'), mates = restUses(graph, item.id);
    lines.push('', '## 依赖', ...(uses.length ? uses.map(edge => {
      const to = graph.modules.get(edge.to);
      return `- ${graph.ends(edge).to}：${edge.why || '没有声明'}${edge.via ? `（由对 ${edge.via} 的声明带着）` : ''}。公开面 ${to.public.join('、') || '全部'}${edge.refs.length || !item.content.length ? '' : '（代码里没有字面引用，属正常：可能是拼接路径、资产或约定）'}`;
    }) : ['不依赖别的模块']));
    if (mates.length) lines.push('', graph.rest(item.id) ? `## 「${graphs.REST}」用到的兄弟模块` : '## lint 读到的子模块',
      `兄弟之间的依赖，不用声明。不是 ${item.id} 依赖子模块：上级只是容器，从不依赖子模块。`, ...mates.map(edge => `- ${edge.to}${edge.refs.length ? `（${edge.refs.length} 处引用）` : ''}`));
    const users = graph.edges.filter(edge => edge.to === item.id), outer = users.filter(edge => edge.rest !== 'to'), inner = users.filter(edge => edge.rest === 'to');
    lines.push('', '## 谁在用', outer.length ? `${outer.map(edge => graph.ends(edge).from).join('、')}。改公开面会影响它们` : inner.length ? '外面没有' : '没有',
      ...(inner.length ? [`它的「${graphs.REST}」被兄弟模块用到：${inner.map(edge => edge.from).join('、')}。改公开面会影响它们`] : []));
    const lints = [...item.checks, ...item.inherited];
    lines.push('', '## lint', ...(lints.length ? [...lints.map(check => `- ${check.id}：${check.what}（${check.run}${check.timeout ? `，限时 ${check.timeout} 秒` : ''}${check.slow ? '，慢：平时不跑' : ''}${check.from ? `；来自上级 ${check.from} 的模板，在 ${check.from} 的目录里运行` : ''}）`), ...(item.checkGap ? [`还要补的：${item.checkGap}`] : [])] : [`没有。${item.checkGap}`]));
    const files = item.content.map(file => file.path);
    // 有子模块的模块只是容器：它名下的文件就是还没分给子模块的那些，算它的“其他”。
    lines.push('', `## 内容 ${kids.length ? files.length ? `「${graphs.REST}」${sizeOf(graph.weigh(item.id).own)}（没有分给子模块的；连子模块共 ${sizeOf(graph.weigh(item.id))}）` : `都在子模块里（共 ${sizeOf(graph.weigh(item.id))}）` : sizeOf(graph.weigh(item.id).own)}`, ...files.slice(0, 40).map(file => `- ${file}`));
    if (files.length > 40) lines.push(`- 另外 ${files.length - 40} 个`);
    const trouble = graph.issues.filter(issue => issue.ids.includes(item.id));
    if (trouble.length) lines.push('', '## 待处理', ...trouble.map(issue => `- ${issue.text}${issue.debt ? /^只(许变好|观察)/.test(issue.debt) ? `（暂不拦。${issue.debt}）` : `（已接受：${issue.debt}）` : ''}`));
    if (!only.length) return lines.join('\n');
    // 只看点名的几节：标题里含有这个词就算。开头的简介总是带上。
    const blocks = [];
    for (const line of lines) { if (line.startsWith('## ')) blocks.push([line]); else if (blocks.length) blocks.at(-1).push(line); }
    const head = lines.slice(0, lines.findIndex(line => line.startsWith('## '))).filter(Boolean);
    const chosen = blocks.filter(block => only.some(word => block[0].includes(word)));
    if (!chosen.length) throw Error(`${item.id} 没有标题里带“${only.join('”或“')}”的小节。现有：${blocks.map(block => block[0].slice(3)).join('、')}`);
    return [...head, ...chosen.flatMap(block => ['', ...block])].join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
  }).join('\n\n---\n\n');
}

const mine = graph => { const person = identity(); return Boolean(person && graph.confirmed.architects.some(item => item.key === person.publicKey)); };
/** 这台电脑上的人能不能确认这一项：只管几支的架构师只能定自己那几支。 */
const can = (graph, unit) => { const person = identity(), me = person && graph.confirmed.architects.find(item => item.key === person.publicKey);
  return Boolean(me) && governs(me, unit.id) && (unit.replaces || []).every(id => governs(me, id)); };

/** 面板画图用。不含知识正文，选中后再取。graph 是已经读好的图，不给就读一遍。 */
function snapshot(root, graph = load(root)) {
  const checks = results(graph);
  const state = new Map(graph.pending.map(unit => [unit.id, !unit.needs ? 'seen' : unit.change === 'new' ? 'new' : 'changed']));
  const data = {
    project: {name: graph.project.name, summary: graph.project.summary, files: graph.files.length,
      architects: graph.confirmed.architects.map(person => person.name), team: graph.confirmed.architects.map(person => ({name: person.name, scope: person.scope || []})), mine: mine(graph)},
    shortcuts: readShortcuts(root),
    signals: graph.signals.map(signal => ({...signal, text: signalText(signal)})),
    layers: layersOf(graph).map(layer => ({...layer, uses: layer.uses.map(id => graph.rules.get(id)?.name || id)})),
    arrange: graph.arrange('.'),
    modules: [...graph.modules.values()].map(item => {
      const own = checks[item.id], kids = graph.family.children(item.id), weight = graph.weigh(item.id);
      return {id: item.id, name: item.name, summary: item.summary, kind: item.kind, layer: graph.layerOf(item.id) ? item.layer : '', group: item.group,
        parent: graph.family.parent(item.id), exported: graph.exported(item.id),
        // 有子模块的才带这一级的排法和规则。
        ...(kids.length ? {kids: kids.length, arrange: graph.arrange(item.id), template: Boolean(item.template), total: weight.files,
          layers: layersOf(graph, item.id).map(layer => ({...layer, uses: layer.uses.map(id => graph.rulesOf(item.id).get(id)?.name || id)}))} : {}),
        depth: graph.rank(item.id), files: item.content.length, bytes: weight.bytes, lines: weight.lines, state: state.get(item.id) || 'ok',
        mode: graph.modeOf(item.id), ownMode: Boolean(modeMark(graph, item.id)),
        // 风险等级、还缺几样、高风险的有没有演练过：面板靠它们让架构师一眼看出该把注意力放在哪里。
        risk: graph.riskOf(item.id), ownRisk: Boolean(riskMark(graph, item.id)), gaps: graph.gaps(item.id).length,
        drill: graph.drillOf(item.id) ? (graph.drillOf(item.id).passed ? 'passed' : 'failed') : graph.riskOf(item.id) === 'high' && !kids.length ? 'never' : '',
        lint: !own.length ? 'none' : own.some(check => check.ok === false) ? 'failed' : own.some(check => check.ok === null || check.stale) ? 'stale' : 'passed',
        issues: graph.issues.filter(issue => !issue.debt && issue.ids.includes(item.id)).length,
        debt: graph.issues.filter(issue => issue.debt && issue.ids.includes(item.id)).length};
    }),
    edges: graph.edges.map(edge => ({from: edge.from, to: edge.to, rest: edge.rest, level: edge.level, a: edge.a, b: edge.b, why: edge.why, declared: edge.declared, implied: edge.implied, refs: edge.refs.length,
      cycle: edge.cycle, violation: Boolean(edge.violation)})),
    issues: graph.issues.map(({kind, key, ids, text, fix, debt}) => ({kind, key, ids, text, fix, debt})),
    pending: graph.pending.map(unit => ({...unit, title: title(unit), mine: can(graph, unit)})),
    unclassified: {count: graph.unclassified.length, places: places(graph.unclassified).slice(0, 60)},
    history: readHistory(root, 30), problems: graph.problems,
  };
  return {...data, revision: sha(JSON.stringify(data), ...[...graph.modules.values()].map(item => item.digest + item.contentDigest))};
}

const lintsByGraph = new WeakMap();
function lintsOf(graph) {
  if (!lintsByGraph.has(graph)) lintsByGraph.set(graph, results(graph));
  return lintsByGraph.get(graph);
}
function detail(root, id, graph = load(root)) {
  const item = graph.modules.get(id);
  if (!item) throw Error('这个模块已经不在了');
  // 对方是上级时，说的是上级的「其他」：它和这个模块是兄弟。
  const side = (edge, other, rest) => ({id: other, name: graph.modules.get(other).name + (rest ? ` 的「${graphs.REST}」` : ''), why: edge.why, declared: edge.declared, violation: Boolean(edge.violation),
    refs: edge.refs.slice(0, 20).map(ref => `${ref.from}:${ref.line} → ${ref.to}`), more: Math.max(0, edge.refs.length - 20)});
  const seal = graph.confirmed.modules[id], unit = graph.pending.find(entry => entry.id === id);
  const up = graph.family.parent(id), parent = graph.modules.get(up), kids = graph.family.children(id), weight = graph.weigh(id);
  return {id, name: item.name, summary: item.summary, kind: item.kind, layer: graph.layerOf(id)?.name || '', group: item.group, public: item.public, checkGap: item.checkGap,
    path: graph.family.chain(id).slice(0, -1).map(one => ({id: one, name: graph.modules.get(one).name})), exported: graph.exported(id),
    size: sizeOf(weight.own), total: kids.length ? sizeOf(weight) : '', rest: graph.rest(id) ? sizeOf(graph.rest(id)) : '', mode: MODES[graph.modeOf(id)], ownMode: Boolean(modeMark(graph, id)), modeFrom: (() => { const from = graph.family.chain(id).reverse().find(one => modeMark(graph, one)); return from && from !== id ? from : ''; })(),
    signal: graph.signals.filter(signal => signal.id === id).map(signal => signalText(signal))[0] || '',
    // 验收：按风险等级要写齐什么、还缺什么、审核看到哪一层、演练做了没有。未分级的模块没有这一块。
    risk: graph.riskOf(id) ? {level: graph.riskOf(id), name: RISKS[graph.riskOf(id)], from: riskFrom(graph, id), own: Boolean(riskMark(graph, id)),
      need: kids.length ? `${REQUIRE[graph.riskOf(id)].container.map(key => SECTIONS[key].title).join('、')}（容器只要求这些，别的跟着子模块走）` : requireText(graph.riskOf(id)),
      review: REVIEW[graph.riskOf(id)], missing: graph.gaps(id).map(gapName), verifiers: graph.verifiers(id), drill: drillText(graph, id),
      drillState: graph.drillOf(id) ? (graph.drillOf(id).passed ? 'passed' : 'failed') : graph.riskOf(id) === 'high' && !kids.length ? 'never' : ''} : null,
    inherited: parent && (parent.knowledge.children || parent.template) ? {from: up, name: parent.name, standard: parent.knowledge.children || '', template: parent.template ? templateText(parent.template) : ''} : null,
    children: kids.length ? {arrange: ARRANGE[graph.arrange(id)], open: openOf(graph, id), template: item.template ? templateText(item.template) : '',
      layers: layersOf(graph, id).map(layer => ({name: layer.name, rule: `${layer.summary ? layer.summary + '。' : ''}${ruleOf(graph, layer, id)}`})),
      list: kids.map(one => ({id: one, name: graph.modules.get(one).name, summary: graph.modules.get(one).summary, layer: graph.layerOf(one)?.name || '', exported: graph.exported(one)}))} : null,
    confirmed: seal ? {by: seal.by, at: seal.at} : null, pending: unit ? {...unit, title: title(unit), mine: can(graph, unit)} : null,
    sections: [...Object.entries(SECTIONS).map(([key, section]) => ({title: section.title, body: item.knowledge[key] || ''})), ...(item.knowledge.extra || [])],
    lessons: item.notes.filter(note => note.lesson), notes: item.notes.filter(note => !note.lesson),
    // 大模块有几十万个文件，只把开头的一段发给面板。
    checks: lintsOf(graph)[id], files: item.content.slice(0, 300).map(file => file.path), fileCount: item.content.length,
    // 上级只是容器，不依赖子模块：「其他」和兄弟模块之间的往来单独列。
    uses: graph.edges.filter(edge => edge.from === id && edge.rest !== 'from').map(edge => side(edge, edge.to, edge.rest === 'to')),
    usedBy: graph.edges.filter(edge => edge.to === id && edge.rest !== 'to').map(edge => side(edge, edge.from, edge.rest === 'from')),
    restUses: restUses(graph, id).map(edge => side(edge, edge.to)), restUsedBy: graph.edges.filter(edge => edge.to === id && edge.rest === 'to').map(edge => side(edge, edge.from)),
    issues: graph.issues.filter(issue => issue.ids.includes(id)).map(({kind, text, fix, debt}) => ({kind, text, fix, debt}))};
}

function checked(report, gate = false) {
  const waiting = report.pending.filter(unit => unit.needs), seen = report.pending.filter(unit => !unit.needs);
  const lines = [report.ok ? (gate && !report.gate ? '检查通过，但还不能合入：有结构改动等架构师确认' : '通过') : '没有通过'];
  // 指定了模块时先说它自己过没过，再说被它带着一起查的下游。
  if (report.asked) {
    const bad = id => report.failed.some(item => item.module === id) || report.issues.some(issue => issue.ids[0] === id);
    const below = report.scope.filter(id => !report.asked.includes(id)), broken = below.filter(bad);
    lines.push(`你查的 ${report.asked.map(id => `${id}：${bad(id) ? '没通过' : '通过'}`).join('，')}。${below.length ? `依赖它的下游 ${below.length} 个模块也一起查了（改了上游，下游可能要跟着改）：${broken.length ? `${broken.join('、')} 没通过，其余通过。只想知道自己的模块过没过，加 --own` : '都通过'}。` : ''}`);
  }
  for (const item of report.failed) lines.push(`- lint ${item.module} / ${item.id}：${short(item.what, 50)}\n${item.output}`);
  // 一个模块有几条 lint、只有一部分没过时，其余几条过没过也要看得出来。
  for (const one of report.lints || []) if (one.good.length) lines.push(`${one.module} 的 ${one.bad.length + one.good.length} 条 lint：${one.bad.join('、')} 没过；${one.good.join('、')} 通过。`);
  for (const issue of report.issues.filter(one => !isSpec(one))) lines.push(`- ${issue.text}。${issue.fix}。 [${issue.key}]`);
  // 验收缺口单独一段：它不是结构被弄坏了，是按风险等级该写的意图、契约和验证还没写。
  const gaps = report.issues.filter(isSpec);
  if (gaps.length) lines.push(`验收缺口 ${gaps.length} 项（按风险等级要写齐的意图、契约和验证。写知识是结构改动，写下就算补上，等架构师确认）：`, ...gaps.map(issue => `- ${issue.text}。${issue.fix}。 [${issue.key}]`));
  // 不在任何模块里的文件不受规则和 lint 管，架构师在结构图上也看不到它归谁：每次检查都说出来。
  if (report.unclassified?.length) {
    lines.push(`不属于任何模块的文件 ${report.unclassified.length} 个：${places(report.unclassified).slice(0, 8).map(([place, count]) => `${place}${count > 1 ? `（${count}）` : ''}`).join('、')}。它们不受任何模块的规则和 lint 管：放进职责对得上的现有模块；现有模块都装不下时提议新建一个，并说明理由。`);
  }
  // 一个模块有几条 lint 时，各自跑没跑、用了多久都要看得出来。
  if (report.runs?.length) lines.push(`运行了 lint：${report.runs.map(one => `${one.module}（${one.checks.map(check => `${check.id} ${check.seconds} 秒`).join('、')}）`).join('、')}。`);
  for (const one of report.hints || []) lines.push(`lint ${one.module} / ${one.id} 通过，留了提示：`, ...one.lines.map(line => `  ${line}`));
  if (report.reused.length) lines.push(`沿用上次结果的 lint：${report.reused.join('、')}（这个模块和它依赖的上游模块的文件、声明都没变；要重跑加 --all）。`);
  if (report.withoutChecks.length) lines.push(`还没有 lint：${report.withoutChecks.join('、')}（写好检查脚本后，用 change 的 update 带 checks 登记）`);
  if (report.skipped?.length) lines.push(`慢的 lint 这次没有跑：${report.skipped.map(one => `${one.module}（${one.ids.join('、')}）`).join('、')}。提交前或需要时用 check --slow 跑。`);
  if (report.elsewhere) lines.push(`这次只看了 ${report.scope.join('、')}。范围之外还有 ${report.elsewhere} 个结构问题，不带模块名运行 check 看。`);
  if (report.debt) lines.push(`已接受或暂不拦的结构问题 ${report.debt} 项${report.eased ? `（其中 ${report.eased} 项在只许变好或只观察的旧区域里）` : ''}。`);
  if (waiting.length) {
    // 项数多时只列标题，免得把检查结果挤到看不见。
    // 有分支架构师时，只写这几项实际由谁确认，并在每项后面写明。
    const able = report.architects.filter(name => waiting.some(unit => (unit.who || [name]).includes(name)));
    const brief = waiting.length > 8, who = able.join('、') || report.architects.join('、') || '还没有';
    const by = unit => report.architects.length > 1 && unit.who?.length && unit.who.length < report.architects.length ? `（由 ${unit.who.join('、')} 确认）` : '';
    if (report.asked) {
      // 只查某几个模块时不把全部待确认项再列一遍，只说和它们有关的。
      const mine = waiting.filter(unit => report.asked.includes(unit.id));
      lines.push('', `等架构师（${who}）确认 ${waiting.length} 项，${mine.length ? `其中你查的模块 ${mine.length} 项：${mine.map(title).join('；')}` : '都不在你查的模块里'}。不拦你继续做，但确认前不能合入主干。全部用 pending --titles 看；结束时把它们告诉用户，不要自己确认。`);
    } else lines.push('', `等架构师（${who}）确认 ${waiting.length} 项。不拦你继续做，但确认前不能合入主干（check --gate 不通过）。结束时把这些告诉用户，不要自己确认；每项改了什么、为什么，用 pending 看（pending <模块> 只看一项，pending --today 只看今天提的，分得清哪些是这次加的）：`,
      ...(brief ? [waiting.map(title).join('；')] : waiting.map(unit => `- ${title(unit)}  [${unit.id}]${by(unit)}${unit.reasons.length ? '：' + short(unit.reasons[0].why, 80) : ''}`)));
    // 没写理由的，架构师没法判断：直接告诉执行方怎么补。
    const silent = waiting.filter(unit => !unit.reasons.length && unit.kind === 'module');
    if (silent.length) lines.push(`其中 ${silent.length} 项没有写理由（${silent.map(unit => unit.id).join('、')}）：架构师只看理由来判断。用 change 的 update 只带 why 补上：{"action": "update", "id": "${silent[0].id}", "why": "为什么要这样改"}`);
  }
  if (seen.length) lines.push('', `在架构师定的规则之内、等过目 ${seen.length} 项：${seen.map(title).join('；')}`);
  if (report.signals?.length) lines.push('', '生长提醒（给架构师参考，结束时告诉用户；拆不拆、收不收由他定，你不要自己动手）：', ...report.signals.slice(0, 6).map(signal => `- ${signalText(signal)}`));
  if (report.cleared) lines.push('', `清掉了 ${report.cleared} 条过时的理由：对应的改动已经不在等确认了（.cbim/proposals/ 里对应的文件删掉了，和这次的改动一起提交）。`);
  return [...lines, ...report.problems].join('\n');
}

/** 写入之后的回执：写了什么、接着要处理什么、等确认的有没有因此变多。 */
function written(result) {
  const list = ids => ids.join('、');
  const fresh = result.fresh || [], merged = (result.proposed || []).filter(id => !fresh.includes(id));
  const noted = result.noted || [];
  // 架构师刚做完决定：回执说的是他的决定，不能再写成“提议，等确认”。
  if (result.decided) {
    const left = result.pending ? `还有 ${result.pending} 项等确认` : '现在没有等确认的结构改动';
    return [result.decided === 'confirm' ? `已确认 ${result.touched.length} 项：${list(result.touched)}。${left}。`
      : `已驳回 ${result.touched.length} 项：${list(result.touched)}。结构文件已经退回确认过的样子，理由留在记录里，下一个执行方会先看到。${left}。`,
    ...noted, ...(result.follow.length ? ['接着处理：', ...result.follow.map(item => `- ${item}`)] : [])].join('\n');
  }
  if (result.plain) return [...(noted.length > 1 ? ['已记下，结构没有变：', ...noted.map(item => `- ${item}`)] : [`已记下。${noted.join('')}。结构没有变。`]), ...(result.follow.length ? ['接着处理：', ...result.follow.map(item => `- ${item}`)] : [])].join('\n');
  const lines = [result.unchanged ? `没有改动：写的内容和 ${list(result.touched)} 原来的一模一样，文件没有变化。` : `已写下${result.touched.length ? ' ' + list(result.touched) : ''}。文件已经落盘；结构部分是提议，架构师确认后才算数。`,
    ...(result.moved?.length ? ['这次动了：', ...result.moved.map(item => `- ${item}`)] : []), ...(result.noted || []), ...(result.follow.length ? ['接着处理：', ...result.follow.map(item => `- ${item}`)] : [])];
  if (result.pending) {
    const parts = [];
    if (fresh.length) parts.push(`这次新增 ${fresh.length} 项（${list(fresh)}）`);
    if (merged.length) parts.push(`这次写的内容并进了本来就在等确认的 ${merged.length} 项（${list(merged)}），总数没有因此增加`);
    lines.push(`等架构师确认的结构改动现在共 ${result.pending} 项：${parts.join('；') || '这次没有新增'}。继续做你的事，结束时把它们告诉用户。`);
  }
  return lines.join('\n');
}

/** 体检结果写成架构师和 AI 都能直接用的几段：多大、谁用谁、哪里成环、从哪里切。 */
function survey(root, options = {}) {
  const data = graphs.survey(root, options), here = data.dir || '工程根', label = name => name || '（直接放在这里的文件）';
  const kinds = part => part.kinds.map(one => `${one.kind} ${count(one.count, '个')}`).join('、');
  const lines = [`体检 ${here}：${sizeOf(data.total)}，分成 ${data.parts.length} 块。读了 ${data.seconds} 秒。只读，没有改任何东西。`];
  if (data.isModule) lines.push(`${data.dir} 已经是模块。下面是它里面各个目录的情况，拆不拆由架构师定。`);
  lines.push('', '各块的体量（从大到小）', ...data.parts.slice(0, 40).map(part => `- ${label(part.name)}：${sizeOf(part)}（${kinds(part)}）${part.uses || part.usedBy ? `；用别的块 ${count(part.uses, '处')}，被别的块用 ${count(part.usedBy, '处')}` : '；和别的块没有引用'}` +
    (data.adopted ? (part.owners.length ? `；归 ${part.owners.join('、')}${part.more ? ` 等 ${part.owners.length + part.more} 个模块` : ''}` : '') + (part.loose ? `${part.owners.length ? '，' : '；'}${count(part.loose, '个文件')}还没归到模块` : '') : '')));
  if (data.parts.length > 40) lines.push(`- 另外 ${data.parts.length - 40} 块较小，没有列出`);
  if (data.pairs.length) lines.push('', '块和块之间的引用（从多到少）', ...data.pairs.slice(0, 30).map(pair => `- ${label(pair.from)} → ${label(pair.to)}：${count(pair.count, '处')}`), ...(data.pairs.length > 30 ? [`- 另外 ${data.pairs.length - 30} 对较少，没有列出`] : []));
  else lines.push('', '块和块之间没有读到引用。');
  if (data.loops.length) {
    lines.push('', '互相引用、成了环的', ...data.loops.slice(0, 12).map(group => `- ${group.map(label).join(' ⇄ ')}`));
    lines.push('', '要变成单向，引用少的这一边最省事（照下面“从上到下”的顺序，这些是反着的引用）', ...data.wrong.slice(0, 20).map(pair => `- ${label(pair.from)} → ${label(pair.to)}：${pair.count} 处，例如 ${pair.samples.join('；')}`),
      ...(data.wrong.length > 20 ? [`- 另外 ${data.wrong.length - 20} 对`] : []));
  } else if (data.pairs.length) lines.push('', '没有成环：引用已经是单向的。');
  const linked = data.order.filter(name => !data.alone.includes(name));
  if (linked.length > 1) lines.push('', `按引用方向从上到下排（上面的用下面的）：${linked.map(label).join(' › ')}`);
  if (data.bottom.length) lines.push(`只被别人用、自己不用别的块（适合放最下面）：${data.bottom.map(label).join('、')}`);
  if (data.top.length) lines.push(`只用别人、没有被别的块用（适合放最上面）：${data.top.map(label).join('、')}`);
  if (data.heavy) lines.push('这个工程资产很多，资产的内容没有读：资产用了哪些脚本和别的资产，这里看不到。下面“没有引用”只说明没有代码引用它，资产那几块怎么切要问熟悉它的人。');
  if (data.alone.length) lines.push(`和别的块没有引用（可以先单独圈成一个模块，最好切）：${data.alone.slice(0, 30).map(label).join('、')}${data.alone.length > 30 ? ` 等 ${data.alone.length} 块` : ''}`);
  if (data.outside.uses.length || data.outside.usedBy.length) lines.push('', `${here} 和外面：${[data.outside.uses.length && `它用了 ${data.outside.uses.slice(0, 8).map(([name, times]) => `${name}（${count(times, '处')}）`).join('、')}`,
    data.outside.usedBy.length && `用它的有 ${data.outside.usedBy.slice(0, 8).map(([name, times]) => `${name}（${count(times, '处')}）`).join('、')}`].filter(Boolean).join('；')}`);
  lines.push('', '怎么用这份结果：模块越少越好，先按最大的职责圈成几个，不要一个目录建一个。体量撑不住、要不同的人把关、或需要不同规则的那几块才单独成模块。再往里看，体检它的子目录。',
    ...(data.sharp ? ['C# 的引用是按类型名推断的，同名的类型可能连错：数量可以参考，切之前看一眼例子。'] : []),
    '读不出来的引用（拼出来的路径、反射、资产之间的关系）不在这里，问架构师。');
  return lines.join('\n');
}

// ---- 面板的文件树和文件内容
// 文件树就是 CBIM 读到的文件：版本管理忽略的、引擎生成的、.cbim/local/ 都不在里面。一个目录一项：子目录在前，文件在后，按名字排（数字按大小）。
const collator = new Intl.Collator('en', {numeric: true, sensitivity: 'base'});
// 和 Cindy 的文件树一样：不分大小写，数字按大小。
const byName = (a, b) => collator.compare(a.toLowerCase(), b.toLowerCase()) || (a < b ? -1 : a > b ? 1 : 0);
// Cindy 的文件树从不列出的文件。
const unseen = name => name === '.DS_Store' || name === 'Thumbs.db' || name.endsWith('.meta') || name.endsWith('.xdt-tmp');
const trees = new WeakMap(), outside = new Map();
// 不用 git、又只读了一部分目录的工程（常见的是 Perforce 上的大工程）：范围外的文件另外列一遍，只要名字，一分钟内复用。
function outsideOf(root, graph) {
  if (!graph.scoped) return [];
  const held = outside.get(root);
  if (held && Date.now() - held.at < 60000) return held.files;
  const known = new Set([...graph.files, ...(graph.others || [])].map(file => file.path));
  const files = listAll(root).filter(name => !known.has(name)).map(name => ({path: name}));
  outside.set(root, {at: Date.now(), files});
  return files;
}
function treeOf(graph, root) {
  if (trees.has(graph)) return trees.get(graph);
  const dirs = new Map([['', {d: new Set(), f: []}]]);
  const dirOf = at => {
    let entry = dirs.get(at);
    if (entry) return entry;
    dirs.set(at, entry = {d: new Set(), f: []});
    const cut = at.lastIndexOf('/');
    dirOf(cut < 0 ? '' : at.slice(0, cut)).d.add(at.slice(cut + 1));
    return entry;
  };
  const extra = root ? outsideOf(root, graph) : [];
  for (const file of [...graph.files, ...(graph.others || []), ...extra]) { const cut = file.path.lastIndexOf('/'); if (unseen(file.path.slice(cut + 1))) continue; dirOf(cut < 0 ? '' : file.path.slice(0, cut)).f.push([file.path.slice(cut + 1), file.size]); }
  const list = new Map();
  for (const [at, entry] of dirs) list.set(at, [[...entry.d].sort(byName), entry.f.sort((a, b) => byName(a[0], b[0]))]);
  const tree = {dirs: list, files: graph.files.length + (graph.others || []).length + extra.length, revision: sha(...[...list].map(([at, [d, f]]) => at + '\n' + d.join('/') + '\n' + f.map(one => one[0]).join('/')))};
  trees.set(graph, tree);
  return tree;
}
/** 面板一次读到的：图、画图的数据、文件树的版本。图留在后台给 detail 和 tree 复用，点模块时不必把工程再读一遍。 */
function board(root) {
  const graph = load(root);
  return {graph, snapshot: snapshot(root, graph), tree: treeOf(graph, root).revision};
}
/**
 * 文件树：从 dir 开始一层层往下给，超过 budget 个条目就停，没给的目录列在 more 里，点开时再要。
 * dirs 每项是 [目录, 子目录名, [[文件名, 大小]]]。
 */
function tree(graph, dir = '', budget = 150000) {
  const {dirs, revision, files} = treeOf(graph), out = [], more = [], queue = [String(dir || '')];
  if (!dirs.has(queue[0])) throw Error('没有这个目录：' + queue[0]);
  let count = 0;
  while (queue.length) {
    const at = queue.shift(), [subs, own] = dirs.get(at);
    if (out.length && count + subs.length + own.length > budget) { more.push(at, ...queue); break; }
    out.push([at, subs, own]);
    count += subs.length + own.length;
    for (const name of subs) queue.push(at ? at + '/' + name : name);
  }
  return {revision, files, dirs: out, more};
}
const IMAGES = {png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml', avif: 'image/avif'};
const TEXT_LIMIT = 2 * 1024 * 1024, IMAGE_LIMIT = 6 * 1024 * 1024;
/**
 * 面板上看一个文件。只能看工程里的文件：绝对路径、..、.git 里面、链接到工程外的都拒绝。
 * kind：text（超过 2 MB 只给前 2 MB，truncated 为真）、image（6 MB 以内，base64）、binary、large（图片太大）、missing。
 */
/** 工程里的一个路径在磁盘上的真实位置；不在了给 null。绝对路径、..、.git 里面、链接到工程外的都拒绝。空路径是工程目录本身，只有 folder 为真时允许。 */
const VAULT = /^\.(git|svn|hg)$/i;
function inside(root, name, folder) {
  const rel = String(name || '').replaceAll('\\', '/');
  // Windows 会去掉名字末尾的点和空格：".git." 也是 .git。冒号是盘符或数据流。
  const bad = rel.startsWith('/') || rel.includes(':') || (rel && rel.split('/').some(part => !part || part === '.' || part === '..' || VAULT.test(part.replace(/[. ]+$/, ''))));
  if ((!rel && !folder) || bad) throw Error('只能看工程里的文件：' + rel);
  let real, base;
  try { real = fs.realpathSync.native(path.join(root, rel)); base = fs.realpathSync.native(root); } catch { return null; }
  const inner = path.relative(base, real);
  if (inner === '..' || inner.startsWith('..' + path.sep) || path.isAbsolute(inner) || inner.split(path.sep).some(part => VAULT.test(part))) throw Error('只能看工程里的文件：' + rel);
  return real;
}
/**
 * 面板上打开“显示隐藏的目录”时，按目录直接读磁盘：依赖、引擎生成的目录不在图里，要看时一层层读。
 * 一次最多 100 个目录，每个最多 5000 项。
 */
function list(root, dirs) {
  const items = {};
  for (const dir of (Array.isArray(dirs) ? dirs : []).slice(0, 100).map(String)) {
    try {
      const real = inside(root, dir, true);
      if (!real) { items[dir] = {error: '不在了'}; continue; }
      const subs = [], files = [];
      for (const entry of fs.readdirSync(real, {withFileTypes: true}).slice(0, 5000)) {
        if (VAULT.test(entry.name) || unseen(entry.name)) continue;
        if (entry.isDirectory()) subs.push(entry.name);
        else if (entry.isFile()) { let size; try { size = fs.statSync(path.join(real, entry.name)).size; } catch { /* 刚被删掉。 */ } files.push([entry.name, size]); }
      }
      items[dir] = [subs.sort(byName), files.sort((a, b) => byName(a[0], b[0]))];
    } catch (error) { items[dir] = {error: error.message}; }
  }
  return {items};
}
function file(root, name, seen) {
  const rel = String(name || '').replaceAll('\\', '/'), real = inside(root, rel);
  if (!real) return {path: rel, kind: 'missing'};
  const stat = fs.statSync(real);
  if (!stat.isFile()) throw Error('不是文件：' + rel);
  const ext = rel.slice(rel.lastIndexOf('.') + 1).toLowerCase(), info = {path: rel, size: stat.size, modified: stat.mtimeMs};
  // 面板带着它画着的那一版来问：没变就不传内容。
  if (seen && seen === `${stat.size}:${stat.mtimeMs}`) return {...info, kind: 'same'};
  if (IMAGES[ext] && ext !== 'svg') return stat.size > IMAGE_LIMIT ? {...info, kind: 'large'} : {...info, kind: 'image', mime: IMAGES[ext], data: fs.readFileSync(real).toString('base64')};
  const length = Math.min(stat.size, TEXT_LIMIT), bytes = Buffer.alloc(length), handle = fs.openSync(real, 'r');
  try { fs.readSync(handle, bytes, 0, length, 0); } finally { fs.closeSync(handle); }
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'be' : '';
  if (!wide && bytes.subarray(0, 8000).includes(0)) return {...info, kind: 'binary'};
  let text = wide === 'le' ? bytes.subarray(2).toString('utf16le') : wide === 'be' ? Buffer.from(bytes.subarray(2, 2 + ((length - 2) & ~1))).swap16().toString('utf16le') : bytes.toString('utf8').replace(/^\uFEFF/, '');
  const truncated = stat.size > TEXT_LIMIT;
  // 截在半个字符上时去掉最后那个坏字。
  if (truncated) text = text.replace(/\uFFFD$/, '');
  return {...info, kind: 'text', text, truncated, ...(ext === 'svg' && !truncated ? {mime: IMAGES.svg, data: bytes.toString('base64')} : {})};
}

module.exports = { map, read, spec, snapshot, detail, checked, pendingText, pendingTitles, written, survey, board, tree, file, list };

},
"cli/index.cjs": (module, exports, require) => {
// 命令行入口，和插件用同一套规则。
const fs = require('node:fs');
const view = require('../view/index.cjs');
const { check } = require('../review/index.cjs');
const { change, tidy, HELP } = require('../change/index.cjs');
const { findRoot, today } = require('../module/index.cjs');
const { load } = require('../graph/index.cjs');

const USAGE = `用法：
  map [模块、目录、层或分组]   看结构图（一棵树）；带名字时展开那一支
  read <模块…>                 读模块的知识；--only 怎么用,刻意行为 只看这几节
  read <模块> --spec           只取规格包（不含实现）：给另一个会话独立写测试，或做重建演练
  survey [目录]                体检：这个目录下面各块多大、谁用谁、哪里成环、从哪里切；只读
  check [--all] [模块…]        检查结构和 lint
  check --gate                 提交前用：还有结构改动等架构师确认时失败
  pending [模块…]              列出等架构师确认的改动
  pending --today              只看今天提的；--since 2026-01-31 只看那天及之后提的
  pending --titles             只列标题
  change <请求.json 或 ->      写下结构改动（提议）。单独运行 change 看请求怎么写
  confirm <模块…|.|--all>      架构师本人在终端里确认
  reject <模块…|.> --why 理由  架构师本人在终端里驳回`;

async function main([command, ...args]) {
  try {
    if (command === 'change' && (!args.length || /^(?:--)?help$|^-h$/.test(args[0]))) return console.log(HELP);
    if (args.some(item => /^(?:--help|-h)$/.test(item))) command = undefined;
    const root = findRoot(process.cwd());
    if (!root) throw Error('当前目录不在接入了 CBIM 的工程里');
    const flags = args.filter(item => item.startsWith('--')), names = args.filter(item => !item.startsWith('--'));
    const report = result => console.log(view.written(result));
    if (command === 'map') console.log(view.map(root, names[0]));
    else if (command === 'survey') console.log(view.survey(root, {dir: names[0] || ''}));
    else if (command === 'read' && flags.includes('--spec')) {
      if (names.length !== 1) throw Error('read --spec 一次只取一个模块的规格包，例如 read src/pay --spec');
      console.log(view.spec(root, names[0]));
    }
    else if (command === 'read') {
      const at = args.indexOf('--only'), inline = flags.find(item => item.startsWith('--only='));
      const only = (inline ? inline.slice(7) : at >= 0 ? args[at + 1] || '' : '').split(/[,，、]/).map(word => word.trim()).filter(Boolean);
      if ((at >= 0 || inline) && !only.length) throw Error('--only 后面写小节的名字，例如 --only 怎么用,刻意行为');
      console.log(view.read(root, names.filter(name => at < 0 || name !== args[at + 1]), only));
    }
    else if (command === 'check') {
      const gate = flags.includes('--gate'), result = await check(root, {all: flags.includes('--all'), slow: gate || flags.includes('--slow'), own: flags.includes('--own'), ids: names});
      console.log(view.checked({...result, cleared: tidy(root, result)}, gate));
      if (!result.ok || (gate && !result.gate)) process.exitCode = 1;
    } else if (command === 'pending') {
      const at = args.indexOf('--since'), inline = flags.find(item => item.startsWith('--since='));
      const since = flags.includes('--today') ? today() : inline ? inline.slice(8) : at >= 0 ? args[at + 1] : '';
      if ((at >= 0 || inline) && !/^\d{4}-\d{2}-\d{2}$/.test(since || '')) throw Error('--since 后面写日期，例如 --since 2026-01-31');
      const all = load(root).pending, want = names.filter(name => name !== since).map(name => name.replace(/\/+$/, ''));
      const units = all.filter(unit => (!want.length || want.includes(unit.id)) && (!since || unit.reasons.some(item => (item.at || '') >= since)));
      const scope = [want.join('、'), since && `${since} 起`].filter(Boolean).join('，');
      console.log(units.length ? [...(since ? [`${since} 起提过的 ${units.length} 项（全部共 ${all.length} 项）：`] : []), ...(flags.includes('--titles') ? view.pendingTitles(units) : view.pendingText(units))].join('\n')
        : scope ? `${scope} 没有等确认的结构改动（全部共 ${all.length} 项）` : '没有等确认的结构改动');
    } else if (command === 'change') {
      const request = JSON.parse(fs.readFileSync(names[0] && names[0] !== '-' ? names[0] : 0, 'utf8'));
      if ([request].flat().some(one => ['confirm', 'reject'].includes(one?.action))) throw Error('确认和驳回由架构师本人做：在终端里运行 confirm 或 reject，或在 Cindy 的 CBIM 面板里点');
      const result = change(root, request);
      if (result.proposal) console.log(JSON.stringify(result.proposal)); else report(result);
    } else if (command === 'confirm' || command === 'reject') {
      // 由脚本或 AI 代跑的终端不算本人。
      if (!process.stdin.isTTY) throw Error('确认和驳回要架构师本人在终端里运行。你是执行方：把待确认的内容告诉用户，由用户决定');
      const at = args.indexOf('--why');
      report(change(root, {action: command, userApproved: true, all: flags.includes('--all'), why: at >= 0 ? args[at + 1] : undefined,
        ids: names.filter(name => at < 0 || name !== args[at + 1])}));
    } else throw Error(USAGE);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { main };

}
};
function load(name) {
  if (held[name]) return held[name].exports;
  if (!parts[name]) throw Object.assign(Error('没有 ' + name), {code: 'MODULE_NOT_FOUND'});
  const module = held[name] = {exports: {}};
  parts[name](module, module.exports, spec => spec.startsWith('../') ? load(spec.slice(3)) : native(spec));
  return module.exports;
}
load('cli/index.cjs').main(process.argv.slice(2));
