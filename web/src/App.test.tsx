import { COLUMNS } from '@shared/constants';
import type { Task } from '@shared/types';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test } from 'vitest';
import { App } from './App';
import { getChaosSettings, setChaosSettings } from './lib/chaos';
import { getDisplayName } from './lib/identity';
import { BoardStore } from './store/board-store';
import { BoardStoreContext } from './store/use-board';
import { FakeApi, makeTask } from './test/fixtures';

let api: FakeApi;
let store: BoardStore;

const tasks: Task[] = [
  makeTask({ title: 'Fix login', status: 'backlog', priority: 'high', assignee: 'Diya Sen' }),
  makeTask({ title: 'Write docs', status: 'todo', priority: 'low', assignee: '' }),
  makeTask({ title: 'Fix video buffering', status: 'in_progress', priority: 'medium', assignee: 'Kabir Rao' }),
];

function renderApp() {
  return render(
    <BoardStoreContext.Provider value={store}>
      <App />
    </BoardStoreContext.Provider>,
  );
}

async function renderLoadedApp() {
  const view = renderApp();
  const loading = store.load();
  api.last('getBoard').d.resolve({ columns: COLUMNS.map((c) => ({ ...c })), tasks, cursor: 'e.0' });
  await loading;
  await screen.findByText('Write docs');
  return view;
}

const cardTitles = () => screen.queryAllByRole('heading', { level: 3 }).map((h) => h.textContent);

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  setChaosSettings({ failureRate: null, latencyMs: 0 });
  api = new FakeApi();
  store = new BoardStore({ api, clientId: 'me', notify: { error: () => {} }, retryDelaysMs: [] });
});

test('typing in search narrows cards, highlights the match, and writes ?q= after a pause', async () => {
  const user = userEvent.setup();
  await renderLoadedApp();
  await user.type(screen.getByRole('searchbox', { name: 'Search titles' }), 'fix');
  expect(cardTitles()).toEqual(['Fix login', 'Fix video buffering']);
  expect(screen.getAllByText('Fix', { selector: 'mark' })).toHaveLength(2);
  await waitFor(() => expect(window.location.search).toBe('?q=fix'));
});

test('priority and assignee filters combine with search; Clear filters resets the URL', async () => {
  const user = userEvent.setup();
  await renderLoadedApp();

  await user.click(screen.getByRole('button', { name: 'High' }));
  expect(screen.getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true');
  expect(cardTitles()).toEqual(['Fix login']);

  await user.click(screen.getByRole('button', { name: 'High' }));
  await user.click(screen.getByRole('button', { name: /Assignee/ }));
  await user.click(screen.getByRole('checkbox', { name: 'Unassigned' }));
  expect(cardTitles()).toEqual(['Write docs']);
  await waitFor(() => expect(window.location.search).toBe('?assignee='));

  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(cardTitles()).toHaveLength(3);
  await waitFor(() => expect(window.location.search).toBe(''));
});

test('filters from the URL are applied on first render', async () => {
  window.history.replaceState(null, '', '/?q=video&priority=medium');
  renderApp();
  const loading = store.load();
  api.last('getBoard').d.resolve({ columns: COLUMNS.map((c) => ({ ...c })), tasks, cursor: 'e.0' });
  await loading;
  await screen.findByRole('heading', { level: 3, name: 'Fix video buffering' });
  expect(cardTitles()).toEqual(['Fix video buffering']);
  expect(screen.getByRole('searchbox', { name: 'Search titles' })).toHaveValue('video');
});

test('loading shows a placeholder; a failed load shows the error and Try again reloads', async () => {
  const user = userEvent.setup();
  renderApp();
  const loading = store.load();
  expect(screen.getByRole('status', { name: 'Loading the board' })).toBeInTheDocument();
  api.last('getBoard').d.reject(new Error('down'));
  await loading;

  expect(await screen.findByText("Couldn't load the board.")).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(api.count('getBoard')).toBe(2);
});

test('clicking a card opens the drawer and adds ?task=', async () => {
  const user = userEvent.setup();
  await renderLoadedApp();
  await user.click(screen.getByText('Write docs'));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByLabelText('Title')).toHaveValue('Write docs');
  expect(new URLSearchParams(window.location.search).get('task')).toBe(tasks[1]!.id);
});

test('New task opens the create drawer', async () => {
  const user = userEvent.setup();
  await renderLoadedApp();
  await user.click(screen.getByRole('button', { name: 'New task' }));
  expect(await screen.findByRole('dialog', { name: 'New task' })).toBeInTheDocument();
});

test('the settings menu changes the display name and the simulated failure rate', async () => {
  const user = userEvent.setup();
  await renderLoadedApp();
  await user.click(screen.getByRole('button', { name: 'Settings' }));

  const name = screen.getByLabelText('Your name');
  await user.clear(name);
  await user.type(name, 'Reviewer One{Enter}');
  expect(getDisplayName()).toBe('Reviewer One');

  await user.click(screen.getByRole('radio', { name: 'Always fail' }));
  expect(getChaosSettings().failureRate).toBe(1);
});

test('the header shows who is online, marking this tab as you', async () => {
  await renderLoadedApp();
  act(() =>
    store.setPresence([
      { clientId: 'me', name: 'Reviewer One' },
      { clientId: 'b', name: 'Diya Sen' },
    ]),
  );
  const group = screen.getByRole('group', { name: '2 people online' });
  expect(within(group).getByTitle('Reviewer One (you)')).toBeInTheDocument();
  expect(within(group).getByTitle('Diya Sen')).toBeInTheDocument();
});

test('the connection badge reflects the live stream', async () => {
  await renderLoadedApp();
  expect(screen.getByText('Connecting…')).toBeInTheDocument();
  act(() => store.setConnection('live'));
  expect(await screen.findByText('Live')).toBeInTheDocument();
});
