import React from 'react';
import { Loader2 } from 'lucide-react';
import type { GatewayStatus } from './index';

interface ControlButtonsProps {
  status: GatewayStatus;
  loading: boolean;
  onStart: () => void;
  onStop: () => void;
}

export function ControlButtons({ status, loading, onStart, onStop }: ControlButtonsProps) {
  const isRunning = status === 'running';
  const startDisabled = isRunning || loading;
  const stopDisabled = status === 'stopped' || loading;

  const base: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 28,
    borderRadius: 'var(--radius-md)',
    fontSize: 10.5,
    fontWeight: 600,
    cursor: 'pointer',
    transition: 'background-color 0.15s, color 0.15s, border-color 0.15s',
  };

  return (
    <div className="flex flex-shrink-0" style={{ padding: '10px 10px 8px', gap: 6 }}>
      <button
        type="button"
        onClick={onStart}
        disabled={startDisabled}
        className="flex-1 disabled:cursor-not-allowed"
        style={{
          ...base,
          background: startDisabled ? 'transparent' : 'var(--text-on-surface)',
          border: `1px solid ${startDisabled ? 'var(--border-default)' : 'var(--text-on-surface)'}`,
          color: startDisabled ? 'var(--text-outline-variant)' : 'var(--bg-background)',
        }}
      >
        {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : '启动'}
      </button>

      <button
        type="button"
        onClick={onStop}
        disabled={stopDisabled}
        className="disabled:cursor-not-allowed"
        style={{
          ...base,
          padding: '0 12px',
          background: 'transparent',
          border: '1px solid var(--border-default)',
          color: stopDisabled ? 'var(--text-outline-variant)' : 'var(--text-on-surface)',
        }}
      >
        {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : '停止'}
      </button>
    </div>
  );
}
