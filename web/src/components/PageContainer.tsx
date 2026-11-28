import type { ReactNode } from 'react';
import { Skeleton } from 'antd';

export function PageContainer({ title, desc, extra, children, loading, className }: { title?: ReactNode; desc?: ReactNode; extra?: ReactNode; children: ReactNode; loading?: boolean; className?: string }) {
  return (
    <div className={className}>
      {(title || extra) && (
        <div className="page-head">
          <div>
            {title && <h2>{title}</h2>}
            {desc && <div className="desc">{desc}</div>}
          </div>
          {extra && <div className="page-head-extra">{extra}</div>}
        </div>
      )}
      {loading ? <Skeleton active paragraph={{ rows: 8 }} /> : children}
    </div>
  );
}
