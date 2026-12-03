// Bundles the REAL project source (not copies) into one browser script with a tiny module system.
// Usage: node build.cjs <outfile> <browserKey> <entryFile>      (React, react-dom and scheduler come from the project's node_modules)
const { tool, extra, ROOT } = require('./tools.cjs'); const ts = tool('typescript'); const fs = require('fs'), path = require('path');
const [out, KEY, ENTRY] = [process.argv[2], process.argv[3] ?? 'TESTKEY', path.resolve(process.argv[4])];
const SRC = path.join(ROOT, 'src'), STUBS = path.join(__dirname, 'stubs');
const tr = (file, text) => ts.transpileModule(text.replace(/import\.meta\.env\.VITE_API_URL/g, "'http://api.test'"),
  { fileName: file, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const mods = {}; const stub = { 'lucide-react': path.join(STUBS, 'lucide-react.js'), 'react-router-dom': path.join(STUBS, 'react-router-dom.js') };
const resolve = (req, from) => stub[req] || (req.startsWith('.') ? path.resolve(path.dirname(from), req) : require.resolve(req, { paths: [path.dirname(from), path.join(ROOT, 'node_modules'), ...extra] }));
function add(file) {
  if (mods[file]) return;
  const mine = file === ENTRY || file.startsWith(SRC + path.sep);
  const code = mine ? tr(file, fs.readFileSync(file, 'utf8')) : fs.readFileSync(file, 'utf8');
  const deps = {}; mods[file] = { code, deps };
  for (const m of code.matchAll(/require\(["']([^"']+)["']\)/g)) { if (deps[m[1]]) continue; const r = resolve(m[1], file); deps[m[1]] = r; add(r); }
}
add(ENTRY);
let js = 'window.process={env:{NODE_ENV:"development"}};(function(){var defs={},cache={};\n';
for (const [f, m] of Object.entries(mods)) js += `defs[${JSON.stringify(f)}]=[function(module,exports,require){${m.code}\n},${JSON.stringify(m.deps)}];\n`;
js += `function load(id){if(cache[id])return cache[id].exports;var d=defs[id];if(!d)throw new Error("missing module "+id);var module=cache[id]={exports:{}};d[0](module,module.exports,function(r){return load(d[1][r])});return module.exports}load(${JSON.stringify(ENTRY)});})();`;
fs.writeFileSync(out, js); console.log('bundled', Object.keys(mods).length, 'modules ->', out);
