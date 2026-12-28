import { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Clock,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  MapPin,
  RotateCcw,
  X,
} from 'lucide-react';
import type { SaveBranchNode } from '@coc-kp/shared';

interface SaveBranchModalProps {
  open: boolean;
  branches: SaveBranchNode[];
  currentBranchNodeId: string;
  onClose: () => void;
  onCreateCheckpoint: (label: string) => Promise<void>;
  onRewind: (targetBranchNodeId: string, forkNewBranch: boolean, forkLabel?: string) => Promise<void>;
}

const NODE_KIND_META: Record<
  SaveBranchNode['kind'],
  { label: string; colorClass: string; dotClass: string }
> = {
  manual: {
    label: '手动档案点',
    colorClass: 'border-[#c9a66b]/55 bg-[#c9a66b]/15 text-[#f2d8a0]',
    dotClass: 'bg-[#c9a66b]',
  },
  act_milestone: {
    label: '幕间里程碑',
    colorClass: 'border-[#38e08e]/55 bg-[#0b2318] text-[#98f2c2]',
    dotClass: 'bg-[#38e08e]',
  },
  branch_fork: {
    label: '平行分支',
    colorClass: 'border-[#55b2c2]/55 bg-[#0d2229] text-[#9de6f2]',
    dotClass: 'bg-[#55b2c2]',
  },
  loop_snapshot: {
    label: '时间快照',
    colorClass: 'border-purple-400/50 bg-purple-950/50 text-purple-200',
    dotClass: 'bg-purple-400',
  },
  auto_turn: {
    label: '回合节点',
    colorClass: 'border-[#2b3c48] bg-[#10181e] text-[#98a8b2]',
    dotClass: 'bg-[#5d7382]',
  },
};

interface TreeRow {
  node: SaveBranchNode;
  depth: number;
  isOnCurrentPath: boolean;
}

export function SaveBranchModal({
  open,
  branches,
  currentBranchNodeId,
  onClose,
  onCreateCheckpoint,
  onRewind,
}: SaveBranchModalProps) {
  const [checkpointLabel, setCheckpointLabel] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [forkLabel, setForkLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const treeRows = useMemo<TreeRow[]>(() => {
    const byId = new Map<string, SaveBranchNode>();
    const childrenMap = new Map<string, SaveBranchNode[]>();
    const roots: SaveBranchNode[] = [];

    for (const node of branches) {
      byId.set(node.id, node);
    }

    for (const node of branches) {
      if (node.parentNodeId && byId.has(node.parentNodeId)) {
        const list = childrenMap.get(node.parentNodeId) ?? [];
        list.push(node);
        childrenMap.set(node.parentNodeId, list);
      } else {
        roots.push(node);
      }
    }

    // Compute active lineage from currentBranchNodeId up to root
    const activePath = new Set<string>();
    let cursor: string | null = currentBranchNodeId;
    let guard = 0;
    while (cursor && byId.has(cursor) && guard < 1000) {
      activePath.add(cursor);
      cursor = byId.get(cursor)!.parentNodeId;
      guard++;
    }

    const sortNodes = (list: SaveBranchNode[]) =>
      [...list].sort((a, b) => a.turnIndex - b.turnIndex || a.createdAt.localeCompare(b.createdAt));

    const rows: TreeRow[] = [];
    const visited = new Set<string>();

    const walk = (node: SaveBranchNode, depth: number) => {
      if (visited.has(node.id)) return;
      visited.add(node.id);
      rows.push({
        node,
        depth,
        isOnCurrentPath: activePath.has(node.id),
      });
      const kids = sortNodes(childrenMap.get(node.id) ?? []);
      // Keep linear chain at same depth; indent only when a node forks into >1 child
      kids.forEach((child, idx) => {
        walk(child, kids.length > 1 ? depth + (idx === 0 ? 0 : 1) : depth);
      });
    };

    for (const r of sortNodes(roots)) {
      walk(r, 0);
    }
    for (const n of branches) {
      if (!visited.has(n.id)) walk(n, 0);
    }

    return rows;
  }, [branches, currentBranchNodeId]);

  if (!open) return null;

  const selectedNode = branches.find((b) => b.id === selectedNodeId) ?? null;

  const handleSaveCheckpoint = async () => {
    const label = checkpointLabel.trim();
    if (!label) return;
    setError(null);
    setBusy(true);
    try {
      await onCreateCheckpoint(label);
      setCheckpointLabel('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建档案点失败');
    } finally {
      setBusy(false);
    }
  };

  const handleRewindAction = async (forkNewBranch: boolean) => {
    if (!selectedNode) return;
    setError(null);
    setBusy(true);
    try {
      await onRewind(
        selectedNode.id,
        forkNewBranch,
        forkNewBranch ? forkLabel.trim() || `分支自 T${selectedNode.turnIndex}` : undefined
      );
      setSelectedNodeId(null);
      setForkLabel('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '回档失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 p-4 backdrop-blur-sm">
      <div className="archive-panel flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border-[#3a3122]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#22303a] bg-[#0b1014] px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded border border-[#c9a66b]/45 bg-[#c9a66b]/12 text-[#c9a66b]">
              <GitBranch className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-narrative text-base font-semibold text-[#f3ead6]">
                分支时间线档案树
              </h2>
              <p className="text-xs text-[#8696a1]">
                任意历史节点均可回档并开启平行时间线分支，原时间线完整保留
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-[#8a99a3] hover:bg-[#19242c] hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Create Manual Checkpoint Bar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[#1d2a33] bg-[#0d1318] px-5 py-3">
          <input
            type="text"
            value={checkpointLabel}
            onChange={(e) => setCheckpointLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleSaveCheckpoint();
            }}
            placeholder="为当前进度命名一个新的手动存档点（如：进入建筑前）..."
            maxLength={100}
            className="min-w-[220px] flex-1 rounded border border-[#263743] bg-[#080c0f] px-3 py-1.5 text-xs text-[#eae4d8] placeholder-[#586974] outline-none focus:border-[#c9a66b]"
          />
          <button
            type="button"
            disabled={busy || !checkpointLabel.trim()}
            onClick={() => void handleSaveCheckpoint()}
            className="inline-flex items-center gap-1.5 rounded border border-[#c9a66b]/70 bg-[#c9a66b]/20 px-3.5 py-1.5 text-xs font-semibold text-[#f7e5c2] transition hover:bg-[#c9a66b]/32 disabled:opacity-45"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <BookmarkPlus className="h-3.5 w-3.5" />
            )}
            刻录当前存档点
          </button>
        </div>

        {error && (
          <div className="mx-5 mt-3 rounded border border-[#c43b47]/55 bg-[#260e12] px-3.5 py-2 text-xs text-[#f7b7bd]">
            {error}
          </div>
        )}

        {/* Tree Timeline Body */}
        <div className="flex-1 space-y-1.5 overflow-y-auto px-5 py-4">
          {treeRows.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#798a95]">暂无时间线节点</div>
          ) : (
            treeRows.map(({ node, depth, isOnCurrentPath }) => {
              const meta = NODE_KIND_META[node.kind] ?? NODE_KIND_META.auto_turn;
              const isCurrent = node.id === currentBranchNodeId;
              const isSelected = node.id === selectedNodeId;

              return (
                <div
                  key={node.id}
                  style={{ paddingLeft: `${Math.min(depth, 5) * 24}px` }}
                  className="relative"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedNodeId(isSelected ? null : node.id)}
                    className={`flex w-full items-center justify-between gap-3 rounded-md border px-3.5 py-2.5 text-left transition ${
                      isCurrent
                        ? 'border-[#38e08e]/65 bg-[#0a1f16]'
                        : isSelected
                          ? 'border-[#c9a66b] bg-[#1a160f]'
                          : isOnCurrentPath
                            ? 'border-[#273946] bg-[#10181f] hover:border-[#40596b]'
                            : 'border-[#1d2a33] bg-[#0b1115]/80 opacity-85 hover:border-[#394f5f] hover:opacity-100'
                    }`}
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <div className="mt-1 flex flex-col items-center">
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${
                            isCurrent
                              ? 'bg-[#38e08e] shadow-[0_0_8px_#38e08e]'
                              : meta.dotClass
                          }`}
                        />
                      </div>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-dossier text-[11px] font-bold text-[#d4dce2]">
                            T{node.turnIndex}
                          </span>
                          <span className="truncate text-xs font-semibold text-[#f2ead8]">
                            {node.label}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.2 text-[10px] ${meta.colorClass}`}
                          >
                            {meta.label}
                          </span>
                          {isCurrent && (
                            <span className="rounded bg-[#38e08e]/20 px-1.5 py-0.2 font-mono-dossier text-[10px] font-bold text-[#38e08e]">
                              当前指针
                            </span>
                          )}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-[#83949f]">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3 text-[#c9a66b]/80" />
                            {node.clockLabel}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3 w-3 text-[#55b2c2]/80" />
                            {node.locationName}
                          </span>
                        </div>
                      </div>
                    </div>

                    <GitCommitHorizontal className="h-4 w-4 shrink-0 text-[#596d7a]" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Rewind Action Bar */}
        <div className="border-t border-[#22303a] bg-[#0b1014] px-5 py-3.5">
          {selectedNode ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-[200px] flex-1 items-center gap-2">
                <span className="shrink-0 text-xs text-[#c9a66b]">
                  已选 T{selectedNode.turnIndex}
                </span>
                <input
                  type="text"
                  value={forkLabel}
                  onChange={(e) => setForkLabel(e.target.value)}
                  placeholder="新分支名称（可选，如：选择另一条线索）"
                  maxLength={100}
                  className="w-full rounded border border-[#293a46] bg-[#080c0f] px-2.5 py-1.5 text-xs text-[#ebe5d9] placeholder-[#5a6b77] outline-none focus:border-[#c9a66b]"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy || selectedNode.id === currentBranchNodeId}
                  onClick={() => void handleRewindAction(false)}
                  className="inline-flex items-center gap-1.5 rounded border border-[#344957] bg-[#121d24] px-3 py-1.5 text-xs text-[#bdd0db] transition hover:border-[#55b2c2] disabled:opacity-40"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  跳转至此节点
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRewindAction(true)}
                  className="inline-flex items-center gap-1.5 rounded border border-[#c9a66b] bg-[#c9a66b]/22 px-3.5 py-1.5 text-xs font-semibold text-[#fae7be] transition hover:bg-[#c9a66b]/35 disabled:opacity-45"
                >
                  <GitBranch className="h-3.5 w-3.5" />
                  回档并开启平行分支
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between text-xs text-[#7c8e99]">
              <span>点击任意历史节点即可回档或分叉出一条全新平行时间线</span>
              <button
                type="button"
                onClick={onClose}
                className="rounded border border-[#2a3944] px-3.5 py-1 text-xs text-[#a5b3bc] hover:text-white"
              >
                关闭
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
