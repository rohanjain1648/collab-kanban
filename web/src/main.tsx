import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { toast } from 'sonner';
import { App } from './App';
import './index.css';
import { createApiClient, requestHeaders } from './lib/api';
import { clientId } from './lib/identity';
import { BoardStore } from './store/board-store';
import { connectRealtime } from './store/realtime';
import { BoardStoreContext } from './store/use-board';

const store = new BoardStore({
  api: createApiClient({ headers: requestHeaders }),
  clientId,
  notify: {
    error(message, retry) {
      toast.error(message, retry ? { action: { label: 'Retry', onClick: retry } } : undefined);
    },
  },
});

// Subscribe to live events once the first board snapshot (and its cursor) has loaded.
let realtime: { close(): void } | null = null;
store.subscribe(() => {
  if (!realtime && store.getSnapshot().phase === 'ready') realtime = connectRealtime({ store });
});
void store.load();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BoardStoreContext.Provider value={store}>
      <App />
    </BoardStoreContext.Provider>
  </StrictMode>,
);
