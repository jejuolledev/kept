// Offline manifest check with Atlassian's own validator (@forge/manifest), which
// `forge lint` also uses. Runs without forge login.
const path = require('path');
let m;
try { m = require(path.join(__dirname, '..', 'node_modules/@forge/cli/node_modules/@forge/manifest')); } catch { m = require('@forge/manifest'); }
(async () => {
  const res = await m.validate(false, path.join(__dirname, '..', 'manifest.yml'));
  const errs = res.errors || [];
  for (const e of errs) console.log(`${e.level || 'error'}: ${e.message}${e.reference ? ` (${e.reference})` : ''}${e.line ? ` line ${e.line}` : ''}`);
  console.log(res.success ? 'manifest OK' : `manifest has ${errs.length} problem(s)`);
  process.exit(res.success ? 0 : 1);
})();
