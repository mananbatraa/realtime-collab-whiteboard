import { useEffect, useRef, useState } from 'react';

interface ShareMenuProps {
  /** Link to this board that allows editing; null on a view-only board. */
  editUrl: string | null;
  /** Read-only link, once the server has issued it. */
  viewUrl: string | null;
  /** The server could not issue a view link. */
  viewError?: boolean;
  /** Writes text to the clipboard; injectable for tests. */
  copy?: (text: string) => Promise<void>;
}

const defaultCopy = (text: string) =>
  navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error('clipboard unavailable'));

/**
 * Share button. Editors choose between an edit link and a view-only link;
 * viewers can only pass the view-only link on.
 */
export function ShareMenu({ editUrl, viewUrl, viewError = false, copy = defaultCopy }: ShareMenuProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<'edit' | 'view' | null>(null);
  const [failed, setFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copyLink = (kind: 'edit' | 'view', url: string | null) => {
    setOpen(false);
    if (!url) return;
    copy(url).then(
      () => {
        setFailed(false);
        setCopied(kind);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(null), 1500);
      },
      () => setFailed(true),
    );
  };

  const label = copied === 'view' ? 'View link copied' : copied === 'edit' ? 'Link copied' : 'Share';

  if (!editUrl) {
    return (
      <div className="share-menu" ref={rootRef}>
        <button
          type="button"
          className="text-button primary"
          title="Copy this view-only link"
          onClick={() => copyLink('view', viewUrl)}
        >
          {label}
        </button>
        {failed && <ShareError />}
      </div>
    );
  }

  return (
    <div className="share-menu" ref={rootRef} onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="text-button primary"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {label}
      </button>
      {open && (
        <div className="share-popover" role="menu" aria-label="Share">
          <button type="button" role="menuitem" onClick={() => copyLink('edit', editUrl)}>
            <strong>Copy edit link</strong>
            <span>Anyone with it can draw</span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!viewUrl}
            onClick={() => copyLink('view', viewUrl)}
            title={viewError ? 'The server could not create a view-only link' : undefined}
          >
            <strong>Copy view-only link</strong>
            <span>{viewUrl ? 'Watch live, no editing' : viewError ? 'Unavailable right now' : 'Preparing…'}</span>
          </button>
        </div>
      )}
      {failed && <ShareError />}
    </div>
  );
}

function ShareError() {
  return (
    <span className="share-error" role="alert">
      Couldn&apos;t copy the link
    </span>
  );
}
