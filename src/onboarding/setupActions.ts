import { createContext } from 'react';

/** What the setup checklist's steps open that only the band page holds. */
export interface SetupActions {
  onAddSetlist: () => void;
  onInvite: () => void;
}

export const SetupActionsContext = createContext<SetupActions | null>(null);
