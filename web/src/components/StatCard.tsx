import type { ReactNode } from 'react';
import { Tooltip } from 'antd';
import { InfoCircleOutlined } from '@ant-design/icons';

export function StatCard({ label, value, sub, delta, accent = '#2563eb', tip, extra, onClick }: { label: ReactNode; value: ReactNode; sub?: ReactNode; delta?: ReactNode; accent?: string; tip?: string; extra?: ReactNode; onClick?: () => void }) {
  return (
    <div className="stat-card" onClick={onClick} style={{ cursor: onClick ? 'pointer' : undefined }}>
      <div className="accent" style={{ background: accent }} />
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <div className="label">
          {label}
          {tip && (
            <Tooltip title={tip}>
              <InfoCircleOutlined style={{ color: '#cbd5e1' }} />
            </Tooltip>
          )}
        </div>
        {extra}
      </div>
      <div className="value">{value}</div>
      {(sub || delta) && (
        <div className="sub">
          {delta}
          {sub && <span className="muted">{sub}</span>}
        </div>
      )}
    </div>
  );
}
