import { Alert, Button, Modal, Space } from 'antd';
import { isPagesDemo, resetSimulation } from './client.ts';
import { useGet } from '../api/hooks.ts';
export function DemoBanner() {
  const status = useGet<{seedDate:string;persistenceError:string}>('/api/demo/status',undefined,isPagesDemo);
  if (!isPagesDemo) return null;
  return <Alert type="info" showIcon style={{marginBottom:16}} message={<Space wrap><strong>公开模拟系统</strong><span>数据截至 {status.data?.seedDate ?? '正在加载'}，操作仅保存在当前浏览器，不连接真实店铺或付款服务。</span><Button size="small" onClick={()=>Modal.confirm({title:'重置本浏览器的模拟数据？',content:'本浏览器内的模拟修改会清空，恢复初始案例；其他浏览器及本地完整版不受影响。',okText:'重置模拟数据',onOk:resetSimulation})}>重置模拟数据</Button><a href="https://github.com/ljhOfGithub/openlingxing" target="_blank" rel="noreferrer">源代码</a>{status.data?.persistenceError&&<span>{status.data.persistenceError}</span>}</Space>}/>;
}
