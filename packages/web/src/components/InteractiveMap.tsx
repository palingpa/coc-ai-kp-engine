import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import {
  Clock,
  Compass,
  Contrast,
  Layers,
  MapPin,
  Maximize2,
  Minimize2,
  Navigation,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PublicMapMarker, PublicMapState } from '@coc-kp/shared';
import type { ThemeMode } from '../hooks/useTheme';

interface InteractiveMapProps {
  maps: PublicMapState;
  theme?: ThemeMode;
  disabled?: boolean;
  onTravel: (targetLocationId: string, targetSubAreaId?: string) => void;
}

export function InteractiveMap({ maps, theme = 'dark', disabled, onTravel }: InteractiveMapProps) {
  const isLight = theme === 'light';
  const hasOverworld = Boolean(maps.overworld);
  const hasInterior = Boolean(maps.currentInterior);

  const [viewMode, setViewMode] = useState<'overworld' | 'interior'>(
    hasInterior ? 'interior' : 'overworld'
  );
  const [invertBlueprint, setInvertBlueprint] = useState<boolean>(
    !isLight && (maps.currentInterior?.invertForDarkMode ?? true)
  );
  const [selectedMarker, setSelectedMarker] = useState<PublicMapMarker | null>(null);
  const [expanded, setExpanded] = useState(false);

  // Pan & zoom state
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const draggingRef = useRef(false);
  const dragStartRef = useRef({ x: 0, y: 0, ox: 0, oy: 0 });
  const movedRef = useRef(false);

  // Auto-sync invert preference & mode when interior map or theme changes
  const interiorMapId = maps.currentInterior?.mapId ?? null;
  useEffect(() => {
    if (maps.currentInterior) {
      setInvertBlueprint(!isLight && maps.currentInterior.invertForDarkMode);
    } else if (viewMode === 'interior') {
      setViewMode('overworld');
    }
  }, [interiorMapId, isLight, maps.currentInterior, viewMode]);

  const resetTransform = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.16 : 0.86;
    setScale((prev) => Math.min(3.5, Math.max(0.65, Number((prev * factor).toFixed(3)))));
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    // Only drag with primary button and not when clicking a button
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    draggingRef.current = true;
    movedRef.current = false;
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      ox: offset.x,
      oy: offset.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      movedRef.current = true;
    }
    setOffset({
      x: dragStartRef.current.ox + dx,
      y: dragStartRef.current.oy + dy,
    });
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture already released
    }
  };

  const activeMode = viewMode === 'interior' && hasInterior ? 'interior' : 'overworld';

  const currentOverworldMarker = maps.overworld?.markers.find((m) => m.isCurrent) ?? null;

  const renderCanvas = (fullHeight: boolean) => {
    if (!hasOverworld && !hasInterior) {
      return (
        <div className="flex h-64 flex-col items-center justify-center gap-2 text-xs text-[#6f818d]">
          <Compass className="h-6 w-6 opacity-50" />
          <span>当前模组暂无可用公开地图资产</span>
        </div>
      );
    }

    const overworld = maps.overworld;
    const interior = maps.currentInterior;

    return (
      <div
        className={`relative w-full overflow-hidden rounded border border-[#22323d] bg-[#070b0e] select-none ${
          fullHeight ? 'h-[76vh]' : 'h-[310px]'
        } cursor-grab active:cursor-grabbing`}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {/* Subtle blueprint grid background */}
        <div
          className={`pointer-events-none absolute inset-0 ${isLight ? 'opacity-45' : 'opacity-20'}`}
          style={{
            backgroundImage: isLight
              ? 'linear-gradient(to right, #c7bda8 1px, transparent 1px), linear-gradient(to bottom, #c7bda8 1px, transparent 1px)'
              : 'linear-gradient(to right, #1f3340 1px, transparent 1px), linear-gradient(to bottom, #1f3340 1px, transparent 1px)',
            backgroundSize: '28px 28px',
          }}
        />

        {/* Transformable Map Layer */}
        <div
          className="flex h-full w-full items-center justify-center transition-transform duration-75 ease-out"
          style={{
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
            transformOrigin: 'center center',
          }}
        >
          {activeMode === 'overworld' && overworld && (
            <div
              className="relative max-h-full max-w-full"
              style={{
                aspectRatio: `${overworld.width} / ${overworld.height}`,
                width: '100%',
              }}
            >
              <img
                src={overworld.imageUrl}
                alt={overworld.title}
                draggable={false}
                className="h-full w-full rounded object-contain opacity-92"
              />

              {/* Overlays SVG (normalized 0..1 -> 0..1000 viewBox) */}
              {overworld.overlays.length > 0 && (
                <svg
                  viewBox="0 0 1000 1000"
                  preserveAspectRatio="none"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                >
                  {overworld.overlays.map((overlay) => (
                    <g key={overlay.id}>
                      {overlay.lines.map((line, idx) => (
                        <polyline
                          key={idx}
                          fill="none"
                          stroke={line.stroke || '#c9a66b'}
                          strokeWidth={4}
                          strokeDasharray={line.dashed ? '12 8' : undefined}
                          strokeOpacity={0.85}
                          points={line.points
                            .map((p) => `${p.x * 1000},${p.y * 1000}`)
                            .join(' ')}
                        />
                      ))}
                      {overlay.annotations.map((ann, idx) => (
                        <text
                          key={idx}
                          x={ann.point.x * 1000}
                          y={ann.point.y * 1000}
                          fill={isLight ? '#3d2c10' : '#f4dfba'}
                          fontSize="22"
                          fontWeight="600"
                          textAnchor="middle"
                          style={{
                            textShadow: isLight
                              ? '0 1px 4px rgba(255,252,244,0.95)'
                              : '0 2px 6px #000',
                          }}
                        >
                          {ann.text}
                        </text>
                      ))}
                    </g>
                  ))}
                </svg>
              )}

              {/* Interactive Location Markers */}
              {overworld.markers.map((marker) => {
                const isSelected = selectedMarker?.locationId === marker.locationId;
                return (
                  <button
                    key={marker.locationId}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (movedRef.current) return;
                      setSelectedMarker(marker);
                    }}
                    style={{
                      left: `${marker.coord.x * 100}%`,
                      top: `${marker.coord.y * 100}%`,
                    }}
                    className="group absolute -translate-x-1/2 -translate-y-1/2 focus:outline-none"
                    title={marker.displayName}
                  >
                    {marker.isCurrent && (
                      <span className="animate-beacon pointer-events-none absolute -inset-2 rounded-full border-2 border-[#38e08e]" />
                    )}
                    <span
                      className={`relative flex h-5 w-5 items-center justify-center rounded-full border text-[9px] font-bold shadow-md transition group-hover:scale-125 ${
                        marker.isCurrent
                          ? 'border-[#b9ffda] bg-[#167e4f] text-white shadow-[0_0_12px_rgba(56,224,142,0.8)]'
                          : isSelected
                            ? 'border-[#fff1d4] bg-[#c9a66b] text-[#090c0e]'
                            : marker.visited
                              ? 'border-[#8ed8e6] bg-[#143742]/95 text-[#d7f5fa]'
                              : 'border-[#c9a66b]/85 bg-[#1b160e]/95 text-[#f0d59d]'
                      }`}
                    >
                      {marker.mapCode ? (
                        <span className="font-mono-dossier leading-none">{marker.mapCode}</span>
                      ) : (
                        <MapPin className="h-3 w-3" />
                      )}
                    </span>

                    {/* Hover / current label pill */}
                    <span
                      className={`pointer-events-none absolute left-1/2 top-full mt-1 -translate-x-1/2 whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] font-medium shadow-lg transition ${
                        marker.isCurrent || isSelected
                          ? 'border-[#c9a66b]/70 bg-[#0a0f13]/95 text-[#f6e8c8] opacity-100'
                          : 'border-[#253642] bg-[#0a0f13]/90 text-[#d8e0e5] opacity-0 group-hover:opacity-100'
                      }`}
                    >
                      {marker.displayName}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {activeMode === 'interior' && interior && (
            <div
              className="relative max-h-full max-w-full"
              style={{
                aspectRatio: `${interior.width} / ${interior.height}`,
                width: '100%',
              }}
            >
              <img
                src={interior.imageUrl}
                alt={interior.title}
                draggable={false}
                className={`h-full w-full rounded object-contain transition duration-200 ${
                  invertBlueprint ? 'blueprint-invert' : ''
                }`}
              />

              {/* SVG Fog-of-War Mask Overlay for Unexplored Sub-Areas */}
              {interior.activeFogPolygons.length > 0 && (
                <svg
                  viewBox="0 0 1000 1000"
                  preserveAspectRatio="none"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                >
                  <defs>
                    <pattern
                      id={`fog-hatch-${interior.mapId}`}
                      width="18"
                      height="18"
                      patternUnits="userSpaceOnUse"
                      patternTransform="rotate(45)"
                    >
                      <line
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="18"
                        stroke={isLight ? '#b4a993' : '#1e2d37'}
                        strokeWidth="4"
                      />
                    </pattern>
                  </defs>
                  {interior.activeFogPolygons.map((fog) => (
                    <g key={fog.id}>
                      <polygon
                        points={fog.polygon
                          .map((p) => `${p.x * 1000},${p.y * 1000}`)
                          .join(' ')}
                        fill={isLight ? '#d8d0c0' : '#080c0f'}
                        fillOpacity="0.93"
                        stroke={isLight ? '#a69a84' : '#253642'}
                        strokeWidth="2"
                      />
                      <polygon
                        points={fog.polygon
                          .map((p) => `${p.x * 1000},${p.y * 1000}`)
                          .join(' ')}
                        fill={`url(#fog-hatch-${interior.mapId})`}
                        fillOpacity="0.55"
                      />
                    </g>
                  ))}
                </svg>
              )}

              {/* Revealed Sub-Area Markers */}
              {interior.revealedSubAreas.map((sub) => {
                if (!sub.point) return null;
                const currentLocId = currentOverworldMarker?.locationId;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    disabled={disabled || sub.isCurrent || !currentLocId}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (movedRef.current || !currentLocId || sub.isCurrent) return;
                      onTravel(currentLocId, sub.id);
                    }}
                    style={{
                      left: `${sub.point.x * 100}%`,
                      top: `${sub.point.y * 100}%`,
                    }}
                    className="group absolute -translate-x-1/2 -translate-y-1/2 focus:outline-none disabled:cursor-default"
                    title={sub.isCurrent ? `当前所在：${sub.displayName}` : `移动至 ${sub.displayName}`}
                  >
                    {sub.isCurrent && (
                      <span className="animate-beacon pointer-events-none absolute -inset-2 rounded-full border-2 border-[#38e08e]" />
                    )}
                    <span
                      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-medium shadow-md transition ${
                        sub.isCurrent
                          ? 'border-[#38e08e] bg-[#0b271b]/95 text-[#aef7d0]'
                          : 'border-[#55b2c2]/75 bg-[#09161c]/90 text-[#c9eff6] hover:border-[#c9a66b] hover:text-[#f8e4be]'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          sub.isCurrent ? 'bg-[#38e08e]' : 'bg-[#55b2c2]'
                        }`}
                      />
                      {sub.displayName}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Zoom Controls Overlay */}
        <div className="absolute right-2.5 top-2.5 flex flex-col gap-1 rounded border border-[#22323d] bg-[#090e12]/90 p-1 shadow-lg">
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(3.5, Number((s * 1.25).toFixed(2))))}
            className="rounded p-1 text-[#9fb1bc] transition hover:bg-[#16222a] hover:text-white"
            title="放大"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.65, Number((s * 0.8).toFixed(2))))}
            className="rounded p-1 text-[#9fb1bc] transition hover:bg-[#16222a] hover:text-white"
            title="缩小"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={resetTransform}
            className="rounded p-1 text-[#9fb1bc] transition hover:bg-[#16222a] hover:text-white"
            title="重置视野"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="rounded p-1 text-[#c9a66b] transition hover:bg-[#16222a] hover:text-[#f5dfa8]"
            title={expanded ? '退出全屏' : '展开大图'}
          >
            {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>

        {/* Scale & Map Title Pill */}
        <div className="pointer-events-none absolute left-2.5 top-2.5 flex items-center gap-2 rounded border border-[#22323d] bg-[#090e12]/88 px-2.5 py-1 text-[11px] text-[#cfd9df]">
          <span className="font-medium text-[#ebd6a9]">
            {activeMode === 'interior' ? interior?.title : overworld?.title}
          </span>
          <span className="font-mono-dossier text-[10px] text-[#788a96]">
            {Math.round(scale * 100)}%
          </span>
        </div>

        {/* Selected Overworld Marker Action Card */}
        {activeMode === 'overworld' && selectedMarker && (
          <div className="absolute inset-x-2.5 bottom-2.5 flex flex-wrap items-center justify-between gap-2 rounded border border-[#c9a66b]/55 bg-[#0a1014]/95 px-3.5 py-2.5 shadow-xl backdrop-blur-sm">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {selectedMarker.mapCode && (
                  <span className="rounded bg-[#c9a66b]/20 px-1.5 py-0.5 font-mono-dossier text-[10px] font-bold text-[#e6c98e]">
                    #{selectedMarker.mapCode}
                  </span>
                )}
                <span className="truncate text-xs font-semibold text-[#f3ead6]">
                  {selectedMarker.displayName}
                </span>
                {selectedMarker.isCurrent && (
                  <span className="rounded bg-[#38e08e]/20 px-1.5 py-0.5 text-[10px] text-[#38e08e]">
                    当前所在
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-center gap-3 text-[11px] text-[#899aa5]">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3 text-[#c9a66b]" />
                  预计路程 {selectedMarker.estimatedTravelMinutes} 分钟
                </span>
                <span>{selectedMarker.visited ? '已踏足' : '未探索'}</span>
                {selectedMarker.hasInteriorMap && (
                  <span className="text-[#55b2c2]">含室内平面图</span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedMarker(null)}
                className="rounded border border-[#2a3944] px-2.5 py-1 text-[11px] text-[#8f9ea8] hover:text-white"
              >
                收起
              </button>
              {!selectedMarker.isCurrent && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    onTravel(selectedMarker.locationId);
                    setSelectedMarker(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded border border-[#c9a66b]/75 bg-[#c9a66b]/22 px-3 py-1 text-[11px] font-semibold text-[#f8e6c2] transition hover:bg-[#c9a66b]/35 disabled:opacity-50"
                >
                  <Navigation className="h-3 w-3" />
                  前往此地
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  const toolbar = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex rounded border border-[#243440] bg-[#0a1014] p-0.5 text-[11px]">
        <button
          type="button"
          onClick={() => {
            setViewMode('overworld');
            resetTransform();
          }}
          disabled={!hasOverworld}
          className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition disabled:opacity-40 ${
            activeMode === 'overworld'
              ? 'bg-[#c9a66b]/22 text-[#f6e4be]'
              : 'text-[#8999a3] hover:text-[#dfe5e9]'
          }`}
        >
          <Compass className="h-3 w-3" />
          区域总图
        </button>
        <button
          type="button"
          onClick={() => {
            setViewMode('interior');
            resetTransform();
          }}
          disabled={!hasInterior}
          className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition disabled:opacity-40 ${
            activeMode === 'interior'
              ? 'bg-[#55b2c2]/22 text-[#cbf3fa]'
              : 'text-[#8999a3] hover:text-[#dfe5e9]'
          }`}
        >
          <Layers className="h-3 w-3" />
          室内平面图
        </button>
      </div>

      {activeMode === 'interior' && hasInterior && (
        <button
          type="button"
          onClick={() => setInvertBlueprint((v) => !v)}
          className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] transition ${
            invertBlueprint
              ? 'border-[#55b2c2]/65 bg-[#0e242b] text-[#9ee4f0]'
              : 'border-[#273844] bg-[#0c1216] text-[#8d9ca6] hover:text-[#dfe5e9]'
          }`}
          title="将黑白线稿平面图切换为暗黑蓝图反色滤镜"
        >
          <Contrast className="h-3 w-3" />
          {invertBlueprint ? '暗黑蓝图反色：开' : '暗黑蓝图反色：关'}
        </button>
      )}
    </div>
  );

  // Quick discovered location chips below map
  const quickLocations = maps.overworld?.markers ?? [];

  return (
    <>
      <div className="space-y-2.5">
        {toolbar}
        {renderCanvas(false)}

        {activeMode === 'overworld' && quickLocations.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-[#788a96]">
              <span>已发现地点（{quickLocations.length}）</span>
              <span>滚轮缩放 · 拖拽平移 · 点击标记前往</span>
            </div>
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto pr-1">
              {quickLocations.map((m) => (
                <button
                  key={m.locationId}
                  type="button"
                  onClick={() => setSelectedMarker(m)}
                  className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] transition ${
                    m.isCurrent
                      ? 'border-[#38e08e]/60 bg-[#0b2117] text-[#9ff3c8]'
                      : selectedMarker?.locationId === m.locationId
                        ? 'border-[#c9a66b] bg-[#c9a66b]/20 text-[#f8e6c2]'
                        : 'border-[#22323d] bg-[#0c1318] text-[#9eb0ba] hover:border-[#3d5667] hover:text-[#e5dfd2]'
                  }`}
                >
                  {m.mapCode && (
                    <span className="font-mono-dossier text-[10px] opacity-75">{m.mapCode}</span>
                  )}
                  <span>{m.displayName}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {activeMode === 'interior' && maps.currentInterior && (
          <div className="flex items-center justify-between text-[11px] text-[#7c8e99]">
            <span>
              已探索分区 {maps.currentInterior.revealedSubAreas.length} · 迷雾封锁区{' '}
              {maps.currentInterior.activeFogPolygons.length}
            </span>
            <span>点击已解锁房间标签移动</span>
          </div>
        )}
      </div>

      {/* Fullscreen Map Modal */}
      {expanded && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-4 backdrop-blur-sm">
          <div className="archive-panel flex w-full max-w-6xl flex-col gap-3 rounded-lg p-4">
            <div className="flex items-center justify-between border-b border-[#22323d] pb-2.5">
              <div className="font-narrative text-sm font-semibold text-[#f3ead6]">
                勘察地图全屏视图
              </div>
              <div className="flex items-center gap-3">
                {toolbar}
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  className="rounded border border-[#2d3e4a] px-3 py-1 text-xs text-[#b5c3cc] hover:bg-[#17222a] hover:text-white"
                >
                  关闭全屏
                </button>
              </div>
            </div>
            {renderCanvas(true)}
          </div>
        </div>
      )}
    </>
  );
}
