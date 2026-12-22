const fs = require('fs');
const path = require('path');

function sftpTarget(vscode, node) {
  const target = node && node.resource && path.normalize(node.resource);
  if (!target || node.kind !== 'file' || !fs.statSync(target).isFile()) throw Error('请选择本地文件');
  const uri = vscode.Uri.file(target);
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (!folder) throw Error('请先打开文件所在的 UACS 工作区');
  const root = folder.uri.fsPath;
  const file = path.join(root, '.vscode', 'sftp.json');
  const readConfig = () => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const original = readConfig();
  const cfg = JSON.parse(original);
  if (cfg.protocol !== 'sftp' || !cfg.host || !cfg.remotePath || cfg.profiles || cfg.remote) throw Error('请使用单一 SFTP 配置');
  const rel = path.relative(path.resolve(root, cfg.context || '.'), target);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw Error('文件不在 SFTP 映射目录内');
  const dest = path.posix.join(cfg.remotePath, ...rel.split(path.sep));
  const ext = vscode.extensions.getExtension('Natizyskunk.sftp');
  if (!ext) throw Error('请安装并启用 Natizyskunk SFTP');
  return { uri, ext, target, cfg, dest, original, readConfig };
}

function decode(data) {
  const bom = data[0] === 239 && data[1] === 187 && data[2] === 191;
  try {
    return new TextDecoder(bom ? 'utf-8' : 'gbk', { fatal: true }).decode(data);
  } catch {
    throw Error('文件无法按 GBK 解码，请确认本地和服务器文件的编码');
  }
}

async function remoteBytes(vscode, cfg, dest) {
  const ssh = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'OpenSSH', 'ssh.exe') : '/usr/bin/ssh';
  const settings = require('./passwordBuild').sshSettings(vscode, cfg, ssh);
  if (!settings) throw Error('请检查 SFTP 插件及 SSH known_hosts 中的服务器记录');
  const { Client, port, verify } = settings;
  const password = cfg.password || (!cfg.privateKeyPath && await vscode.window.showInputBox({
    prompt: 'SFTP 密码 ' + cfg.username + '@' + cfg.host, password: true, ignoreFocusOut: true
  }));
  if (!password && !cfg.privateKeyPath) return;
  const auth = cfg.privateKeyPath ? { privateKey: fs.readFileSync(cfg.privateKeyPath), passphrase: cfg.passphrase } : { password };
  const client = new Client();
  try {
    return await new Promise((resolve, reject) => {
      client.on('error', reject);
      client.once('close', () => reject(Error('SFTP 连接已关闭')));
      client.once('ready', () => client.sftp((error, sftp) => {
        if (error) return reject(error);
        sftp.readFile(dest, (err, bytes) => err ? reject(Error(dest + '：' + err.message)) : resolve(bytes));
      }));
      client.connect({ host: cfg.host, port, username: cfg.username, hostVerifier: verify, readyTimeout: 15000, ...auth });
    });
  } finally { client.end(); }
}

function registerDiff(vscode, context) {
  const snapshots = new Map();
  const scheme = 'uacs-code-diff';
  let sequence = 0;
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(scheme, {
      provideTextDocumentContent: uri => snapshots.get(uri.toString())
    }),
    vscode.workspace.onDidCloseTextDocument(doc => snapshots.delete(doc.uri.toString()))
  );
  return async (name, remote, local, dirty) => {
    const id = ++sequence;
    function snapshot(side, text) {
      const uri = vscode.Uri.from({ scheme, path: '/' + id + '/' + side + '/' + name });
      snapshots.set(uri.toString(), text.replace(/\r\n/g, '\n'));
      return uri;
    }
    const left = snapshot('server', remote);
    const right = snapshot('local', local);
    try {
      await vscode.commands.executeCommand('vscode.diff', left, right,
        name + ' · 服务器 ↔ 本地' + (dirty ? '（未保存）' : ''));
    } catch (error) {
      snapshots.delete(left.toString());
      snapshots.delete(right.toString());
      throw error;
    }
  };
}

async function compareSftp(vscode, node, show, fetchBytes = remoteBytes) {
  if (!vscode.workspace.isTrusted) throw Error('请在受信任的工作区中对比');
  const { uri, target, cfg, dest, original, readConfig } = sftpTarget(vscode, node);
  const bytes = await fetchBytes(vscode, cfg, dest);
  if (!bytes) return;
  if (readConfig() !== original) throw Error('配置已变化，请重新对比');
  const doc = vscode.workspace.textDocuments.find(d => d.uri.toString() === uri.toString() && d.isDirty);
  const local = doc ? doc.getText() : decode(fs.readFileSync(target));
  await show(path.basename(target), decode(bytes), local, !!doc);
}

async function downloadSftp(vscode, node, storage, fetchBytes = remoteBytes) {
  if (!vscode.workspace.isTrusted) throw Error('请在受信任的工作区中下载');
  const { uri, target, cfg, dest, original, readConfig } = sftpTarget(vscode, node);
  function checkLocal() {
    if (vscode.workspace.textDocuments.some(d => d.isDirty && d.uri.toString() === uri.toString()))
      throw Error('本地文件有未保存修改，请先保存再下载');
    if (!fs.lstatSync(target).isFile()) throw Error('只能覆盖普通文件');
    if (readConfig() !== original) throw Error('服务器配置已变化，请重新下载');
  }
  checkLocal();
  const before = fs.readFileSync(target);
  const bytes = await fetchBytes(vscode, cfg, dest);
  if (!bytes) return;
  function checkUnchanged() {
    checkLocal();
    if (!fs.readFileSync(target).equals(before)) throw Error('本地文件已变化，已取消覆盖');
  }
  checkUnchanged();
  if (bytes.equals(before)) {
    vscode.window.showInformationMessage('本地文件与服务器一致，无需下载。');
    return;
  }
  const choice = await vscode.window.showWarningMessage('下载并覆盖本地文件？', {
    modal: true, detail: cfg.host + ':' + (cfg.port || 22) + dest + '\n→ ' + target +
      '\n本地 ' + before.length + ' 字节，服务器 ' + bytes.length + ' 字节。覆盖前将备份原文件。'
  }, '下载并覆盖');
  if (choice !== '下载并覆盖') return;
  checkUnchanged();
  const dir = path.join(storage.fsPath, 'download-backups');
  fs.mkdirSync(dir, {recursive:true});
  const backup = path.join(fs.mkdtempSync(path.join(dir, Date.now() + '-')), path.basename(target));
  fs.writeFileSync(backup, before, {flag:'wx'});
  const temp = path.join(path.dirname(target), '.uacs-' + require('crypto').randomUUID() + '.tmp');
  const fd = fs.openSync(temp, 'wx', fs.statSync(target).mode);
  try {
    try { fs.writeFileSync(fd, bytes); } finally { fs.closeSync(fd); }
    checkUnchanged();
    fs.renameSync(temp, target);
  } catch (error) {
    fs.rmSync(temp, {force:true});
    throw error;
  }
  const action = await vscode.window.showInformationMessage('已下载 ' + path.basename(target) + '，原文件已备份。', '查看备份');
  if (action === '查看备份') await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(backup));
}

module.exports = { downloadSftp, sftpTarget, compareSftp, registerDiff };
