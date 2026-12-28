import React from 'react';
import type { GatewayStatus } from './index';
import { formatUptime } from './index';

interface StatusHeaderProps {
  status: GatewayStatus;
  uptime: number;
  connections: number;
  sessions: number;
  sparklineData: number[];
}

const statusLabel: Record<GatewayStatus, string> = {
  running: '运行中',
  degraded: '降级',
  stopped: '已停止',
};

export function StatusHeader({ status, uptime, connections, sessions }: StatusHeaderProps) {
  const live = status === 'running' || status === 'degraded';
  const dotColor = live ? 'var(--text-success)' : 'var(--text-outline-variant)';

  return (
    <div className="flex-shrink-0" style={{ padding: '10px 10px 8px', borderBottom: '1px solid var(--border-default)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span
          style={{
            width: 5,
            height: 5,
            borderRadius: '50%',
            flexShrink: 0,
            background: dotColor,
          }}
        />
        <span style={{ fontSize: 12, fontWeight: 650, color: 'var(--text-on-surface)', letterSpacing: '-0.01em' }}>
          Gateway
        </span>
        <span style={{ fontSize: 10, color: 'var(--text-outline)' }}>{statusLabel[status]}</span>
      </div>
      <div style={{ marginTop: 5, fontSize: 10, color: 'var(--text-outline)' }}>
        {live
          ? `${formatUptime(uptime)} · ${connections} 连接 · ${sessions} 会话`
          : '未运行'}
      </div>
    </div>
  );
}
