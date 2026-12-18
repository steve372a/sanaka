import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiskImageManager } from './DiskImageManager';

vi.mock('../hooks/useT', () => ({
  useT: () => (key: string) => ({
    'app.close': '关闭',
    'diskManager.title': '镜像管理',
    'diskManager.tabs.import': '导入镜像',
    'diskManager.tabs.browse': '浏览本地',
    'diskManager.tabs.create': '创建镜像',
    'diskManager.tabs.manage': '管理镜像',
    'diskManager.formats.supported': '支持的格式',
    'diskManager.import.title': '导入已有镜像',
    'diskManager.import.description': '选择已有的磁盘镜像文件，将其添加到当前虚拟机。',
    'diskManager.import.button': '选择镜像文件',
    'diskManager.toast.imported': '镜像导入成功'
  })[key] ?? key
}));

afterEach(() => {
  delete window.sanakaWebAPI;
});

describe('DiskImageManager import', () => {
  it('creates an image in the draft and lists it without reopening the editor', async () => {
    const user = userEvent.setup();
    const changed = vi.fn();
    const disks = {
      draftFolder: vi.fn(async ()=>'D:/temp/draft'),
      prepareManaged: vi.fn(async ()=>({ok:true,relativePath:'Disks/xp.qcow2'})),
      listLocalImages: vi.fn(async ()=>({images:[{path:'Disks/xp.qcow2',name:'xp.qcow2',format:'qcow2',size:20,unit:'GB'}]}))
    };
    window.electronAPI = {disks} as unknown as Window['electronAPI'];
    render(<DiskImageManager isOpen machineId="new-vm" onClose={()=>{}} existingDisks={[]} onDisksChange={changed} defaultInterface="ide"/>);
    await user.click(await screen.findByText('创建镜像'));
    await user.type(screen.getByRole('textbox'),'xp');
    await user.click(screen.getByText('diskManager.create.button'));
    expect(await screen.findByRole('status')).toHaveTextContent('xp.qcow2');
    expect(changed.mock.calls[0][0][0]).toMatchObject({path:'Disks/xp.qcow2',storage_mode:'managed',pending_create:undefined});
    await user.click(screen.getByText('浏览本地'));
    expect(await screen.findByText('xp.qcow2')).toBeTruthy();
    expect(disks.listLocalImages).toHaveBeenCalledWith('D:/temp/draft');
  });

  it('keeps a standalone disk detached and displays the true partition proportions',async()=>{
    const user=userEvent.setup(), changed=vi.fn();
    const workspace=vi.fn(async()=>({ok:true,sectors:8192,parts:[{number:1,start:2048,size:4096,format:'',label:''}]}));
    window.electronAPI={disks:{workspace},dialogs:{pickDisk:async()=>({path:'C:/xp.qcow2'})}} as unknown as Window['electronAPI'];
    render(<DiskImageManager isOpen onClose={()=>{}} existingDisks={[]} onDisksChange={changed} defaultInterface="ide"/>);
    await user.click(await screen.findByText('diskManager.tabs.partitions'));
    await user.click(screen.getByText('单独打开镜像'));
    await screen.findByRole('button',{name:'删除镜像文件'});
    await waitFor(()=>expect(Array.from(document.querySelectorAll<HTMLElement>('.partition-map button'),el=>el.style.width)).toEqual(['25%','50%','25%']));
    expect(changed).not.toHaveBeenCalled();
  });
  it('shows a success notice with a circled check after importing an image', async () => {
    const user = userEvent.setup();
    const onDisksChange = vi.fn();
    window.electronAPI = {
      dialogs: {
        pickDisk: vi.fn(async () => ({ path: 'D:\\Images\\windows.qcow2' }))
      }
    } as unknown as Window['electronAPI'];

    render(
      <DiskImageManager
        isOpen
        onClose={() => undefined}
        existingDisks={[]}
        onDisksChange={onDisksChange}
        defaultInterface="virtio"
      />
    );

    await user.click(await screen.findByRole('button', { name: '选择镜像文件' }));

    await waitFor(() => expect(onDisksChange).toHaveBeenCalledTimes(1));
    expect(onDisksChange.mock.calls[0][0][0]).toMatchObject({
      path: 'D:\\Images\\windows.qcow2',
      format: 'qcow2',
      interface: 'virtio',
      boot: true
    });

    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('镜像导入成功');
    expect(notice).toHaveClass('toast--success');
    expect(notice.querySelector('.toast__icon circle')).not.toBeNull();
    expect(notice.querySelector('.toast__icon path')).not.toBeNull();
  });
});
