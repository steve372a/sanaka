import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AndroidConsole } from './Controls';
import { native } from './platform';

vi.mock('../store/AppStore',()=>({useAppStore:()=>({settings:{language:'zh-CN'},transition:{active:false},draft:{machine:{id:'vm'}}})}));
vi.mock('../hooks/useT',()=>({useT:()=> (key:string)=>key}));
vi.mock('./platform',async importOriginal=>({...await importOriginal<typeof import('./platform')>(),native:vi.fn().mockResolvedValue('ok')}));
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});

it('uses full height with controls folded and remembers the cursor and gesture gap',()=>{
  const prefs=new Map<string,string>();
  vi.stubGlobal('SanakaNative',{read:(k:string)=>prefs.get(k)||'',write:(k:string,v:string)=>{prefs.set(k,v);return true;}});
  vi.stubGlobal('screen',{width:900,height:420});
  vi.stubGlobal('ResizeObserver',class{observe(){} disconnect(){}});
  vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockReturnValue(new DOMRect(0,0,900,420));
  const mount=()=>render(<MemoryRouter><AndroidConsole/></MemoryRouter>);
  const click=(name:string)=>fireEvent.click(screen.getByLabelText(name,{selector:'button'}));
  const viewport=()=>vi.mocked(native).mock.calls.filter(([cmd])=>cmd==='viewport').at(-1)?.[1];
  const first=mount();
  expect(viewport()).toMatchObject({edgeToEdgeGuest:true,cursorStyle:'arrow'});
  click('展开工具栏');
  expect(viewport()?.edgeToEdgeGuest).toBe(false);
  click('更多');fireEvent.click(screen.getByText('视图设置'));
  fireEvent.click(screen.getByText('小黑点'));expect(viewport()?.cursorStyle).toBe('dot');
  fireEvent.click(screen.getByText('无'));expect(viewport()?.cursorStyle).toBe('none');
  fireEvent.click(screen.getByText('横屏预留手势区'));
  first.unmount();mount();
  expect(viewport()).toMatchObject({edgeToEdgeGuest:false,cursorStyle:'none'});
});
