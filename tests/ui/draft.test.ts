import { describe, expect, it } from 'vitest';
import { draftOf } from '@/components/draft';

describe('draftOf', () => {
  const saved = { host: 'smtp.example.org', port: '587', list: ['a'] };

  it('hält eine Änderung', () => {
    expect(draftOf({ ...saved, port: '25' }, saved)).toEqual({ ...saved, port: '25' });
  });

  it('ist weg, sobald wieder der gespeicherte Stand dasteht', () => {
    expect(draftOf({ ...{ ...saved, port: '25' }, port: '587' }, saved)).toBeNull();
    expect(draftOf({ ...saved, list: ['a'] }, saved)).toBeNull();
  });
});
