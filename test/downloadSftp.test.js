const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { downloadSftp } = require('../src/sftpTarget');

test('download only the selected file and preserve local changes', async t => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'uacs-download-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const target = path.join(root, 'src', 'Demo', '示例.cpp');
  const config = path.join(root, '.vscode', 'sftp.json');
  for (const f of [target, config]) fs.mkdirSync(path.dirname(f), {recursive:true});
  fs.writeFileSync(config, JSON.stringify({protocol:'sftp',host:'example.test',context:'src',remotePath:'/srv'}));
  const local = Buffer.from('d6d0cec40d0a','hex');
  const server = Buffer.from('d6d0cec4310a','hex');
  fs.writeFileSync(target, local);
  let approve, backup, prompts = 0;
  const api = {
    Uri:{file:f=>f}, extensions:{getExtension:()=>({})},
    workspace:{isTrusted:true,textDocuments:[],getWorkspaceFolder:()=>({uri:{fsPath:root}})},
    window:{
      showWarningMessage:async()=>{ prompts++; return approve?.(); },
      showInformationMessage:async(_,action)=>action
    },
    commands:{executeCommand:(cmd,f)=>{assert.equal(cmd,'revealFileInOS');backup=f;}}
  };
  const run = (bytes=server) => downloadSftp(api,{kind:'file',resource:target},{fsPath:root},async (_,cfg,dest)=>{
    assert.equal(dest,'/srv/Demo/示例.cpp');
    return bytes;
  });
  await run(local);
  assert.equal(prompts,0);
  await run();
  assert.deepEqual(fs.readFileSync(target),local);
  api.workspace.textDocuments.push({uri:target,isDirty:true});
  await assert.rejects(run(),/未保存/);
  api.workspace.textDocuments=[];
  approve=()=>{fs.writeFileSync(target,'new');return '下载并覆盖';};
  await assert.rejects(run(),/已变化/);
  assert.equal(fs.readFileSync(target,'utf8'),'new');
  assert.equal(backup,undefined);
  fs.writeFileSync(target,local);
  approve=()=> '下载并覆盖';
  await run();
  assert.deepEqual(fs.readFileSync(target),server);
  assert.deepEqual(fs.readFileSync(backup),local);
  assert.deepEqual(fs.readdirSync(path.dirname(target)),['示例.cpp']);
});
