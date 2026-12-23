const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const exec = require('node:util').promisify(require('node:child_process').execFile);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const hash = str => createHash('sha256').update(str).digest('hex');

function parseDevices(stdout, platform) {
  return stdout.split(/\r?\n/).filter(Boolean).map(line => {
    const d = JSON.parse(line);
    // Zero selects a wildcard in QEMU. Never forward an ambiguous address.
    if (![d.bus,d.addr].every(v => Number.isInteger(v) && v > 0 && v <= 255) ||
        ![d.vid,d.pid].every(v => Number.isInteger(v) && v >= 0 && v <= 65535)) {
      throw Error('USB 设备地址无效，请刷新设备列表');
    }
    if (platform !== 'win32') {
      const {bus,addr,vid,pid,speed}=d;
      // Serial numbers can disappear when the guest owns the device. A change
      // in read permissions must not be mistaken for physical removal.
      const key = `${platform}-${vid}-${pid}-${bus}-${addr}`;
      const remember = d.serial && !/^\?+$/.test(d.serial) ? hash(`${vid}:${pid}:${d.serial}`) : '';
      const name = d.name?.trim() || 'USB '+[vid,pid].map(v=>v.toString(16).padStart(4,'0')).join(':');
      const reason = !d.access ? '' : d.access === -3 ? '当前用户没有访问此 USB 设备的权限。' : '设备暂时不可用，请检查宿主机占用情况。';
      return {bus,addr,vid,pid,speed,key,remember,name,reason};
    }
    const identity = hash(d.instance);
    const stable = !d.instance.split('\\').pop().includes('&');
    const reason = /^(winusb|libusbk|libusb0)$/i.test(d.driver) ? '' :
      `Windows 当前驱动为 ${d.driver || '未知'}，直通需要兼容 WinUSB 或 libusb 的设备。`;
    return { ...d, key: `${identity}-${d.bus}-${d.addr}`, remember: stable ? identity : '', reason };
  });
}

async function enumerate() {
  const windows = process.platform === 'win32';
  const root = (windows && process.env.SANAKA_QEMU_WIN_DIR) || path.join(process.resourcesPath, 'qemu');
  const bin = path.basename(root).toLowerCase()==='bin' ? root : path.join(root,'bin');
  const helper = path.join(bin, windows ? 'sanaka-usb.exe' : 'sanaka-usb');
  const { stdout } = await exec(helper, [], { windowsHide: true, timeout: 5000 }).catch(error=>{
    if (error.code === 'ENOENT') throw Error('未找到 USB 设备组件，请检查 Sanaka 安装包。');
    throw Error('无法读取 USB 设备列表，请检查设备权限。');
  });
  return parseDevices(stdout, process.platform);
}

async function remove(qmp, id) {
  const exists = async () => (await qmp.execute('qom-list', { path: '/machine/peripheral' })).some(x => x.name === id);
  if (!await exists()) return;
  await qmp.execute('device_del', { id });
  for (let attempt=0; attempt<40; ++attempt) {
    if (!await exists()) return;
    await delay(75);
  }
  throw Error('设备仍被虚拟机占用，请先在客户机内安全弹出。');
}

function manager(scan = enumerate) {
  const pending = new Set();
  async function request(runtime, { id, op, key }) {
    const record = runtime.registry.get(id);
    if (!record?.qmpClient || record.status !== 'running') throw Error('请等待虚拟机启动完成');
    if (record.physicalBusy || record.snapshotBusy || record.usbBusy || record.biosBusy || record.opticalBusy) throw Error('请等待当前设备操作完成');
    const map = record.physicalUsb ||= new Map();
    const qmp = record.qmpClient;
    record.physicalBusy = true;
    try {
      const devices = await scan();
      if (runtime.registry.get(id) !== record || qmp !== record.qmpClient) throw Error('虚拟机已停止');
      const owned = k => runtime.registry.values().some(r => r !== record && r.qmpClient && r.physicalUsb?.has(k));
      for (const [k, tag] of map) {
        const exists=devices.some(d => d.key===k);
        if (exists && await qmp.execute('qom-get',{path:'/machine/peripheral/'+tag,property:'attached'})) continue;
        await remove(qmp,tag);
        map.delete(k);
      }
      if (op==='list') return devices.map(({key,name,vid,pid,reason,remember}) => ({key,name,vid,pid,remember,
        attached:map.has(key),reason:owned(key)?'另一台虚拟机正在使用此设备':reason}));
      const dev = devices.find(d => d.key===key);
      if (!dev) throw Error('USB 设备已拔出');
      if (op==='host') {
        if (owned(key)) throw Error('请先从另一台虚拟机断开此设备');
        if (map.has(key)) await remove(qmp,map.get(key));
        map.delete(key);
      } else if (op==='guest') {
        if (owned(key) || pending.has(key)) throw Error('另一台虚拟机正在使用此设备');
        if (dev.reason) throw Error(dev.reason);
        if (!map.has(key)) {
          pending.add(key);
          const tag='physical-'+randomUUID();
          try {
            const bus = record.usbController && (dev.speed>=3 || record.usbController==='snxhci.0') ? record.usbController : undefined;
            await qmp.execute('device_add',{driver:'usb-host',id:tag,hostbus:dev.bus,hostaddr:dev.addr,bus});
            map.set(key,tag);
            if (!await qmp.execute('qom-get',{path:'/machine/peripheral/'+tag,property:'attached'})) throw Error('USB 设备未连接');
          } catch (err) {
            if (map.has(key)) { await remove(qmp,tag); map.delete(key); }
            throw Error('USB 直通失败，请检查接口、驱动和设备占用情况。'+err.message);
          } finally { pending.delete(key); }
        }
      } else throw Error('未知的 USB 操作');
      return {remember:dev.remember};
    } finally { record.physicalBusy = false; }
  }
  return {request};
}
module.exports = {manager,parseDevices};
