export const isPagesDemo = import.meta.env.MODE === 'pages';
let worker: Worker;
let sequence = 0;
const pending = new Map<number, {resolve: (value: Response) => void; reject: (reason: Error) => void}>();
function dispatch(request: Record<string, unknown>): Promise<Response> {
  const id = ++sequence;
  return new Promise((resolve,reject) => { pending.set(id,{resolve,reject}); worker.postMessage({id,...request}); });
}
export async function installSimulation() {
  if (!isPagesDemo) return;
  worker = new Worker(new URL('./worker.ts', import.meta.url), {type:'module'});
  worker.onmessage = ({data}) => {
    const target = pending.get(data.id);
    if (!target) return;
    pending.delete(data.id);
    target.resolve(new Response(data.body,{status:data.status,headers:data.headers}));
  };
  worker.onerror = () => { for (const target of pending.values()) target.reject(new Error('模拟环境启动失败，请刷新或重置模拟数据。')); pending.clear(); };
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return nativeFetch(input,init);
    const request = new Request(url,init);
    return dispatch({path:url.pathname+url.search,method:request.method,headers:[...request.headers.entries()],body:['GET','HEAD'].includes(request.method)?undefined:await request.arrayBuffer()});
  };
  const status = await dispatch({path:'/api/demo/status',method:'GET',headers:[]});
  if (!status.ok) throw new Error((await status.json()).error?.message ?? '初始化失败');
}
export async function resetSimulation() { await dispatch({reset:true}); window.location.href=import.meta.env.BASE_URL; }
