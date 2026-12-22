const path = require('path');

function quoteShell(value) {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

function makePlan(root, project, cfg) {
  if (cfg.protocol !== 'sftp' || cfg.profiles || cfg.remote ||
      !cfg.remotePath?.startsWith('/') || /[\x00-\x1f]/.test(cfg.remotePath))
    throw Error('远程编译需要单一 SFTP 配置和绝对远程路径');
  const port = Number(cfg.port ?? 22);
  if (!Number.isInteger(port) || port < 1 || port > 65535 ||
      !cfg.host || !/^[a-zA-Z0-9:][a-zA-Z0-9._:-]*$/.test(cfg.host) ||
      !cfg.username || !/^[\w.@-]+$/.test(cfg.username))
    throw Error('请检查 SFTP 主机、用户名和端口');
  const rel = path.relative(path.resolve(root, cfg.context || '.'), project);
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel))
    throw Error('项目不在 SFTP 映射目录内');
  const dir = path.posix.join(cfg.remotePath, ...rel.split(path.sep));
  const args = ['-tt', '-p', String(port), '-l', cfg.username];
  if (cfg.privateKeyPath) args.push('-i', cfg.privateKeyPath);
  // Match an interactive SSH login so build variables from the user's profile are exported.
  const script = [
    'cd -- "$1" || exit 1',
    'if [[ -z "$IPLATURE" ]] && grep -q IPLATURE Makefile; then',
    '  echo "IPLATURE 未设置，请检查登录环境中的 export IPLATURE" >&2',
    '  exit 2',
    'fi',
    'exec make'
  ].join('\n');
  args.push(cfg.host, 'bash -ilc ' + quoteShell(script) + ' uacs-make ' + quoteShell(dir));
  return { dir, args, address: cfg.username + '@' + cfg.host + ':' + port };
}

module.exports = { makePlan };
