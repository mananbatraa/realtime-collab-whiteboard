import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PeerList } from './PeerList';

const me = { name: 'Ada Lovelace', color: '#000' };

function renderList(overrides: Partial<Parameters<typeof PeerList>[0]> = {}) {
  const props = {
    me,
    peers: [],
    status: 'connected' as const,
    synced: true,
    onRename: vi.fn(),
    onCopyLink: vi.fn(),
    copied: false,
    ...overrides,
  };
  render(<PeerList {...props} />);
  return props;
}

describe('PeerList', () => {
  it('shows my initials and a syncing state', () => {
    renderList({ synced: false });
    expect(screen.getByTitle('Ada Lovelace (you)')).toHaveTextContent('AL');
    expect(screen.getByRole('status')).toHaveTextContent('Syncing');
  });

  it('renames on blur and enter, ignoring blank names', () => {
    const props = renderList();
    const input = screen.getByRole('textbox', { name: 'Your name' });
    fireEvent.change(input, { target: { value: '  Grace  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    expect(props.onRename).toHaveBeenCalledWith('Grace');

    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.blur(input);
    expect(props.onRename).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue('Ada Lovelace');
  });

  it('copies the share link', () => {
    const props = renderList();
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(props.onCopyLink).toHaveBeenCalled();
  });

  it('confirms a copied link', () => {
    renderList({ copied: true });
    expect(screen.getByRole('button', { name: 'Link copied' })).toBeInTheDocument();
  });

  it('explains what happens to edits while offline', () => {
    renderList({ status: 'disconnected', savesLocally: true });
    expect(screen.getByRole('status')).toHaveTextContent('Offline');
    expect(screen.getByRole('status')).toHaveAttribute('title', expect.stringMatching(/saved on this device/));
  });

  it('warns when edits are not kept locally', () => {
    renderList({ status: 'disconnected', savesLocally: false });
    expect(screen.getByRole('status')).toHaveAttribute('title', expect.stringMatching(/lost/));
  });

  it('has no hint while live', () => {
    renderList({ savesLocally: true });
    expect(screen.getByRole('status')).not.toHaveAttribute('title');
  });
});
