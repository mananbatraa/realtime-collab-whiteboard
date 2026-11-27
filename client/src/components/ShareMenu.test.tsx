import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ShareMenu } from './ShareMenu';

describe('ShareMenu', () => {
  it('waits for the view link before offering it', () => {
    render(<ShareMenu editUrl="https://b.example/?room=r" viewUrl={null} copy={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    const item = screen.getByRole('menuitem', { name: /Copy view-only link/ });
    expect(item).toBeDisabled();
    expect(item).toHaveTextContent('Preparing');
  });

  it('reports a failed clipboard write', async () => {
    const copy = vi.fn(() => Promise.reject(new Error('denied')));
    render(<ShareMenu editUrl="https://b.example/?room=r" viewUrl="https://b.example/?view=t" copy={copy} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: /Copy edit link/ })));
    expect(copy).toHaveBeenCalledWith('https://b.example/?room=r');
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't copy");
    expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
  });

  it('closes when clicking elsewhere', () => {
    render(<ShareMenu editUrl="https://b.example/?room=r" viewUrl={null} copy={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
