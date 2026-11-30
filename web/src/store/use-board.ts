import { createContext, useContext, useSyncExternalStore } from 'react';
import type { BoardSnapshot, BoardStore } from './board-store';

export const BoardStoreContext = createContext<BoardStore | null>(null);

export function useBoardStore(): BoardStore {
  const store = useContext(BoardStoreContext);
  if (!store) throw new Error('useBoardStore must be used inside <BoardStoreContext.Provider>');
  return store;
}

/** The current board snapshot; re-renders whenever the store changes. */
export function useBoard(): BoardSnapshot {
  const store = useBoardStore();
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
