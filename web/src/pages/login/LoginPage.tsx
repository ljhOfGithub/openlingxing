import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, Checkbox, Form, Input, App as AntApp } from 'antd';
import { LockOutlined, UserOutlined } from '@ant-design/icons';
import { useAuthStore } from '../../stores/auth.ts';
import { ApiError } from '../../api/client.ts';

export default function LoginPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const login = useAuthStore((s) => s.login);
  const { message } = AntApp.useApp();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = params.get('next') || '/';

  const submit = async (values: { username: string; password: string }) => {
    setLoading(true);
    setError(null);
    try {
      await login(values.username.trim(), values.password);
      message.success('欢迎回来');
      navigate(next, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '登录失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-hero">
          <div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                marginBottom: 24,
              }}
            >
              <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={40} height={40} />
              <span style={{ fontSize: 18, fontWeight: 700 }}>
                openlingxing
              </span>
            </div>
            <h1>
              跨境电商ERP
              <br />
              业财一体化 · 精细化运营
            </h1>
            <p>
              运营、供应链、财务、广告、客服与 BI
              本地工作台，内置四个平台的演示流程。
            </p>
          </div>
          <ul>
            <li>进销存一体：采购、FBA 发货、补货建议、海外仓与物流全链路</li>
            <li>
              实时利润：FIFO / 移动加权 / 月末加权三种计价，订单级回款跟踪
            </li>
            <li>全流程广告：关键词调研、自动规则、分时策略、关键词抢位</li>
            <li>
              35 种预警模型、角色数据权限、可配置 AI
              服务；真实平台连接器尚未接入
            </li>
          </ul>
        </div>
        <div className="login-form">
          <h2 style={{ marginTop: 0, marginBottom: 4 }}>登录</h2>
          <p className="muted" style={{ marginBottom: 20 }}>
            使用你的账号登录工作台
          </p>
          {error && (
            <Alert
              type="error"
              message={error}
              showIcon
              style={{ marginBottom: 16 }}
            />
          )}
          <Form
            layout="vertical"
            onFinish={submit}
            initialValues={{
              username: 'admin',
              password: 'admin123',
              remember: true,
            }}
            requiredMark={false}
          >
            <Form.Item
              name="username"
              label="用户名"
              rules={[{ required: true, message: '请输入用户名' }]}
            >
              <Input
                size="large"
                prefix={<UserOutlined />}
                placeholder="用户名"
                autoFocus
              />
            </Form.Item>
            <Form.Item
              name="password"
              label="密码"
              rules={[{ required: true, message: '请输入密码' }]}
            >
              <Input.Password
                size="large"
                prefix={<LockOutlined />}
                placeholder="密码"
              />
            </Form.Item>
            <Form.Item
              name="remember"
              valuePropName="checked"
              style={{ marginBottom: 16 }}
            >
              <Checkbox>记住我（7 天内免登录）</Checkbox>
            </Form.Item>
            <Button
              type="primary"
              htmlType="submit"
              size="large"
              block
              loading={loading}
            >
              登录
            </Button>
          </Form>
          <div className="muted" style={{ marginTop: 18, lineHeight: 1.8 }}>
            演示账号：admin / admin123（超级管理员）
            <br />
            其他角色：zhangxiao（运营）、zhoumin（财务）、chenjie（供应链）、sunli（客服），密码均为
            demo123
          </div>
        </div>
      </div>
    </div>
  );
}
