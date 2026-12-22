const { makePlan } = require('../src/remoteMake');
const assert = require('node:assert/strict');
const path = require('path');
const root = path.resolve('UACS');
const cfg = { protocol: 'sftp', host: 'example.test', port: 22, username: 'test',
  context: 'Source/New_Server', remotePath: '/srv/example/Source/New_Server', password: 'unused' };
const plan = name => makePlan(root, path.join(root, cfg.context, name), cfg);
const args = plan('ExampleProject').args;
assert.deepEqual(args.slice(0,-1), ['-tt','-p','22','-l','test',cfg.host]);
assert.ok(args.at(-1).startsWith("bash -ilc '"));
assert.ok(args.at(-1).includes('cd -- "$1" || exit 1'));
assert.ok(args.at(-1).includes('exec make'));
assert.ok(args.at(-1).endsWith(" uacs-make '/srv/example/Source/New_Server/ExampleProject'"));
assert.throws(() => plan('../outside'));
assert.match(plan("a'b").args.at(-1), /a'\\''b/);
assert.throws(() => makePlan(root, root, {...cfg, host: '-oProxyCommand'}));
