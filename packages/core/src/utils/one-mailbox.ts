/** Signs of a list, a name, a group, a comment or a quoted form, and what nobody can see. */
const notInOneMailbox = /[\s\p{Cc}\p{Cf}\p{Cs}\uFFFE"(),:;<>[\\\]]/u;

/**
 * AtomiCloud fork: whether this is exactly ONE mailbox, written as itself. The address of a link goes to
 * the receiver of the events, and a mail program can read a list, a name or a group in it as well.
 * Quoted forms are refused: nobody can tell them apart from those with a glance.
 *
 * The receiver has the same rule and the same examples, see `one-mailbox.test.ts`.
 */
export const isOneMailbox = (email: string): boolean => {
  const [name, domain, ...more] = email.split('@');

  return (
    Boolean(name && domain) &&
    more.length === 0 &&
    email.length <= 320 &&
    email === email.normalize('NFC') &&
    !notInOneMailbox.test(email) &&
    !email.startsWith('.') &&
    !domain?.split('.').includes('')
  );
};
