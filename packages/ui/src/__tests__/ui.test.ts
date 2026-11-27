import { describe, expect, it } from 'vitest';
import { StatusBadge, SurfaceCard, SurfaceShell } from '../index';

describe('@gifty/ui exports', () => {
  it('exports RTL-aware surface components', () => {
    expect(typeof StatusBadge).toBe('function');
    expect(typeof SurfaceCard).toBe('function');
    expect(typeof SurfaceShell).toBe('function');
  });
});
