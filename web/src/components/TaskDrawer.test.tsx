import { COLUMNS } from '@shared/constants';
import type { Task } from '@shared/types';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { BoardStore } from '../store/board-store';
import { BoardStoreContext } from '../store/use-board';
import { FakeApi, flush, later, makeTask, updatedEvent } from '../test/fixtures';
import { TaskDrawer, type DrawerState } from './TaskDrawer';

let api: FakeApi;
let store: BoardStore;
const onClose = vi.fn();

const task = makeTask({
  title: 'Fix login',
  description: 'Old description',
  status: 'todo',
  priority: 'medium',
  assignee: 'Diya Sen',
});
const shipped = makeTask({ title: 'Shipped', status: 'done', position: 2048 });

async function renderDrawer(state: DrawerState, tasks: Task[] = [task, shipped]) {
  const loading = store.load();
  api.last('getBoard').d.resolve({ columns: COLUMNS.map((c) => ({ ...c })), tasks, cursor: 'e.0' });
  await loading;
  return render(
    <BoardStoreContext.Provider value={store}>
      <TaskDrawer state={state} onClose={onClose} assigneeSuggestions={['Diya Sen', 'Kabir Rao']} />
    </BoardStoreContext.Provider>,
  );
}

beforeEach(() => {
  api = new FakeApi();
  store = new BoardStore({ api, clientId: 'me', notify: { error: () => {} }, retryDelaysMs: [] });
  onClose.mockReset();
});

test('changing priority saves at once; changing status moves the task to the top of that column', async () => {
  const user = userEvent.setup();
  await renderDrawer({ mode: 'view', taskId: task.id });

  await user.click(screen.getByRole('radio', { name: 'High' }));
  await flush();
  expect(api.last('updateTask').args).toEqual([task.id, { priority: 'high' }]);
  api.last('updateTask').d.resolve({ ...task, priority: 'high', updatedAt: later(task) });
  await flush();

  await user.click(screen.getByRole('radio', { name: 'Done' }));
  await flush();
  expect(api.last('updateTask').args).toEqual([task.id, { status: 'done', position: 1024 }]);
});

test('editing the description saves on blur with only that field', async () => {
  const user = userEvent.setup();
  await renderDrawer({ mode: 'view', taskId: task.id });
  const description = screen.getByLabelText('Description');
  await user.clear(description);
  await user.type(description, 'New description');
  expect(api.count('updateTask')).toBe(0);
  await user.tab();
  await flush();
  expect(api.last('updateTask').args).toEqual([task.id, { description: 'New description' }]);
});

test('a remote change to a field I am editing keeps my text and offers theirs', async () => {
  const user = userEvent.setup();
  await renderDrawer({ mode: 'view', taskId: task.id });
  const description = screen.getByLabelText('Description');
  await user.clear(description);
  await user.type(description, 'My draft');

  act(() =>
    store.applyEvent(
      updatedEvent({ ...task, description: 'Their text', updatedAt: later(task) }, ['description'], 'tab-2', 'Kabir Rao'),
      'e.1',
    ),
  );

  expect(description).toHaveValue('My draft');
  expect(screen.getByText(/Kabir Rao changed this while you were editing/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Use theirs' }));
  expect(description).toHaveValue('Their text');
  expect(screen.queryByText(/changed this while you were editing/)).not.toBeInTheDocument();
});

test('a remote change to a field I have not touched shows up live', async () => {
  await renderDrawer({ mode: 'view', taskId: task.id });
  act(() =>
    store.applyEvent(updatedEvent({ ...task, title: 'Fix login on Safari', updatedAt: later(task) }, ['title']), 'e.1'),
  );
  expect(screen.getByLabelText('Title')).toHaveValue('Fix login on Safari');
});

test('a task deleted by someone else shows a notice instead of closing', async () => {
  await renderDrawer({ mode: 'view', taskId: task.id });
  act(() => store.applyEvent({ type: 'task.deleted', taskId: task.id, actor: { clientId: 'tab-2', name: 'Kabir Rao' } }, 'e.1'));
  expect(screen.getByText('Kabir Rao deleted this task.')).toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
});

test('a ?task id that does not exist says so, and Close closes', async () => {
  const user = userEvent.setup();
  await renderDrawer({ mode: 'view', taskId: '00000000-0000-4000-8000-00000000dead' });
  expect(screen.getByText('This task no longer exists.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Close' }));
  expect(onClose).toHaveBeenCalled();
});

test('create mode needs a title, creates once, and closes', async () => {
  const user = userEvent.setup();
  await renderDrawer({ mode: 'create', status: 'in_progress' });

  await user.click(screen.getByRole('button', { name: 'Create task' }));
  expect(screen.getByText('Give the task a title.')).toBeInTheDocument();
  expect(api.count('createTask')).toBe(0);

  await user.type(screen.getByLabelText('Title'), '   Write release notes  {Enter}{Enter}');
  await flush();
  expect(api.count('createTask')).toBe(1);
  expect(api.last('createTask').args[0]).toMatchObject({ title: 'Write release notes', status: 'in_progress' });
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('delete asks for confirmation, then deletes and closes', async () => {
  const user = userEvent.setup();
  await renderDrawer({ mode: 'view', taskId: task.id });
  await user.click(screen.getByRole('button', { name: 'Delete task' }));
  expect(api.count('deleteTask')).toBe(0);
  await user.click(screen.getByRole('button', { name: 'Yes, delete it' }));
  await flush();
  expect(api.last('deleteTask').args).toEqual([task.id]);
  expect(onClose).toHaveBeenCalled();
});
