import { useCallback, useEffect, useRef, useState } from 'react';
import { exportSvg } from '../board/exportSvg';
import type { Shape } from '../board/types';
import { reasonLabel, relativeTime, type HistoryApi, type VersionInfo } from '../collab/history';

interface HistoryPanelProps {
  api: HistoryApi;
  /** Makes the board match these shapes (one undo step). */
  onRestore(shapes: Shape[]): void;
  /** Number of shapes on the board now, for the "Save version" hint. */
  shapeCount: number;
  /** Clock, injectable for tests. */
  now?: () => number;
}

type Selected =
  | { state: 'loading'; version: VersionInfo }
  | { state: 'ready'; version: VersionInfo; shapes: Shape[]; preview: string | null }
  | { state: 'error'; version: VersionInfo };

function previewUrl(shapes: Shape[]): string | null {
  const result = exportSvg(shapes, { padding: 16, background: '#ffffff' });
  return result ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}` : null;
}

/**
 * Room history: a list of versions the server kept (autosaves, saved
 * versions, and the state before each restore), a preview of the one picked,
 * and a restore button. Restoring first asks the server to keep the current
 * state as a version, then applies the old one as a normal undoable edit.
 */
export function HistoryPanel({ api, onRestore, shapeCount, now = Date.now }: HistoryPanelProps) {
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<VersionInfo[] | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [listError, setListError] = useState(false);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const selectSeq = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const listing = await api.list();
      setEnabled(listing.enabled);
      setVersions(listing.versions);
      setListError(false);
    } catch {
      setListError(true);
    }
  }, [api]);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  const toggle = () => {
    setOpen((o) => !o);
    setSelected(null);
    setNotice(null);
  };

  const select = async (version: VersionInfo) => {
    const seq = ++selectSeq.current;
    setNotice(null);
    setSelected({ state: 'loading', version });
    try {
      const shapes = await api.shapes(version.id);
      if (seq !== selectSeq.current) return;
      setSelected({ state: 'ready', version, shapes, preview: previewUrl(shapes) });
    } catch {
      if (seq === selectSeq.current) setSelected({ state: 'error', version });
    }
  };

  const save = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await api.checkpoint('manual');
      setNotice('Version saved');
      await refresh();
    } catch {
      setNotice('Couldn’t save a version');
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    if (selected?.state !== 'ready') return;
    const { shapes } = selected;
    setBusy(true);
    let backedUp = true;
    try {
      await api.checkpoint('restore');
    } catch {
      // Undo still brings the current board back, so go ahead and say so.
      backedUp = false;
    }
    onRestore(shapes);
    setBusy(false);
    setSelected(null);
    setNotice(
      backedUp ? 'Restored. Undo (Ctrl+Z) to go back.' : 'Restored, but no backup version was saved. Undo to go back.',
    );
    await refresh();
  };

  return (
    <div className="history" onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="text-button"
        aria-expanded={open}
        aria-controls="history-panel"
        title="Version history"
        onClick={toggle}
      >
        History
      </button>
      {open && (
        <aside id="history-panel" className="history-panel" aria-label="Version history">
          <header>
            <strong>Version history</strong>
            <button type="button" className="tool-button" aria-label="Close history" onClick={toggle}>
              ×
            </button>
          </header>
          {!enabled ? (
            <p className="history-empty">History is turned off on this server.</p>
          ) : (
            <>
              <button
                type="button"
                className="text-button primary history-save"
                disabled={busy}
                title={shapeCount === 0 ? 'Saves the empty board' : 'Keep the board as it is now'}
                onClick={() => void save()}
              >
                Save version
              </button>
              {notice && (
                <p className="history-notice" role="status" data-testid="history-notice">
                  {notice}
                </p>
              )}
              {listError && (
                <p className="history-error" role="alert">
                  Couldn’t load history
                </p>
              )}
              {versions && versions.length === 0 && (
                <p className="history-empty">No versions yet. They are saved as you draw, or with Save version.</p>
              )}
              {versions && versions.length > 0 && (
                <ul className="history-list" aria-label="Versions">
                  {versions.map((v) => (
                    <li key={v.id}>
                      <button
                        type="button"
                        aria-pressed={selected?.version.id === v.id}
                        title={new Date(v.createdAt).toLocaleString()}
                        onClick={() => void select(v)}
                      >
                        <span>{reasonLabel(v.reason)}</span>
                        <time dateTime={new Date(v.createdAt).toISOString()}>{relativeTime(v.createdAt, now())}</time>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {selected && (
                <section className="history-preview" aria-label="Selected version" data-testid="history-preview">
                  {selected.state === 'loading' && <p className="history-empty">Loading…</p>}
                  {selected.state === 'error' && (
                    <p className="history-error" role="alert">
                      Couldn’t load this version
                    </p>
                  )}
                  {selected.state === 'ready' && (
                    <>
                      {selected.preview ? (
                        <img src={selected.preview} alt="Preview of the selected version" />
                      ) : (
                        <p className="history-empty">Empty board</p>
                      )}
                      <p className="history-meta">
                        {selected.shapes.length} {selected.shapes.length === 1 ? 'shape' : 'shapes'}
                      </p>
                      <button
                        type="button"
                        className="text-button primary"
                        disabled={busy}
                        onClick={() => void restore()}
                      >
                        Restore this version
                      </button>
                    </>
                  )}
                </section>
              )}
            </>
          )}
        </aside>
      )}
    </div>
  );
}
