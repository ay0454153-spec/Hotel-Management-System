// tests/_setup.js — runs before every test file (vitest setupFiles).
// Permission guards (electron/utils/guard.js) now deny unauthenticated calls
// on every policy-gated channel. Test harnesses invoke handlers directly —
// no login ever happens — so they need a default actor or every guarded op
// would come back NOT_AUTHENTICATED. Owner resolves to perm=1 without a DB
// read, making it the most permissive default for behavioral tests.
// Tests that specifically exercise auth/permission denial can call
// clearActor() / setActor() themselves.
const { setActor } = require('../electron/utils/session');

beforeEach(() => {
  setActor({ id: 1, name: 'Test Owner', role: 'owner' });
});
