const { execFile } = require('child_process');
const path = require('path');

function measure(directory, renderer) {
  const file = path.join(directory, 'sanaka-renderer-probe.exe');
  return new Promise(resolve => {
    execFile(file, [renderer], { cwd: directory, windowsHide: true, timeout: 5000, maxBuffer: 65536 },
      (error, stdout) => {
        const ns = Number(/^SANAKA_TIME_NS (\d+)$/m.exec(stdout)?.[1]);
        resolve(!error && Number.isSafeInteger(ns) && ns > 0 ? ns : Infinity);
      });
  });
}

async function selectRenderer(display, platform, binary, logs, probe = measure) {
  if (display?.gpu !== 'vmvga') return 'default';
  if (display.renderer !== 'auto') return display.renderer === 'opengl' ? 'opengl' : 'default';
  if (platform !== 'win32') return 'default';
  // Never race the two workloads against one another or reuse a previous boot's score.
  const directory = path.dirname(binary);
  const native = await probe(directory, 'default');
  const gl = await probe(directory, 'opengl');
  if (!Number.isFinite(Math.min(native, gl))) {
    throw new Error('未检测到可用的 3D 渲染器，请检查显卡驱动或手动选择渲染器。');
  }
  const selected = gl < native ? 'opengl' : 'default';
  logs.push(`3D auto: Direct3D=${native} ns, OpenGL=${gl} ns, selected=${selected === 'opengl' ? 'OpenGL' : 'Direct3D'}`);
  return selected;
}

module.exports = { selectRenderer };
