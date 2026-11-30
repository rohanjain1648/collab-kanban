import { describe, expect, test } from 'vitest';
import { createTaskSchema, updateTaskSchema } from './schemas.js';

describe('createTaskSchema', () => {
  test('trims and applies defaults', () => {
    expect(createTaskSchema.parse({ title: '  Fix login  ' })).toEqual({
      title: 'Fix login',
      description: '',
      priority: 'medium',
      assignee: '',
      status: 'backlog',
    });
  });

  test('keeps a client-generated uuid and an explicit position', () => {
    const id = '3f0c2a4e-8b1d-4c3e-9f6a-2b7d8e9f0a1b';
    expect(createTaskSchema.parse({ id, title: 'x', position: 12.5 })).toMatchObject({ id, position: 12.5 });
  });

  test.each([
    [{ title: '   ' }],
    [{ title: 'x', extra: 1 }],
    [{ title: 'x', priority: 'urgent' }],
    [{ title: 'x', status: 'Done' }],
    [{ title: 'x', position: '3' }],
    [{ title: 'x'.repeat(201) }],
    [{ title: 'x', description: 'd'.repeat(5001) }],
    [{ title: 'x', assignee: 'a'.repeat(61) }],
    [{ title: 'x', id: 'not-a-uuid' }],
  ])('rejects %j', (input) => {
    expect(createTaskSchema.safeParse(input).success).toBe(false);
  });
});

describe('updateTaskSchema', () => {
  test('accepts a partial patch', () => {
    expect(updateTaskSchema.parse({ status: 'done', position: 1.5 })).toEqual({ status: 'done', position: 1.5 });
  });

  test('rejects an empty patch', () => {
    expect(updateTaskSchema.safeParse({}).success).toBe(false);
  });

  test('rejects id and updatedAt in a patch', () => {
    expect(updateTaskSchema.safeParse({ id: 'x' }).success).toBe(false);
    expect(updateTaskSchema.safeParse({ updatedAt: '2026-01-01T00:00:00.000Z' }).success).toBe(false);
  });
});
