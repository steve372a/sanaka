import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { createMachineFromTemplate } from '../domain/templates';
import { serializeSakaMachine } from '../lib/saka';
import { AppStoreProvider } from '../store/AppStore';
import { RoutedShell } from '../App';
import type { RuntimeMachineState } from '../types/electron';

vi.mock('../components/NoVncViewport', () => ({
  NoVncViewport: () => <div data-testid="novnc-viewport" />
}));

const machinePath = '/tmp/windows-dev-box.saka';

function createRuntimeEnvironment() {
  return {
    available: true,
    binaries: {
      x86_64: { name: 'qemu-system-x86_64', found: true, path: '/usr/bin/qemu-system-x86_64', version: 'QEMU emulator version 9.0.0' },
      aarch64: { name: 'qemu-system-aarch64', found: true, path: '/usr/bin/qemu-system-aarch64', version: 'QEMU emulator version 9.0.0' },
      i386: { name: 'qemu-system-i386', found: true, path: '/usr/bin/qemu-system-i386', version: 'QEMU emulator version 9.0.0' },
      arm: { name: 'qemu-system-arm', found: true, path: '/usr/bin/qemu-system-arm', version: 'QEMU emulator version 9.0.0' },
      riscv64: { name: 'qemu-system-riscv64', found: true, path: '/usr/bin/qemu-system-riscv64', version: 'QEMU emulator version 9.0.0' },
      ppc: { name: 'qemu-system-ppc', found: true, path: '/usr/bin/qemu-system-ppc', version: 'QEMU emulator version 9.0.0' },
      ppc64: { name: 'qemu-system-ppc64', found: true, path: '/usr/bin/qemu-system-ppc64', version: 'QEMU emulator version 9.0.0' },
      qemuImg: { name: 'qemu-img', found: true, path: '/usr/bin/qemu-img', version: 'QEMU emulator version 9.0.0' }
    },
    accelerators: ['hvf', 'tcg'],
    availableSystemTargets: ['x86_64'],
    checkedAt: new Date().toISOString(),
    platform: 'darwin',
    arch: 'arm64',
    installHint: ''
  };
}

describe('MachineConsolePage', () => {
  it('does not repeatedly reopen the same machine bundle while on the console route', async () => {
    const machine = createMachineFromTemplate('win11');
    machine.id = 'machine-1';
    machine.title = 'Windows Dev Box';

    const readSaka = vi.fn(async () => ({
      path: machinePath,
      configPath: `${machinePath}/machine.svm`,
      content: serializeSakaMachine(machine),
      legacySingleFile: false
    }));

    window.electronAPI = {
      files: {
        openMachineBundle: vi.fn(async () => null),
        openSaka: vi.fn(async () => null),
        createMachineBundle: vi.fn(async () => ({ path: machinePath, configPath: `${machinePath}/machine.svm` })),
        readSaka,
        saveSaka: vi.fn(async () => ({ path: machinePath, configPath: `${machinePath}/machine.svm` })),
        saveSakaAs: vi.fn(async () => ({ path: machinePath, configPath: `${machinePath}/machine.svm` })),
        trashMachineBundle: vi.fn(async () => ({ ok: true as const })),
        renamePath: vi.fn(async () => ({ ok: true as const })),
        copyPath: vi.fn(async () => ({ ok: true as const })),
        openPath: vi.fn(async () => ({ ok: true as const })),
        openFolder: vi.fn(),
        pathExists: vi.fn(async () => true)
      },
        dialogs: {
          selectFolder: vi.fn(async () => null),
          pickDisk: vi.fn(async () => null),
          pickIso: vi.fn(async () => null),
          pickFirmwareCode: vi.fn(async () => null),
          pickFirmwareVars: vi.fn(async () => null)
        },
      disks: {
        getInfo: vi.fn(async () => ({ path: '/tmp/disk.qcow2', format: 'qcow2' as const, virtualSize: 0, actualSize: 0 })),
        create: vi.fn(async () => ({ ok: true, path: '/tmp/disk.qcow2' })),
        prepareManaged: vi.fn(async () => ({ ok: true, path: `${machinePath}/Disks/disk.qcow2`, relativePath: 'Disks/disk.qcow2' })),
        resize: vi.fn(async () => ({ ok: true, path: '/tmp/disk.qcow2' })),
        convert: vi.fn(async () => ({ ok: true, path: '/tmp/disk-converted.qcow2' })),
        reclaimSpace: vi.fn(async () => ({ ok: true, path: '/tmp/disk.qcow2', reclaimedBytes: 0 })),
        listLocalImages: vi.fn(async () => ({ images: [] }))
      },
      settings: {
        load: vi.fn(async () => null),
        save: vi.fn(async (settings) => settings)
      },
      recents: {
        list: vi.fn(async () => []),
        push: vi.fn(async (entry) => [entry]),
        remove: vi.fn(async () => []),
        reorder: vi.fn(async (paths) => paths)
      },
      runtime: {
        detectQemu: vi.fn(async () => createRuntimeEnvironment()),
        scanQemuDirectories: vi.fn(async () => ({ candidates: [], roots: [], scannedDirectories: 0, skippedDirectories: 0, elapsedMs: 0, cancelled: false, truncated: false })),
        cancelQemuDirectoryScan: vi.fn(async () => ({ ok: true as const, cancelled: false })),
        validateQemuDirectory: vi.fn(async () => ({ ok: false })),
        getRuntimeEnvironment: vi.fn(async () => createRuntimeEnvironment()),
        previewMachineCommand: vi.fn(async () => ({
          machineId: 'machine-1',
          bundlePath: machinePath,
          configPath: `${machinePath}/machine.svm`,
          binaryPath: '/usr/bin/qemu-system-x86_64',
          args: ['-machine', 'pc-q35-9.2'],
          commandLine: '/usr/bin/qemu-system-x86_64 -machine pc-q35-9.2',
          accelerator: 'tcg',
          display: { frontend: 'sanaka' as const, backend: 'vnc' as const, port: 5901, websocketPort: 5700 },
          qmp: { transport: 'tcp' as const, path: null, host: '127.0.0.1', port: 47001 },
          environment: createRuntimeEnvironment()
        })),
        startMachine: vi.fn(async () => ({ ok: true })),
        stopMachine: vi.fn(async () => ({ ok: true })),
        forceStopMachine: vi.fn(async () => ({ ok: true })),
        resetMachine: vi.fn(async () => ({ ok: true })),
        changeMedia: vi.fn(async () => ({ ok: true })),
        getMachineState: vi.fn(async () => null),
        listRunningMachines: vi.fn(async () => []),
        onRuntimeEvent: vi.fn(() => () => undefined)
      },
      machine: {
        exportMachine: vi.fn(async () => 'export-task-1'),
        cancelExport: vi.fn(async () => true),
        onExportProgress: vi.fn(() => () => undefined)
      },
      updater: {
        getCurrentInfo: vi.fn(async () => ({ currentVersion: '1.0.0', currentChannel: 'release' as const, skippedVersion: '' })),
        checkForUpdates: vi.fn(async () => ({ currentVersion: '1.0.0', currentChannel: 'release' as const, hasUpdate: false, skippedVersion: '' })),
        skipVersion: vi.fn(async () => ({ ok: true as const, skippedVersion: '1.0.0' })),
        openUpdatePage: vi.fn(async () => ({ ok: true as const })),
        onUpdateAvailable: vi.fn(() => () => undefined)
      },
      app: {
        getMetadata: vi.fn(async () => ({
          name: 'Sanaka',
          version: '1.0.0',
          platform: 'darwin',
          arch: 'x64',
          userDataPath: '/tmp',
          documentsPath: '/tmp/Documents',
          defaultMachineDirectory: '/tmp/Documents/Sanaka'
        })),
        openWebMode: vi.fn(async () => ({ active: true, url: 'http://127.0.0.1:39281/', localUrl: 'http://127.0.0.1:39281/', networkUrl: 'http://192.168.1.8:39281/', host: '0.0.0.0', port: 39281, startedAt: new Date().toISOString(), localOnly: false })),
        getWebModeState: vi.fn(async () => ({ active: false, url: null, localUrl: null, networkUrl: null, host: '0.0.0.0', port: null, startedAt: null, localOnly: false })),
        stopWebMode: vi.fn(async () => ({ ok: true as const })),
        consumePendingSakaPaths: vi.fn(async () => []),
        openExternal: vi.fn(async () => ({ ok: true as const })),
        onOpenSaka: vi.fn(() => () => undefined),
        onOpenAbout: vi.fn(() => () => undefined),
        onOpenSettings: vi.fn(() => () => undefined)
      }
    };

    render(
      <AppStoreProvider>
        <MemoryRouter initialEntries={[`/machines/machine-1/console?path=${encodeURIComponent(machinePath)}`]}>
          <RoutedShell />
        </MemoryRouter>
      </AppStoreProvider>
    );

    await screen.findByRole('toolbar', { name: 'Sanaka 控制台' }, { timeout: 3000 });

    await waitFor(() => {
      expect(readSaka).toHaveBeenCalledTimes(1);
    });
  });

  it('confirms a hard boot-menu reset against the running machine even when the route id is stale', async () => {
    const machine = createMachineFromTemplate('win11');
    machine.id = 'machine-actual';
    machine.title = 'Windows Dev Box';
    const runtimeState: RuntimeMachineState = {
      machineId: 'machine-runtime',
      biosMenu: true,
      bundlePath: machinePath,
      configPath: `${machinePath}/machine.svm`,
      pid: 1234,
      status: 'running',
      startedAt: new Date().toISOString(),
      arch: 'x86_64',
      displayFrontend: 'sanaka',
      displayBackend: 'vnc',
      displayPort: 5901,
      displayWebSocketPort: 6080,
      qmpSocketPath: '/tmp/qmp.sock',
      logPath: '/tmp/qemu.log',
      exitCode: null,
      lastError: null
    };

    window.electronAPI = {
      files: {
        openMachineBundle: vi.fn(async () => null),
        openSaka: vi.fn(async () => null),
        createMachineBundle: vi.fn(async () => ({ path: machinePath, configPath: `${machinePath}/machine.svm` })),
        readSaka: vi.fn(async () => ({
          path: machinePath,
          configPath: `${machinePath}/machine.svm`,
          content: serializeSakaMachine(machine),
          legacySingleFile: false
        })),
        saveSaka: vi.fn(async () => ({ path: machinePath, configPath: `${machinePath}/machine.svm` })),
        saveSakaAs: vi.fn(async () => ({ path: machinePath, configPath: `${machinePath}/machine.svm` })),
        trashMachineBundle: vi.fn(async () => ({ ok: true as const })),
        renamePath: vi.fn(async () => ({ ok: true as const })),
        copyPath: vi.fn(async () => ({ ok: true as const })),
        openPath: vi.fn(async () => ({ ok: true as const })),
        openFolder: vi.fn(),
        pathExists: vi.fn(async () => true)
      },
        dialogs: {
          selectFolder: vi.fn(async () => null),
          pickDisk: vi.fn(async () => null),
          pickIso: vi.fn(async () => null),
          pickFirmwareCode: vi.fn(async () => null),
          pickFirmwareVars: vi.fn(async () => null)
        },
      disks: {
        getInfo: vi.fn(async () => ({ path: '/tmp/disk.qcow2', format: 'qcow2' as const, virtualSize: 0, actualSize: 0 })),
        create: vi.fn(async () => ({ ok: true, path: '/tmp/disk.qcow2' })),
        prepareManaged: vi.fn(async () => ({ ok: true, path: `${machinePath}/Disks/disk.qcow2`, relativePath: 'Disks/disk.qcow2' })),
        resize: vi.fn(async () => ({ ok: true, path: '/tmp/disk.qcow2' })),
        convert: vi.fn(async () => ({ ok: true, path: '/tmp/disk-converted.qcow2' })),
        reclaimSpace: vi.fn(async () => ({ ok: true, path: '/tmp/disk.qcow2', reclaimedBytes: 0 })),
        listLocalImages: vi.fn(async () => ({ images: [] }))
      },
      settings: {
        load: vi.fn(async () => null),
        save: vi.fn(async (settings) => settings)
      },
      recents: {
        list: vi.fn(async () => []),
        push: vi.fn(async (entry) => [entry]),
        remove: vi.fn(async () => []),
        reorder: vi.fn(async (paths) => paths)
      },
      runtime: {
        detectQemu: vi.fn(async () => createRuntimeEnvironment()),
        scanQemuDirectories: vi.fn(async () => ({ candidates: [], roots: [], scannedDirectories: 0, skippedDirectories: 0, elapsedMs: 0, cancelled: false, truncated: false })),
        cancelQemuDirectoryScan: vi.fn(async () => ({ ok: true as const, cancelled: false })),
        validateQemuDirectory: vi.fn(async () => ({ ok: false })),
        getRuntimeEnvironment: vi.fn(async () => createRuntimeEnvironment()),
        previewMachineCommand: vi.fn(async () => ({
          machineId: 'machine-1',
          bundlePath: machinePath,
          configPath: `${machinePath}/machine.svm`,
          binaryPath: '/usr/bin/qemu-system-x86_64',
          args: ['-machine', 'pc-q35-9.2'],
          commandLine: '/usr/bin/qemu-system-x86_64 -machine pc-q35-9.2',
          accelerator: 'tcg',
          display: { frontend: 'sanaka' as const, backend: 'vnc' as const, port: 5901, websocketPort: 5700 },
          qmp: { transport: 'tcp' as const, path: null, host: '127.0.0.1', port: 47001 },
          environment: createRuntimeEnvironment()
        })),
        startMachine: vi.fn(async () => ({ ok: true })),
        stopMachine: vi.fn(async () => ({ ok: true })),
        forceStopMachine: vi.fn(async () => ({ ok: true })),
        resetMachine: vi.fn(async () => ({ ok: true })),
        changeMedia: vi.fn(async () => ({ ok: true })),
        getMachineState: vi.fn(async () => null),
        listRunningMachines: vi.fn(async () => [runtimeState]),
        onRuntimeEvent: vi.fn(() => () => undefined)
      },
      machine: {
        exportMachine: vi.fn(async () => 'export-task-1'),
        cancelExport: vi.fn(async () => true),
        onExportProgress: vi.fn(() => () => undefined)
      },
      updater: {
        getCurrentInfo: vi.fn(async () => ({ currentVersion: '1.0.0', currentChannel: 'release' as const, skippedVersion: '' })),
        checkForUpdates: vi.fn(async () => ({ currentVersion: '1.0.0', currentChannel: 'release' as const, hasUpdate: false, skippedVersion: '' })),
        skipVersion: vi.fn(async () => ({ ok: true as const, skippedVersion: '1.0.0' })),
        openUpdatePage: vi.fn(async () => ({ ok: true as const })),
        onUpdateAvailable: vi.fn(() => () => undefined)
      },
      app: {
        getMetadata: vi.fn(async () => ({
          name: 'Sanaka',
          version: '1.0.0',
          platform: 'darwin',
          arch: 'x64',
          userDataPath: '/tmp',
          documentsPath: '/tmp/Documents',
          defaultMachineDirectory: '/tmp/Documents/Sanaka'
        })),
        openWebMode: vi.fn(async () => ({ active: true, url: 'http://127.0.0.1:39281/', localUrl: 'http://127.0.0.1:39281/', networkUrl: 'http://192.168.1.8:39281/', host: '0.0.0.0', port: 39281, startedAt: new Date().toISOString(), localOnly: false })),
        getWebModeState: vi.fn(async () => ({ active: false, url: null, localUrl: null, networkUrl: null, host: '0.0.0.0', port: null, startedAt: null, localOnly: false })),
        stopWebMode: vi.fn(async () => ({ ok: true as const })),
        consumePendingSakaPaths: vi.fn(async () => []),
        openExternal: vi.fn(async () => ({ ok: true as const })),
        onOpenSaka: vi.fn(() => () => undefined),
        onOpenAbout: vi.fn(() => () => undefined),
        onOpenSettings: vi.fn(() => () => undefined)
      }
    };

    render(
      <AppStoreProvider>
        <MemoryRouter initialEntries={[`/machines/machine-stale/console?path=${encodeURIComponent(machinePath)}`]}>
          <RoutedShell />
        </MemoryRouter>
      </AppStoreProvider>
    );

    await screen.findByRole('toolbar', { name: 'Sanaka 控制台' }, { timeout: 3000 });

    await waitFor(() => {
      expect(screen.getByText('运行中')).toBeInTheDocument();
    });
    expect(screen.getByTestId('novnc-viewport')).toBeInTheDocument();
    const openMenu = () => {
      fireEvent.click(screen.getByRole('button', { name: '更多' }));
      fireEvent.click(screen.getByRole('menuitem', { name: '进入 BIOS 菜单' }));
    };
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /F2/ }));
    expect(await screen.findByText(/强制重启/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('取消'));
    await waitFor(() => expect(screen.queryByText(/强制重启/)).toBeNull());
    expect(window.electronAPI.runtime.resetMachine).not.toHaveBeenCalled();
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /F12/ }));
    fireEvent.click(await screen.findByText('继续'));
    expect(window.electronAPI.runtime.resetMachine).toHaveBeenCalledExactlyOnceWith({
      machineId: 'machine-runtime', mode: 'hard', bootMenu: 'f12'
    });
  });
});
