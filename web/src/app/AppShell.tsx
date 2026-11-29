import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Breadcrumb, Badge, Button, Drawer, Dropdown, Grid, Input, Layout, Menu, Modal, Space, Tag, Tooltip, Typography, App as AntApp, Skeleton } from 'antd';
import type { BreadcrumbProps, MenuProps } from 'antd';
import {
  BellOutlined,
  FundOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MoonOutlined,
  SearchOutlined,
  SunOutlined,
  SyncOutlined,
  UserOutlined,
  FileDoneOutlined,
  DashboardOutlined,
} from '@ant-design/icons';
import { allRoutes, findRoute } from './router.tsx';
import { GROUPS, GROUP_MAP, type GroupKey } from './menu.ts';
import { useAuthStore, useUiStore } from '../stores/auth.ts';
import { api } from '../api/client.ts';
import { useGet } from '../api/hooks.ts';
import { StoreSelect } from '../components/StoreSelect.tsx';
import { DemoBanner } from '../demo/DemoBanner.tsx';

const { Sider, Header, Content } = Layout;

interface StoreOption {
  id: number;
  name: string;
  marketplace: string;
  platform: string;
}

interface Notification {
  id: number;
  title: string;
  content: string | null;
  type: string;
  level: 'info' | 'warn' | 'critical';
  link: string | null;
  created_at: string;
}

function useVisibleRoutes() {
  const user = useAuthStore((s) => s.user);
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const can = useAuthStore((s) => s.can);
  return useMemo(() => allRoutes.filter((r) => !r.hideInMenu && (!r.perm || hasPerm(r.perm))), [hasPerm, user]);
}

function buildMenuItems(routes: typeof allRoutes): MenuProps['items'] {
  const items: MenuProps['items'] = [];
  const byGroup = new Map<GroupKey, typeof routes>();
  for (const r of routes) byGroup.set(r.group, [...(byGroup.get(r.group) ?? []), r]);
  for (const g of GROUPS) {
    const list = byGroup.get(g.key);
    if (!list?.length) continue;
    const tops = list.filter((r) => !r.parent);
    const children = tops.map((r) => {
      const nested = list.filter((x) => x.parent === r.path);
      const Icon = r.icon ?? GROUP_MAP[g.key].icon;
      if (nested.length) return { key: `submenu:${r.path}`, label: r.name, icon: <Icon />, children: [{ key: r.path, label: r.name, icon: <Icon /> }, ...nested.map((n) => ({ key: n.path, label: n.name, icon: n.icon ? <n.icon /> : null }))] };
      return { key: r.path, label: r.name, icon: <Icon /> };
    });
    if (g.key === 'home') items.push(...children);
    else items.push({ key: `group:${g.key}`, label: g.label, icon: <g.icon />, children });
  }
  return items;
}

function NotificationsBell({ open, onClose }: { open: boolean; onClose: () => void }) {
  const setOpen = (v: boolean) => !v && onClose();
  const user = useAuthStore((s) => s.user);
  const q = useGet<{ items: Notification[]; total: number }>('/api/notifications', { page: 1, pageSize: 8 }, open);
  const items = q.data?.items ?? [];
  const levelColor: Record<string, string> = { info: 'blue', warn: 'orange', critical: 'red' };
  const navigate = useNavigate();
  return (
    <Modal open={open} onCancel={() => setOpen(false)} footer={null} title="消息通知" width={520} styles={{ body: { padding: 0 } }}>
      <div style={{ padding: 12, display: 'flex', justifyContent: 'flex-end' }}>
        <Button
          size="small"
          onClick={async () => {
            await api.post('/api/notifications/read', { all: true });
            useAuthStore.setState((s) => ({ user: s.user ? { ...s.user, unread: 0 } : s.user }));
            q.refetch();
          }}
        >
          全部标记已读
        </Button>
      </div>
      {q.isLoading && <Skeleton active paragraph={{ rows: 6 }} style={{ padding: 16 }} />}
      {!q.isLoading && !items.length && <div className="muted" style={{ padding: 24, textAlign: 'center' }}>暂无通知</div>}
      {items.map((n) => (
        <div
          key={n.id}
          className="notification-row"
          onClick={async () => {
            await api.post('/api/notifications/read', { ids: [n.id] });
            if (n.link) navigate(n.link);
            setOpen(false);
          }}
        >
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <Tag color={levelColor[n.level] ?? 'blue'} style={{ marginRight: 0 }}>
              {n.type}
            </Tag>
            <strong>{n.title}</strong>
          </div>
          {n.content && <div className="muted" style={{ marginTop: 4 }}>{n.content}</div>}
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>{new Date(n.created_at).toLocaleString('zh-CN')}</div>
        </div>
      ))}
      <div style={{ padding: 8, textAlign: 'center' }}>
        <Link to="/system/notifications" onClick={() => setOpen(false)}>
          查看全部
        </Link>
      </div>
    </Modal>
  );
}

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [text, setText] = useState('');
  const navigate = useNavigate();
  const routes = useVisibleRoutes();
  const matches = useMemo(() => {
    const t = text.trim().toLowerCase();
    const list = t ? routes.filter((r) => r.name.toLowerCase().includes(t) || r.path.includes(t) || GROUP_MAP[r.group].label.includes(t)) : routes.slice(0, 12);
    return list.slice(0, 20);
  }, [text, routes]);
  return (
    <Modal open={open} onCancel={onClose} footer={null} closable={false} width={560} styles={{ body: { padding: 0 } }}>
      <Input autoFocus size="large" prefix={<SearchOutlined />} placeholder="搜索菜单，例如：采购单 / 补货建议 / 广告活动" value={text} onChange={(e) => setText(e.target.value)} style={{ borderRadius: 0 }} />
      <div style={{ maxHeight: 400, overflow: 'auto', padding: 8 }}>
        {matches.map((r) => (
          <div
            key={r.path}
            className="palette-row"
            onClick={() => {
              navigate(r.path);
              onClose();
              setText('');
            }}
          >
            <span>{r.name}</span>
            <span className="muted" style={{ fontSize: 12 }}>
              {GROUP_MAP[r.group].label}
            </span>
          </div>
        ))}
        {!matches.length && <div className="muted" style={{ padding: 16, textAlign: 'center' }}>没有匹配的菜单</div>}
      </div>
    </Modal>
  );
}

export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const loaded = useAuthStore((s) => s.loaded);
  const { collapsed, setCollapsed, theme, toggleTheme } = useUiStore();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const { message } = AntApp.useApp();
  const stores = useGet<StoreOption[]>('/api/system/stores/options');
  const routes = useVisibleRoutes();
  const menuItems = useMemo(() => buildMenuItems(routes), [routes]);
  const dark = theme === 'dark';

  useEffect(() => {
    if (!loaded) useAuthStore.getState().fetchMe();
  }, [loaded]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  const active = findRoute(location.pathname);
  const activeMenuParent = active?.parent ?? (routes.some((r) => r.parent === active?.path) ? active?.path : undefined);
  const routeOpenKeys = () => active ? [`group:${active.group}`, ...(activeMenuParent ? [`submenu:${activeMenuParent}`] : [])] : [];
  const [openKeys, setOpenKeys] = useState<string[]>(routeOpenKeys);
  const [popupKeys, setPopupKeys] = useState<string[]>([]);
  const menuCollapsed = collapsed && !isMobile;
  // 路由变化时展开父级；平时保留用户点击产生的展开、收起状态。
  useEffect(() => {
    setOpenKeys(routeOpenKeys());
    setPopupKeys([]);
  }, [location.pathname]);
  const selectedKey = active?.parent ? active.path : active?.path ?? location.pathname;

  const breadcrumb = useMemo(() => {
    const items: BreadcrumbProps['items'] = [{ title: <Link to="/">首页</Link> }];
    if (active) {
      items.push({ title: GROUP_MAP[active.group].label });
      if (active.parent) {
        const parent = allRoutes.find((r) => r.path === active.parent);
        if (parent) items.push({ title: parent.name });
      }
      items.push({ title: active.name });
    }
    return items;
  }, [active]);

  const userMenu: MenuProps['items'] = [
    { key: 'profile', icon: <UserOutlined />, label: `${user?.name ?? ''}（${user?.role_name ?? ''}）` },
    { key: 'settings', icon: <SyncOutlined />, label: '账号设置' },
    { type: 'divider' },
    { key: 'logout', icon: <LogoutOutlined />, label: '退出登录', danger: true },
  ];

  const onUserMenu: MenuProps['onClick'] = async ({ key }) => {
    if (key === 'logout') {
      await logout();
      navigate('/login');
    } else if (key === 'settings') setProfileOpen(true);
    else setProfileOpen(true);
  };

  const headerRight = (
    <Space size={8}>
      <StoreSelect options={stores.data ?? []} />
      <Tooltip title="搜索菜单 ⌘K">
        <Button type="text" icon={<SearchOutlined />} onClick={() => setPaletteOpen(true)} />
      </Tooltip>
      <Tooltip title={dark ? '切换浅色' : '切换深色'}>
        <Button type="text" icon={dark ? <SunOutlined /> : <MoonOutlined />} onClick={toggleTheme} />
      </Tooltip>
      <Tooltip title="消息通知">
        <Badge count={user?.unread ?? 0} size="small">
          <Button type="text" icon={<BellOutlined />} onClick={() => setOpenBell(true)} />
        </Badge>
      </Tooltip>
    </Space>
  );
  const [openBell, setOpenBell] = useState(false);

  const sider = (
    <Sider width={232} collapsedWidth={56} collapsed={collapsed && !isMobile} trigger={null} className="app-sider" collapsible>
      <div className="brand" onClick={() => navigate('/')} style={{ cursor: 'pointer' }}>
        <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={28} height={28} />
        {(!collapsed || isMobile) && (
          <div className="brand-text">
            <strong>openlingxing</strong>
            <span>跨境电商 ERP</span>
          </div>
        )}
      </div>
      <Menu theme="dark" mode="inline" items={menuItems} selectedKeys={[selectedKey]} openKeys={menuCollapsed ? popupKeys : openKeys} onOpenChange={menuCollapsed ? setPopupKeys : setOpenKeys} onClick={({ key }) => !key.startsWith('group:') && navigate(key)} style={{ borderInlineEnd: 0 }} />
      <div className="sider-footer">{(!collapsed || isMobile) && <span>v0.1.0 · 开源跨境 ERP</span>}</div>
    </Sider>
  );

  return (
    <Layout style={{ minHeight: '100vh' }}>
      {!isMobile && sider}
      <Drawer open={isMobile && drawerOpen} onClose={() => setDrawerOpen(false)} placement="left" width={240} styles={{ body: { padding: 0, background: '#0f172a' } }} closeIcon={null}>
        {sider}
      </Drawer>
      <Layout>
        <Header className="app-header">
          <Space size={12}>
            <Button type="text" icon={isMobile ? <MenuUnfoldOutlined /> : collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />} onClick={() => (isMobile ? setDrawerOpen(true) : setCollapsed(!collapsed))} />
            {!isMobile && <Breadcrumb items={breadcrumb} />}
            {isMobile && <span className="brand-mobile">openlingxing</span>}
          </Space>
          <div className="header-right">
            {headerRight}
            <Dropdown menu={{ items: userMenu, onClick: onUserMenu }} placement="bottomRight">
              <Space style={{ cursor: 'pointer', padding: '0 4px' }}>
                <div className="avatar">{(user?.name ?? '?').slice(0, 1)}</div>
                {!isMobile && <span>{user?.name}</span>}
              </Space>
            </Dropdown>
          </div>
        </Header>
        <Content className="app-content">
          <DemoBanner />
          <Outlet />
        </Content>
        {isMobile && (
          <div className="mobile-tabbar">
            {[
              { path: '/', label: '首页', icon: <DashboardOutlined /> },
              { path: '/sales/orders', label: '订单', icon: <FundOutlined /> },
              { path: '/ads/dashboard', label: '广告', icon: <DashboardOutlined /> },
              { path: '/approvals', label: '审批', icon: <FileDoneOutlined /> },
              { path: '/system/profile', label: '我的', icon: <UserOutlined /> },
            ].map((t) => (
              <Link key={t.path} to={t.path} className={`tab ${location.pathname === t.path ? 'active' : ''}`}>
                {t.icon}
                <span>{t.label}</span>
              </Link>
            ))}
          </div>
        )}
      </Layout>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <NotificationsBell open={openBell} onClose={() => setOpenBell(false)} />
      <Modal title="账号设置" open={profileOpen} onCancel={() => setProfileOpen(false)} footer={null}>
        <ProfileForm onDone={() => setProfileOpen(false)} />
      </Modal>
    </Layout>
  );
}

function ProfileForm({ onDone }: { onDone: () => void }) {
  const [oldPassword, setOld] = useState('');
  const [newPassword, setNew] = useState('');
  const [confirm, setConfirm] = useState('');
  const { message } = AntApp.useApp();
  const user = useAuthStore((s) => s.user);
  const submit = async () => {
    if (newPassword.length < 6) return message.warning('新密码至少 6 位');
    if (newPassword !== confirm) return message.warning('两次输入的新密码不一致');
    await api.put('/api/auth/password', { oldPassword, newPassword });
    message.success('密码已修改');
    onDone();
  };
  return (
    <div className="profile-form">
      <div className="muted" style={{ marginBottom: 12 }}>
        {user?.name} · {user?.role_name} · {user?.email}
      </div>
      <Input.Password placeholder="原密码" value={oldPassword} onChange={(e) => setOld(e.target.value)} style={{ marginBottom: 8 }} />
      <Input.Password placeholder="新密码（至少 6 位）" value={newPassword} onChange={(e) => setNew(e.target.value)} style={{ marginBottom: 8 }} />
      <Input.Password placeholder="确认新密码" value={confirm} onChange={(e) => setConfirm(e.target.value)} style={{ marginBottom: 12 }} />
      <Button type="primary" block onClick={submit}>
        修改密码
      </Button>
    </div>
  );
}

export default AppShell;
