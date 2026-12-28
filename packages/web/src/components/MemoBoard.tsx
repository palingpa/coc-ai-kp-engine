import { useRef, useState, type PointerEvent } from 'react';
import { PenLine, Plus, Trash2, Undo2 } from 'lucide-react';

interface Memo {
  id: string;
  text: string;
  turn: number;
  strokes: string[];
}

export function memoKey(sessionId: string) {
  return 'coc-kp:memos:' + sessionId;
}

function loadNotes(key: string): Memo[] | null {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(data) && data.every((n) => n && typeof n.id === 'string' &&
      typeof n.text === 'string' && typeof n.turn === 'number' && Array.isArray(n.strokes) &&
      n.strokes.every((s: unknown) => typeof s === 'string'))) return data;
  } catch {
    // Do not overwrite unreadable notes with an empty list.
  }
  return null;
}

export function MemoBoard({ sessionId, turn }: { sessionId: string; turn: number }) {
  const key = memoKey(sessionId);
  const [notes, setNotes] = useState(() => loadNotes(key));
  const [failed, setFailed] = useState(false);
  const [drawing, setDrawing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  function save(next: Memo[]) {
    setNotes(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }

  if (!notes) return <p role="alert">无法读取本机便签。请检查浏览器的本地存储权限。</p>;
  return (
    <section className="memo space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[var(--ink-secondary)]">本浏览器自动保存 · 本团各分支共享</span>
        <button onClick={() => {
          save([{ id: crypto.randomUUID(), text: '', turn, strokes: [] }, ...notes]);
          setDrawing(null);
          setDeleting(null);
        }}><Plus size={14} />新建便签</button>
      </div>
      {failed && <p className="roll-fail" role="alert">保存失败，请在离开前备份笔记并检查浏览器存储空间。</p>}
      {!notes.length && (
        <div className="rounded-lg border border-dashed border-[var(--border-accent)] p-8 text-center">
          <PenLine size={26} className="mx-auto mb-3 text-[var(--brass)]" />
          <p className="font-narrative text-base">记下你的发现与猜想</p>
          <p className="mt-2 text-[var(--ink-secondary)]">可以打字或手写，只有你能看到。</p>
        </div>
      )}
      {notes.map((note) => {
        const update = (change: Partial<Memo>) => save(notes.map(n => n.id === note.id ? { ...n, ...change } : n));
        const active = drawing === note.id;
        return (
          <article key={note.id} className="memo-paper space-y-2 rounded-md border p-3">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="font-mono-dossier">第 {note.turn} 回合</span>
              <div className="flex gap-1">
                <button aria-pressed={active} onClick={() => setDrawing(active ? null : note.id)}>
                  <PenLine size={13} />{active ? '完成手写' : '手写'}
                </button>
                <button className="risk" aria-label="删除便签" onClick={() => setDeleting(note.id)}><Trash2 size={13} /></button>
              </div>
            </div>
            <textarea aria-label="便签内容" rows={3} className="memo-lines w-full resize-y text-sm"
              value={note.text} placeholder="写点什么…" onChange={e => update({ text: e.target.value })} />
            {(active || note.strokes.length > 0) && (
              <InkPad active={active} strokes={note.strokes} onChange={strokes => update({ strokes })} />
            )}
            {deleting === note.id && (
              <div className="flex items-center justify-end gap-2">
                删除这张便签？
                <button onClick={() => setDeleting(null)}>取消</button>
                <button className="risk" onClick={() => save(notes.filter(n => n.id !== note.id))}>确认删除</button>
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}

function InkPad({ active, strokes, onChange }: {
  active: boolean;
  strokes: string[];
  onChange: (next: string[]) => void;
}) {
  const pointer = useRef<number | null>(null);
  const [line, setLine] = useState('');
  function point(e: PointerEvent<SVGSVGElement>) {
    const { left, top, width, height } = e.currentTarget.getBoundingClientRect();
    return Math.round((e.clientX - left) * 480 / width) + ',' + Math.round((e.clientY - top) * 320 / height);
  }
  function finish(e: PointerEvent<SVGSVGElement>) {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    if (line) onChange([...strokes, line]);
    setLine('');
  }
  return (
    <>
      <svg viewBox="0 0 480 320" aria-label="便签手写区" className={'memo-lines block w-full ' +
          (active ? 'touch-none cursor-crosshair outline outline-[var(--border-accent)]' : '')}
        fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
        onPointerDown={e => {
          if (!active || pointer.current !== null || e.button !== 0) return;
          pointer.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          setLine('M' + point(e) + 'l0.1,0');
        }}
        onPointerMove={e => {
          if (pointer.current !== e.pointerId) return;
          const xy = point(e);
          setLine(prev => prev + 'L' + xy);
        }}
        onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
        {strokes.map((d, i) => <path key={i} d={d} />)}
        {line && <path d={line} />}
      </svg>
      {active && <button disabled={!strokes.length} onClick={() => onChange(strokes.slice(0, -1))}>
        <Undo2 size={13} />撤销上一笔
      </button>}
    </>
  );
}
