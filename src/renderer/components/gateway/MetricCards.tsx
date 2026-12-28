import React from 'react';

interface MetricCardsProps {
  sessions: number;
  memoryBytes: number;
  errorCount: number;
  running: boolean;
}

export function MetricCards({ sessions, memoryBytes, errorCount, running }: MetricCardsProps) {
  const memMB = running ? Math.round(memoryBytes / 1024 / 1024) : 0;

  const metrics = [
    { label: '会话', value: running ? sessions : 0, unit: '' },
    { label: '内存', value: memMB, unit: 'MB' },
    { label: '错误', value: errorCount, unit: '' },
  ];

  return (
    <div
      className="flex-shrink-0"
      style={{
        display: 'flex',
        padding: '8px 10px',
        gap: 0,
        borderBottom: '1px solid var(--border-default)',
      }}
    >
      {metrics.map((m) => (
        <div key={m.label} style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 9, color: 'var(--text-outline)' }}>{m.label}</div>
          <div style={{ marginTop: 1, fontSize: 13, fontWeight: 600, color: 'var(--text-on-surface)' }}>
            {m.value}
            {m.unit && (
              <span style={{ fontSize: 9, fontWeight: 400, color: 'var(--text-outline)', marginLeft: 2 }}>
                {m.unit}
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
