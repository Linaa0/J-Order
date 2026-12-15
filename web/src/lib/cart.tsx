import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export interface CartLine {
  productId: number;
  quantity: number;
}

interface CartState {
  lines: CartLine[];
  count: number;
  set: (productId: number, quantity: number) => void;
  clear: () => void;
}

const Ctx = createContext<CartState | null>(null);
const KEY = 'jgo.cart.v1';

/** Cart persisted per browser so a refresh doesn't lose the order in progress. Prices are always re-read from the server. */
export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
      return Array.isArray(raw) ? raw.filter((l) => Number.isInteger(l.productId) && Number.isInteger(l.quantity) && l.quantity > 0) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(lines));
    } catch {
      /* storage unavailable */
    }
  }, [lines]);
  const value: CartState = {
    lines,
    count: lines.reduce((s, l) => s + l.quantity, 0),
    set: (productId, quantity) =>
      setLines((ls) => {
        const q = Math.max(0, Math.floor(quantity));
        const rest = ls.filter((l) => l.productId !== productId);
        return q > 0 ? [...rest, { productId, quantity: q }].sort((a, b) => a.productId - b.productId) : rest;
      }),
    clear: () => setLines([]),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCart() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useCart outside CartProvider');
  return v;
}
