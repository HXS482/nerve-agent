import React, { useRef, useEffect } from 'react';
import type { SidebarLog } from './index';

interface LogTerminalProps {
  logs: SidebarLog[];
}

const levelTag: Record<string, { label: string; color: string }> = {
  info:  { label: 'SYS', color: 'var(--text-outline)' },
  warn:  { label: 'WARN', color: 'var(--text-warning)' },
  error: { label: 'ERR', color: 'var(--text-danger)' },
};

export function LogTerminal({ logs }: LogTerminalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const visible = logs.slice(-20);

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [logs.length]);

  return (
    <div className="flex-shrink-0" style={{ padding: '0 10px 10px' }}>
      <div
        style={{
          fontSize: 9,
          color: 'var(--text-outline)',
          marginBottom: 5,
        }}
      >
        日志
      </div>
      <div
        ref={containerRef}
        style={{
          border: '1px solid var(--border-default)',
          borderRadius: 'var(--radius-md)',
          padding: '6px 8px',
          fontFamily: 'var(--font-mono)',
          fontSize: 9,
          lineHeight: 1.6,
          color: 'var(--text-outline)',
          maxHeight: '160px',
          overflowY: 'auto',
          scrollbarWidth: 'thin',
          scrollbarColor: 'var(--scrollbar-thumb) transparent',
        }}
      >
        {visible.length > 0 ? (
          visible.map((log) => {
            const tag = levelTag[log.level] ?? levelTag.info;
            return (
              <div key={log.id}>
                <span style={{ color: 'var(--text-outline-variant)' }}>{log.timestamp}</span>{' '}
                <span style={{ color: tag.color }}>{tag.label}</span>{' '}
                <span style={{ color: 'var(--text-on-surface-variant)' }}>{log.text}</span>
              </div>
            );
          })
        ) : (
          <div style={{ color: 'var(--text-outline-variant)' }}>暂无日志</div>
        )}
      </div>
    </div>
  );
}
