const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

function hostVerifier(entries) {
  const keys = entries.split(/\r?\n/).map(line => line.trim().split(/\s+/))
    .filter(parts => parts.length >= 3 && !parts[0].startsWith('#'));
  if (keys.some(parts => parts[0].startsWith('@'))) throw Error('特殊主机密钥记录，请使用系统 SSH');
  if (!keys.length) throw Error('未找到服务器主机密钥，请先用系统 SSH 核对服务器身份');
  return key => keys.some(parts => parts[2] === key.toString('base64'));
}

function sshSettings(vscode, cfg, ssh) {
  const ext = vscode.extensions.getExtension('Natizyskunk.sftp');
  if (!ext) return null;
  const lib = path.join(ext.extensionPath, 'node_modules', 'ssh2');
  let Client;
  try { Client = require(lib).Client; } catch { return null; }
  const port = Number(cfg.port || 22);
  const host = port === 22 ? cfg.host : '[' + cfg.host + ']:' + port;
  let entries;
  try {
    entries = execFileSync(path.join(path.dirname(ssh), process.platform === 'win32' ? 'ssh-keygen.exe' : 'ssh-keygen'),
      ['-F', host, '-f', path.join(os.homedir(), '.ssh', 'known_hosts')], { encoding: 'utf8', windowsHide: true });
  } catch { return null; }
  const verify = hostVerifier(entries);
  return { Client, port, verify };
}

function passwordBuild(vscode, cfg, command, ssh) {
  const settings = sshSettings(vscode, cfg, ssh);
  if (!settings) return null;
  const { Client, port, verify } = settings;
  return new vscode.CustomExecution(async () => {
    const output = new vscode.EventEmitter();
    const exit = new vscode.EventEmitter();
    const client = new Client();
    let stream, done = false;
    function finish(code, message) {
      if (done) return;
      done = true;
      if (message) output.fire('\r\n' + message + '\r\n');
      client.end();
      exit.fire(code);
    }
    return {
      onDidWrite: output.event, onDidClose: exit.event,
      close() { if (!done) { done = true; client.destroy(); } },
      handleInput(data) { if (data === '\x03' && stream) stream.write(data); },
      open(size) {
        client.on('error', err => finish(1, err.level === 'client-authentication'
          ? 'SSH 登录失败，请检查 SFTP 用户名和密码。' : err.message));
        client.on('close', () => finish(1, 'SSH 连接已关闭'));
        client.on('ready', () => {
          client.exec(command, { pty: { cols: size?.columns || 100, rows: size?.rows || 30, term: 'xterm' } }, (err, channel) => {
            if (err) return finish(1, err.message);
            stream = channel;
            for (const source of [channel, channel.stderr]) {
              source.setEncoding('utf8');
              source.on('data', text => output.fire(text));
              source.on('error', e => finish(1, e.message));
            }
            channel.on('close', code => finish(code ?? 1));
          });
        });
        try {
          client.connect({ host: cfg.host, port, username: cfg.username, password: cfg.password,
            hostVerifier: verify, readyTimeout: 15000 });
        } catch (err) { finish(1, err.message); }
      }
    };
  });
}
module.exports = { passwordBuild, hostVerifier, sshSettings };
