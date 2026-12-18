const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { executable } = require('./SharedDirectory');

function scope(id, { port, lan }) {
  if (!id || !Number.isInteger(port) || port < 1024 || port > 65535 || typeof lan !== 'boolean') throw Error('VNC 配置无效');
  return JSON.stringify(['sanaka-vnc', id, port, lan]);
}
function seal(storage, id, config, password) {
  if (!storage.isEncryptionAvailable() || (process.platform === 'linux' && storage.getSelectedStorageBackend?.() === 'basic_text')) throw Error('系统密钥库无法使用');
  if (typeof password !== 'string' || !/^[!-~]{1,8}$/.test(password)) throw Error('请输入 1 至 8 位可见英文字符');
  return storage.encryptString(scope(id, config) + password).toString('base64');
}
async function listen(app, storage, machine, target) {
  const config = machine.network.vnc;
  const prefix = scope(machine.id, config);
  const anonymous = config.auth === 'none' && config.credential === '';
  let password = '';
  if (!anonymous) {
    try {
      const secret = storage.decryptString(Buffer.from(config.credential, 'base64'));
      password = secret.slice(prefix.length);
      if (!secret.startsWith(prefix) || !/^[!-~]{1,8}$/.test(password)) throw Error();
    } catch { throw Error('请在本机重新设置 VNC 密码'); }
  }
  const child = spawn(executable(app), ['--vnc'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const close = () => child.stdin.end();
  child.stdin.on('error', () => {});
  let timeout;
  try {
    const ready = Promise.race([once(child.stdout, 'data'), once(child, 'exit'), new Promise(resolve => { timeout = setTimeout(() => resolve([]), 5000); })]);
    child.stdin.write(JSON.stringify({ target, anonymous, password, port: config.port, lan: config.lan }) + '\n');
    if (String((await ready)[0]).trim() !== 'READY') throw Error();
    return { close };
  } catch { close(); throw Error(`无法启动外部 VNC，请检查端口 ${config.port} 是否已占用`); }
  finally { clearTimeout(timeout); }
}
module.exports = { seal, listen };
