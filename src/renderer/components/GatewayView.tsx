/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GatewayView — IM Gateway Control Panel (Right Sidebar)
 * 仪表盘风格容器：渐变光晕 + HeroGauge + 紧凑指标 + 胶囊按钮
 */

import React, { useEffect, useMemo, useCallback } from 'react';
import { useGatewayStore } from '../stores/gatewayStore';
import { StatusHeader } from './gateway/StatusHeader';
import { MetricCards } from './gateway/MetricCards';
import { ControlButtons } from './gateway/ControlButtons';
import { AdapterList } from './gateway/AdapterList';
import { LogTerminal } from './gateway/LogTerminal';

// ── Component ────────────────────────────────────────────────
export function GatewayView() {
  const {
    status,
    uptime,
    connections,
    sessions,
    memory,
    sparklineData,
    adapters,
    bridgeHealth,
    logs,
    loading,
    initialize,
    refresh,
    startGateway,
    stopGateway,
    setAdapterEnabled,
    setBridgeEnabled,
  } = useGatewayStore();
  const errorCount = useMemo(() => logs.filter((entry) => entry.level === 'error').length, [logs]);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  useEffect(() => {
    if (status !== 'running') return;
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [status, refresh]);

  const handleStart = useCallback(async () => {
    await startGateway();
  }, [startGateway]);

  const handleStop = useCallback(async () => {
    await stopGateway();
  }, [stopGateway]);

  const handleAdapterToggle = useCallback(async (name: string, enabled: boolean) => {
    await setAdapterEnabled(name, enabled);
  }, [setAdapterEnabled]);

  const handleBridgeToggle = useCallback(async (enabled: boolean) => {
    await setBridgeEnabled(enabled);
  }, [setBridgeEnabled]);

  // ── Render ──
  return (
    <div
      className="w-full h-full flex flex-col overflow-hidden select-none relative"
      style={{
        color: 'var(--text-on-surface)',
        fontFamily: 'var(--font-sans)',
        // 侧栏卡片负责底色，面板内容保持透明并铺满卡片
        backgroundColor: 'transparent',
      }}
    >
      {/* Background glow */}
      <div
        style={{
          position: 'absolute',
          top: '-40px',
          left: '50%',
          transform: 'translateX(-50%)',
          width: '200px',
          height: '120px',
          background: 'radial-gradient(ellipse, var(--accent-primary-container) 0%, transparent 70%)',
          opacity: 0.06,
          pointerEvents: 'none',
        }}
      />

      <StatusHeader
        status={status}
        uptime={uptime}
        connections={connections}
        sessions={sessions}
        sparklineData={sparklineData}
      />
      <MetricCards
        sessions={sessions}
        memoryBytes={memory}
        errorCount={errorCount}
        running={status === 'running'}
      />
      <ControlButtons status={status} loading={loading} onStart={handleStart} onStop={handleStop} />
      <AdapterList adapters={adapters} running={status === 'running'} onToggle={handleAdapterToggle} bridgeHealth={bridgeHealth} onBridgeToggle={handleBridgeToggle} />
      <LogTerminal logs={logs} />
    </div>
  );
}
