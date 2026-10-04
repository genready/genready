import { createContext, useContext, type ReactNode } from 'react';

/**
 * True while a component renders inside a PDF print document. Interactive
 * pieces read it to show their content statically: a collapsed row prints
 * open, and a chevron that does nothing on paper is left out.
 */
const PrintModeContext = createContext(false);

export function PrintModeProvider({ children }: { children: ReactNode }) {
  return <PrintModeContext.Provider value>{children}</PrintModeContext.Provider>;
}

export function usePrintMode(): boolean {
  return useContext(PrintModeContext);
}
