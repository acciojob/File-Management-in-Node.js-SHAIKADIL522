const fs = require('fs');
const path = require('path');

const SKIP_DIRS = new Set(['node_modules', '.git']);

function findJsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...findJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out.sort();
}

// if src[i] starts a string or comment, return index after it, else i
function skipNonCode(src, i) {
  const c = src[i], n = src[i + 1];
  if (c === '/' && n === '/') {
    const e = src.indexOf('\n', i);
    return e === -1 ? src.length : e;
  }
  if (c === '/' && n === '*') {
    const e = src.indexOf('*/', i + 2);
    return e === -1 ? src.length : e + 2;
  }
  if (c === '"' || c === "'" || c === '`') {
    let j = i + 1;
    while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
    return j + 1;
  }
  return i;
}

// i = index of an opening ( [ {  → returns index just after its match
function matchBracket(src, i) {
  let depth = 0;
  while (i < src.length) {
    const skipped = skipNonCode(src, i);
    if (skipped !== i) { i = skipped; continue; }
    const c = src[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return src.length;
}

// arrow with expression body: read until ; or newline at depth 0
function expressionEnd(src, i) {
  let depth = 0;
  while (i < src.length) {
    const skipped = skipNonCode(src, i);
    if (skipped !== i) { i = skipped; continue; }
    const c = src[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      if (depth === 0) return i;
      depth--;
    } else if (depth === 0 && (c === ';' || c === '\n')) return i;
    i++;
  }
  return src.length;
}

function extractFromSource(src, fileName) {
  const found = [];

  // function name(...) { }
  const declRe = /(?<![\w$.])((?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\()/g;
  let m;
  while ((m = declRe.exec(src))) {
    // skip `x = function name(` — handled by the variable pattern below
    if (/=\s*$/.test(src.slice(Math.max(0, m.index - 20), m.index))) continue;
    const parenStart = m.index + m[1].length - 1;
    const bodyStart = src.indexOf('{', matchBracket(src, parenStart));
    if (bodyStart === -1) continue;
    found.push({ name: m[2], start: m.index, end: matchBracket(src, bodyStart) });
  }

  // const name = function(...) {}   /   (...) => ...   /   x => ...
  const varRe = /(?<![\w$.])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(function\b[^(]*\(|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/g;
  while ((m = varRe.exec(src))) {
    const kind = m[2];
    let end;
    if (kind.startsWith('function')) {
      const parenStart = m.index + m[0].length - 1;
      const bodyStart = src.indexOf('{', matchBracket(src, parenStart));
      if (bodyStart === -1) continue;
      end = matchBracket(src, bodyStart);
    } else {
      let j = m.index + m[0].length;
      while (/\s/.test(src[j])) j++;
      end = src[j] === '{' ? matchBracket(src, j) : expressionEnd(src, j);
    }
    found.push({ name: m[1], start: m.index, end });
  }

  return found
    .sort((a, b) => a.start - b.start)
    .map((f) => ({
      name: f.name,
      definition: src.slice(f.start, f.end).trim(),
      file: fileName,
    }));
}

function extractFunctions(directoryPath) {
  if (!fs.existsSync(directoryPath) || !fs.statSync(directoryPath).isDirectory()) {
    throw new Error(`Invalid directory path: ${directoryPath}`);
  }
  const results = [];
  for (const file of findJsFiles(directoryPath)) {
    const src = fs.readFileSync(file, 'utf8');
    results.push(...extractFromSource(src, path.basename(file)));
  }
  return results;
}

if (require.main === module) {
  try {
    console.log(JSON.stringify(extractFunctions(process.argv[2]), null, 2));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

module.exports = extractFunctions;