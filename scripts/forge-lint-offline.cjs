// Runs Atlassian's own Forge linters (@forge/lint, the code behind `forge lint`)
// in client-side mode, without forge login. Checks handlers, scopes, manifest.
const path = require('path');
const fs = require('fs');
const root = path.join(__dirname, '..');
const req = (n) => { try { return require(path.join(root, 'node_modules/@forge/cli/node_modules', n)); } catch { return require(n); } };
const { lint, reportLintResults, problemCount } = req('@forge/lint');
const yaml = req('yaml');

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return files(p);
    return /\.(js|jsx|ts|tsx)$/.test(d.name) ? [p] : [];
  });
}

(async () => {
  process.chdir(root);
  const manifest = yaml.parse(fs.readFileSync('manifest.yml', 'utf8'));
  const logger = { info: console.log, warn: console.log, error: console.log, debug: () => {}, trace: () => {}, success: console.log };
  const statsig = { getDeprecatedRuntimes: async () => [], checkGate: async () => false };
  const results = await lint(files('src'), manifest, 'development', logger, statsig, { linter: { mode: 'client-side' } });
  reportLintResults(logger, results, true);
  const c = problemCount(results);
  console.log(`errors=${c.errors} warnings=${c.warnings}`);
  process.exit(c.errors ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
