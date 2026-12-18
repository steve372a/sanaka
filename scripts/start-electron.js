#!/usr/bin/env node

const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");

const electronBinary = require("electron");
const projectRoot = path.resolve(__dirname, "..");

const args = ["."];
const env = { ...process.env };
if (process.platform === 'win32') {
  const { resolveWindowsQemuLayout } = require('../build/windows-qemu-layout');
  const bundled = resolveWindowsQemuLayout(env.SANAKA_QEMU_WIN_DIR || env.SANAKA_QEMU_DIR || path.join(projectRoot, 'release/qemu/win'));
  if (bundled) env.SANAKA_DEV_QEMU_BIN = bundled.binDir;
} else if (process.platform === 'darwin') {
  const build = env.SANAKA_QEMU_BUILD_DIR || path.join(projectRoot, 'release/display60/qemu/build-sanaka');
  const bin = fs.existsSync(path.join(build, 'bin')) ? path.join(build, 'bin') : build;
  if (fs.existsSync(path.join(bin, 'qemu-system-x86_64'))) env.SANAKA_DEV_QEMU_BIN = bin;
}

if (process.platform === "linux") {
  args.unshift("--no-sandbox");
}

const child = spawn(electronBinary, args, {
  cwd: projectRoot,
  stdio: "inherit",
  env,
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }

  process.exit(code ?? 0);
});

child.on("error", (error) => {
  console.error(error);
  process.exit(1);
});
