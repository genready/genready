import { createContext, useContext } from 'react';

interface DashboardContextValue {
  insideDashboard: boolean;
}

export const DashboardContext = createContext<DashboardContextValue>({
  insideDashboard: false,
});

export function useDashboardContext(): DashboardContextValue {
  return useContext(DashboardContext);
}
