const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { sftpTarget, compareSftp, registerDiff } = require('../src/sftpTarget');

test('compare the selected file only, using the upload mapping', async t => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'uacs-diff-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = path.join(root, '.vscode', 'sftp.json');
  const file = path.join(root, 'Source', 'New_Server', 'APP_Crane', '示例.cpp');
  const node = { kind: 'file', resource: file };
  for (const f of [config, file]) fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(file, 'local');
  fs.writeFileSync(config, JSON.stringify({protocol:'sftp', host:'example.test',
    context:'Source/New_Server', remotePath:'/srv/example/Source/New_Server'}));
  const gbk = Buffer.from('d6d0cec40d0a','hex');
  fs.writeFileSync(file, gbk);
  let provider, close;
  const calls = [];
  const api = {
    Uri: {file: f => f, from: o => o.path},
    workspace: { isTrusted:true, textDocuments:[], getWorkspaceFolder:()=>({uri:{fsPath:root}}),
      registerTextDocumentContentProvider: (_,p)=>provider=p, onDidCloseTextDocument: fn=>close=fn },
    extensions:{getExtension:()=>({})},
    commands:{executeCommand:(...args)=>calls.push(args)}
  };
  const show = registerDiff(api,{subscriptions:[]});
  const fetch = async (_,cfg,dest) => {
    assert.equal(dest,'/srv/example/Source/New_Server/APP_Crane/示例.cpp');
    return Buffer.from('d6d0cec40a','hex');
  };
  await compareSftp(api,node,show,fetch);
  const [cmd,left,right] = calls[0];
  assert.equal(cmd,'vscode.diff');
  const text = uri => provider.provideTextDocumentContent(uri);
  assert.equal(text(left),'中文\n');
  assert.equal(text(right),text(left));
  close({uri:left});
  assert.equal(text(left),undefined);
  api.workspace.textDocuments.push({uri:file,isDirty:true,getText:()=> '未保存'});
  await compareSftp(api,node,show,fetch);
  assert.equal(text(calls[1][2]),'未保存');
  await assert.rejects(compareSftp(api,{kind:'file',resource:config},show,fetch));
  await assert.rejects(compareSftp(api,{kind:'project',resource:root},show,fetch));
  await assert.rejects(compareSftp(api,node,show,async()=>{fs.appendFileSync(config,' ');return gbk;}));
  assert.equal(calls.length,2);
  assert.deepEqual(fs.readFileSync(file),gbk);
});
