// @vitest-environment jsdom
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter,Route,Routes,useLocation} from 'react-router-dom';
import {App as AntApp,Grid} from 'antd';
import {afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {AppShell} from '../web/src/app/AppShell.tsx';
import {GROUPS} from '../web/src/app/menu.ts';
import {useAuthStore,useUiStore} from '../web/src/stores/auth.ts';
vi.mock('../web/src/api/hooks.ts',()=>({useGet:()=>({data:[],isLoading:false})}));
let root:Root;let host:HTMLDivElement;
function CurrentPage(){return <output id="test-path">{useLocation().pathname}</output>;}
async function mount(path='/'){
  await act(async()=>{root.render(<AntApp><MemoryRouter initialEntries={[path]}><Routes><Route element={<AppShell/>}><Route path="*" element={<CurrentPage/>}/></Route></Routes></MemoryRouter></AntApp>);});
}
function title(label:string):HTMLElement{
  const node=[...document.querySelectorAll<HTMLElement>('.app-sider .ant-menu-submenu-title')].find(x=>x.textContent===label);
  if(!node)throw new Error(`没有找到菜单 ${label}`);return node;
}
async function click(node:HTMLElement){await act(async()=>{node.dispatchEvent(new MouseEvent('click',{bubbles:true}));});}
function expanded(label:string){return title(label).getAttribute('aria-expanded');}
beforeAll(()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,ResizeObserver:class {observe(){}unobserve(){}disconnect(){}}});
  Object.defineProperty(window,'matchMedia',{writable:true,value:(query:string)=>({matches:query.includes('min-width'),media:query,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){},dispatchEvent(){return true;}})});
  const getStyle=window.getComputedStyle.bind(window);window.getComputedStyle=(element)=>getStyle(element);
});
beforeEach(()=>{
  useAuthStore.setState({loaded:true,user:{id:1,username:'admin',name:'测试管理员',email:'',title:null,dept_id:null,role_id:1,role_code:'admin',role_name:'管理员',permissions:['*'],data_scope:{},is_admin:true,unread:0}});
  useUiStore.setState({collapsed:false});host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();});
describe('侧栏实际菜单点击',()=>{
  it('三级菜单可以逐层打开并进入子页面',async()=>{
    await mount();await click(title('供应链'));await click(title('产品管理'));expect(expanded('产品管理')).toBe('true');
    const item=[...host.querySelectorAll<HTMLElement>('.ant-menu-item')].find(x=>x.textContent==='SKU 列表');expect(item).toBeTruthy();await click(item!);
    expect(host.querySelector('#test-path')?.textContent).toBe('/catalog/skus');expect(expanded('产品管理')).toBe('true');
  });
  it('桌面折叠状态不会锁住手机抽屉的菜单',async()=>{
    useUiStore.setState({collapsed:true});vi.spyOn(Grid,'useBreakpoint').mockReturnValue({md:false});await mount();
    const toggle=host.querySelector<HTMLElement>('.anticon-menu-unfold')?.closest('button');expect(toggle).toBeTruthy();await click(toggle!);
    await click(title('供应链'));expect(expanded('供应链')).toBe('true');await click(title('供应链'));expect(expanded('供应链')).toBe('false');
  });
  it('首页上的每个业务分组都能展开和收起',async()=>{
    await mount();
    for(const group of GROUPS.filter(g=>g.key!=='home')){
      expect(expanded(group.label)).toBe('false');await click(title(group.label));expect(expanded(group.label)).toBe('true');
      await click(title(group.label));expect(expanded(group.label)).toBe('false');
    }
  });
  it('展开子菜单后能进入页面，且当前页面分组仍可收起',async()=>{
    await mount();await click(title('供应链'));expect(expanded('供应链')).toBe('true');await click(title('采购单'));
    const item=[...host.querySelectorAll<HTMLElement>('.ant-menu-item')].find(x=>x.textContent==='采购单');expect(item).toBeTruthy();await click(item!);
    expect(host.querySelector('#test-path')?.textContent).toBe('/purchase/orders');expect(expanded('供应链')).toBe('true');
    await click(title('供应链'));expect(expanded('供应链')).toBe('false');
  });
  it('深层路由自动展开父级，侧栏折叠后恢复手动展开状态',async()=>{
    await mount('/catalog/skus');expect(expanded('供应链')).toBe('true');expect(expanded('产品管理')).toBe('true');
    await click(title('财务'));expect(expanded('财务')).toBe('true');
    await act(async()=>useUiStore.getState().setCollapsed(true));await act(async()=>useUiStore.getState().setCollapsed(false));
    expect(expanded('财务')).toBe('true');
  });
});
