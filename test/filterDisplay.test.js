const assert = require('node:assert/strict');
const { displayFilterName } = require('../src/model');
assert.equal(displayFilterName('Demo%28中文目录%29'), 'Demo(中文目录)');
assert.equal(displayFilterName('普通目录 100%'), '普通目录 100%');
assert.equal(displayFilterName('%2528'), '%28');
