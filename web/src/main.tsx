import '@ant-design/v5-patch-for-react-19';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntApp, ConfigProvider, theme as antTheme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import relativeTime from 'dayjs/plugin/relativeTime';
import { buildRouter } from './app/router.tsx';
import { buildTheme } from './theme.ts';
import { useUiStore } from './stores/auth.ts';
import './styles.css';
import { installSimulation, isPagesDemo } from './demo/client.ts';

dayjs.locale('zh-cn');
dayjs.extend(relativeTime);

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: (count, err) => count < 1 && (err as { status?: number }).status !== 401 && (err as { status?: number }).status !== 403 } },
});

function Root() {
  const mode = useUiStore((s) => s.theme);
  const density = useUiStore((s) => s.density);
  useEffect(() => {
    document.documentElement.dataset.theme = mode;
  }, [mode]);
  return (
    <ConfigProvider locale={zhCN} theme={buildTheme(mode, density)} componentSize="middle">
      <AntApp>
        <RouterProvider router={buildRouter()} />
      </AntApp>
    </ConfigProvider>
  );
}

async function start() {
  if (isPagesDemo) {
    document.getElementById('root')!.textContent='正在准备模拟数据，首次打开可能需要几秒…';
    await installSimulation();
  }
  createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Root />
    </QueryClientProvider>
  </StrictMode>,
);
}
void start().catch((error)=>{
  const root=document.getElementById('root')!;
  root.textContent=`模拟环境未能启动：${error instanceof Error ? error.message : String(error)}。请刷新后重试。`;
});
