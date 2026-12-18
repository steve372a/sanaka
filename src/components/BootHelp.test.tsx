import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BootHelp, explainBoot } from './BootHelp';

const settings = {language:'zh-CN'};
vi.mock('../store/AppStore',()=>({useAppStore:()=>({settings})}));

describe('Boot diagnostics',()=>{
  it('keeps real device order and clears the dialog on reset',async()=>{
    const view=render(<BootHelp failure="3hf"/>);
    fireEvent.click(screen.getByText('寻找解决方案'));
    await waitFor(()=>expect(screen.getByText('光盘 · 0003')).toBeTruthy());
    expect(Array.from(document.querySelectorAll('section h3'),n=>n.textContent)).toEqual(['光盘 · 0003','硬盘','软盘']);
    expect(screen.getByText(/光驱里没有光盘/)).toBeTruthy();
    view.rerender(<BootHelp/>);
    expect(screen.queryByText('寻找解决方案')).toBeNull();
    expect(screen.queryByText('光盘 · 0003')).toBeNull();
  });
  it('shows English for non-Chinese locales and keeps different errors distinct',()=>{
    settings.language='ja-JP';
    render(<BootHelp failure="4H"/>);
    expect(screen.getByText('Find solutions')).toBeTruthy();
    expect(explainBoot('4',false)[1]).toContain('sector');
    expect(explainBoot('H',false)[1]).toContain('signature');
    expect(explainBoot('h',false)[1]).not.toContain('signature');
    expect(explainBoot('J',true)[0]).toBe('硬盘');
    expect(explainBoot('J',true)[1]).toContain('引导文件系统');
    expect(explainBoot('k',false)[1]).toContain('no media');
    for(const c of '1345789abcd')expect(explainBoot(c,false)[0]).toContain(`000${c}`);
  });
});
