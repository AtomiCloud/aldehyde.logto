import { isOneMailbox } from './one-mailbox.js';

describe('isOneMailbox', () => {
  // The receiver of the events has the same two lists in its tests: change them together
  it.each([
    'a@b.test',
    'first.last+train@mail.example.test',
    "O'Neill_1-2@example.test",
    'Big.Letters@Example.Test',
    'two..dots.@example.test',
    '{a}!#$%&*/=?^`|~@example.test',
    '\u00E9@example.test',
    '\u5F20\u4E09@\u4F8B\u5B50.test',
    `${'x'.repeat(307)}@example.test`,
  ])('is one: %s', (email) => {
    expect(isOneMailbox(email)).toBe(true);
  });

  it.each([
    '',
    'nobody',
    '@example.test',
    'a@',
    'a@b@c.test',
    'a@b.test,c@d.test',
    'a@b.test;c@d.test',
    'a@b.test c@d.test',
    ',a@b.test',
    'a,b@c.test',
    '<a@b.test>',
    'Name<a@b.test>',
    'group:a@b.test;',
    'a(b)@c.test',
    '"a"@b.test',
    '"a,b"@c.test',
    'a\\b@c.test',
    'a@[127.0.0.1]',
    '.a@b.test',
    'a@.b.test',
    'a@b..test',
    'a@b.test.',
    'a@b.test\r\nBcc: c@d.test',
    'a\u200B@b.test',
    'a@b.test\uFFFE',
    'e\u0301@example.test',
    `${'x'.repeat(308)}@example.test`,
  ])('is not one: %j', (email) => {
    expect(isOneMailbox(email)).toBe(false);
  });
});
