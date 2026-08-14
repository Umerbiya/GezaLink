import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

import { MenuSheet } from './menu-sheet';

interface MenuContextValue {
  open: () => void;
  close: () => void;
}

const MenuContext = createContext<MenuContextValue | null>(null);

/**
 * Hosts the app-wide animated menu sheet and exposes `open()`/`close()` to any
 * screen via {@link useMenu}. Rendered once, above the navigator, so the sheet
 * overlays the bottom tab bar.
 */
export function MenuProvider({ children }: { children: React.ReactNode }) {
  const [visible, setVisible] = useState(false);
  const open = useCallback(() => setVisible(true), []);
  const close = useCallback(() => setVisible(false), []);
  const value = useMemo(() => ({ open, close }), [open, close]);

  return (
    <MenuContext.Provider value={value}>
      {children}
      <MenuSheet visible={visible} onClose={close} />
    </MenuContext.Provider>
  );
}

export function useMenu(): MenuContextValue {
  const ctx = useContext(MenuContext);
  if (!ctx) throw new Error('useMenu must be used within MenuProvider');
  return ctx;
}
