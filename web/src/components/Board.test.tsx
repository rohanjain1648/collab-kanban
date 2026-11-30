import { COLUMNS } from '@shared/constants';
import type { Task } from '@shared/types';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { EMPTY_FILTERS } from '../lib/filters';
import { BoardStore } from '../store/board-store';
import { BoardStoreContext } from '../store/use-board';
import { FakeApi, flush, makeTask } from '../test/fixtures';
import { Board } from './Board';

let api: FakeApi;
let store: BoardStore;
const onOpenTask = vi.fn();
const onCreateInColumn = vi.fn();

const tasks: Task[] = [
  makeTask({ title: 'Fix login', status: 'backlog', priority: 'high', assignee: 'Diya Sen' }),
  makeTask({ title: 'Write docs', status: 'backlog', priority: 'low' }),
  makeTask({ title: 'Fix video buffering', status: 'todo', priority: 'medium', assignee: 'Kabir Rao' }),
  makeTask({ title: 'Ship it', status: 'done' }),
];

async function renderBoard(filters = EMPTY_FILTERS) {
  const loading = store.load();
  api.last('getBoard').d.resolve({ columns: COLUMNS.map((c) => ({ ...c })), tasks, cursor: 'e.0' });
  await loading;
  return render(
    <BoardStoreContext.Provider value={store}>
      <Board filters={filters} onOpenTask={onOpenTask} onCreateInColumn={onCreateInColumn} />
    </BoardStoreContext.Provider>,
  );
}

beforeEach(() => {
  api = new FakeApi();
  store = new BoardStore({ api, clientId: 'me', notify: { error: () => {} }, retryDelaysMs: [] });
  onOpenTask.mockReset();
  onCreateInColumn.mockReset();
});

test('renders the four columns in order with their tasks', async () => {
  await renderBoard();
  expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
    'Backlog',
    'Todo',
    'In Progress',
    'Done',
  ]);
  const backlog = screen.getByRole('region', { name: 'Backlog' });
  expect(within(backlog).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    expect.stringContaining('Fix login'),
    expect.stringContaining('Write docs'),
  ]);
  expect(within(backlog).getByText('2')).toBeInTheDocument();
});

test('filters cards and shows "shown of total" counts while filtering', async () => {
  await renderBoard({ q: 'fix', priorities: [], assignees: [] });
  const backlog = screen.getByRole('region', { name: 'Backlog' });
  expect(within(backlog).getAllByRole('listitem')).toHaveLength(1);
  expect(within(backlog).getByText('1 of 2')).toBeInTheDocument();
  const done = screen.getByRole('region', { name: 'Done' });
  expect(within(done).getByText('No matching tasks')).toBeInTheDocument();
});

test('highlights the search match in card titles', async () => {
  await renderBoard({ q: 'buff', priorities: [], assignees: [] });
  expect(screen.getByText('buff', { selector: 'mark' })).toBeInTheDocument();
});

test('clicking a card opens it; the column + button starts a task in that column', async () => {
  const user = userEvent.setup();
  await renderBoard();
  await user.click(screen.getByText('Write docs'));
  expect(onOpenTask).toHaveBeenCalledWith(tasks[1]!.id);
  await user.click(screen.getByRole('button', { name: 'Add a task to Todo' }));
  expect(onCreateInColumn).toHaveBeenCalledWith('todo');
});

test('a card shows a pending indicator while its change is in flight', async () => {
  await renderBoard();
  store.moveTask(tasks[0]!.id, 'done', 99);
  await flush();
  const card = (await screen.findByText('Fix login')).closest('[data-task-id]');
  expect(card).toHaveAttribute('aria-busy', 'true');
});

test('an empty column invites adding a task', async () => {
  await renderBoard();
  const inProgress = screen.getByRole('region', { name: 'In Progress' });
  expect(within(inProgress).getByText('No tasks yet')).toBeInTheDocument();
});
