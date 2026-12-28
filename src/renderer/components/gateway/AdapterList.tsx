import React from 'react';
import type { AdapterInfo } from '../../../shared/types';

interface AdapterListProps {
  adapters: AdapterInfo[];
  running: boolean;
  onToggle: (name: string, enabled: boolean) => void;
  bridgeHealth: { toolCount: number; tunnelUrl: string | null } | null;
  onBridgeToggle: (enabled: boolean) => void;
}

function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="relative cursor-pointer flex-shrink-0"
      style={{
        width: 28,
        height: 16,
        borderRadius: 8,
        padding: 0,
        border: 'none',
        backgroundColor: on ? 'var(--text-on-surface)' : 'var(--bg-surface-container-highest)',
        transition: 'background-color 0.15s',
      }}
    >
      <span
        style={{
          position: 'absolute',
          top: 2,
          width: 12,
          height: 12,
          borderRadius: '50%',
          backgroundColor: on ? 'var(--bg-background)' : 'var(--text-outline)',
          left: on ? 14 : 2,
          transition: 'left 0.15s, background-color 0.15s',
        }}
      />
    </button>
  );
}

function Row({
  name,
  on,
  muted,
  extra,
  onToggle,
  last,
}: {
  name: string;
  on: boolean;
  muted?: boolean;
  extra?: React.ReactNode;
  onToggle: () => void;
  last?: boolean;
}) {
  return (
    <div
      className="flex items-center justify-between"
      style={{
        padding: '7px 10px',
        borderBottom: last ? 'none' : '1px solid var(--border-default)',
      }}
    >
      <div className="flex items-center gap-2 min-w-0">
        <span
          className="flex-shrink-0"
          style={{
            width: 4,
            height: 4,
            borderRadius: '50%',
            backgroundColor: on ? 'var(--text-success)' : 'var(--text-outline-variant)',
          }}
        />
        <span
          className="truncate"
          style={{
            fontSize: 10.5,
            fontWeight: 500,
            color: on ? 'var(--text-on-surface)' : muted ? 'var(--text-outline)' : 'var(--text-on-surface)',
          }}
        >
          {name}
        </span>
        {extra}
      </div>
      <Toggle on={on} onClick={onToggle} />
    </div>
  );
}

export function AdapterList({ adapters, running, onToggle, bridgeHealth, onBridgeToggle }: AdapterListProps) {
  const bridgeEnabled = bridgeHealth !== null;

  return (
    <div className="flex-shrink-0" style={{ padding: '0 10px', marginBottom: '10px' }}>
      <div style={{ fontSize: 9, color: 'var(--text-outline)', margin: '0 0 5px 0' }}>适配器</div>

      <div
        style={{
          border: '1px solid var(--border-default)',
          borderRadius: 'var(--radius-md)',
          overflow: 'hidden',
        }}
      >
        {adapters.length === 0 ? (
          <div
            className="flex items-center justify-center"
            style={{ height: 32, color: 'var(--text-outline)', fontSize: 10 }}
          >
            {running ? '暂无适配器' : 'Gateway 未启动'}
          </div>
        ) : (
          adapters.map((ad, idx) => (
            <Row
              key={ad.name}
              name={ad.name}
              on={ad.connected}
              muted={!ad.connected}
              last={idx === adapters.length - 1}
              onToggle={() => onToggle(ad.name, !ad.enabled)}
            />
          ))
        )}
      </div>

      <div
        style={{
          border: '1px solid var(--border-default)',
          borderRadius: 'var(--radius-md)',
          overflow: 'hidden',
          marginTop: 6,
        }}
      >
        <Row
          name="MCP Bridge"
          on={bridgeEnabled}
          extra={
            bridgeHealth && (
              <span style={{ fontSize: 9, color: 'var(--text-outline)' }}>
                {bridgeHealth.toolCount} tools
              </span>
            )
          }
          last
          onToggle={() => onBridgeToggle(!bridgeEnabled)}
        />
      </div>
    </div>
  );
}
