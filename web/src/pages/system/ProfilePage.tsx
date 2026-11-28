import { useState } from 'react';
import { App, Button, Card, Descriptions, Form, Input, Space, Tabs } from 'antd';
import { PageContainer } from '../../components/PageContainer.tsx';
import { useAuthStore } from '../../stores/auth.ts';
import { api } from '../../api/client.ts';

export default function ProfilePage() {
  const user = useAuthStore((s) => s.user);
  const fetchMe = useAuthStore((s) => s.fetchMe);
  const { message } = App.useApp();
  const [profile] = Form.useForm();
  const [pwd] = Form.useForm<{ oldPassword: string; newPassword: string; confirm: string }>();

  const saveProfile = async (values: { name: string; email?: string; phone?: string; title?: string }) => {
    await api.put('/api/auth/profile', values);
    await fetchMe();
    message.success('资料已更新');
  };

  const changePassword = async ({ oldPassword, newPassword, confirm }: { oldPassword: string; newPassword: string; confirm: string }) => {
    if (newPassword !== confirm) return message.warning('两次输入的新密码不一致');
    await api.put('/api/auth/password', { oldPassword, newPassword });
    pwd.resetFields();
    message.success('密码已修改');
  };

  return (
    <PageContainer title="个人中心">
      <Card size="small" style={{ maxWidth: 720 }} styles={{ body: { padding: 0 } }}>
        <Tabs
          items={[
            {
              key: 'info',
              label: '基本信息',
              children: (
                <div style={{ padding: 16 }}>
                  <Descriptions column={2} size="small" bordered colon={false}>
                    <Descriptions.Item label="用户名">{user?.username}</Descriptions.Item>
                    <Descriptions.Item label="姓名">{user?.name}</Descriptions.Item>
                    <Descriptions.Item label="角色">{user?.role_name}</Descriptions.Item>
                    <Descriptions.Item label="职位">{user?.title ?? '-'}</Descriptions.Item>
                    <Descriptions.Item label="邮箱" span={2}>{user?.email}</Descriptions.Item>
                    <Descriptions.Item label="权限数" span={2}>{user?.permissions.includes('*') ? '全部权限（超级管理员）' : `${user?.permissions.length ?? 0} 项`}</Descriptions.Item>
                  </Descriptions>
                  <Card type="inner" title="编辑资料" style={{ marginTop: 16 }}>
                    <Form form={profile} layout="vertical" initialValues={{ name: user?.name, email: user?.email, title: user?.title ?? undefined }} onFinish={saveProfile}>
                      <Space style={{ display: 'flex' }} align="start">
                        <Form.Item name="name" label="姓名" rules={[{ required: true }]} style={{ width: 200 }}><Input /></Form.Item>
                        <Form.Item name="title" label="职位" style={{ width: 200 }}><Input /></Form.Item>
                        <Form.Item name="email" label="邮箱" style={{ width: 260 }}><Input /></Form.Item>
                      </Space>
                      <Button type="primary" htmlType="submit">保存</Button>
                    </Form>
                  </Card>
                </div>
              ),
            },
            {
              key: 'password',
              label: '修改密码',
              children: (
                <Form form={pwd} layout="vertical" style={{ padding: 16, maxWidth: 400 }} onFinish={changePassword}>
                  <Form.Item name="oldPassword" label="原密码" rules={[{ required: true }]}><Input.Password /></Form.Item>
                  <Form.Item name="newPassword" label="新密码" rules={[{ required: true, min: 6, message: '至少 6 位' }]}><Input.Password /></Form.Item>
                  <Form.Item name="confirm" label="确认新密码" rules={[{ required: true }]}><Input.Password /></Form.Item>
                  <Button type="primary" htmlType="submit">修改密码</Button>
                </Form>
              ),
            },
          ]}
        />
      </Card>
    </PageContainer>
  );
}
