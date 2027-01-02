import { expect, it } from 'vitest';
import { BUILTIN_ROUTES, loadBuiltinRoute } from '@/routes/builtin/load';
import facts from '@/ui/site/builtinFacts.json';
import { factsOf, profilePaths } from '@/ui/site/profile';

// The landing page shows these before any route is loaded. After changing a built-in route, copy the new values
// from the failure message into builtinFacts.json.
it('the numbers on the landing page are those of the real routes', async () => {
  const real = [];
  // the landing page shows the first built-in routes
  for (const r of BUILTIN_ROUTES.slice(0, facts.length)) real.push(factsOf((await loadBuiltinRoute(r.id))!));
  expect(facts).toEqual(real);
});

it('all profile outlines have the same shape, so one can morph into the other', () => {
  const commands = facts.map((f) => profilePaths(f.profile).area.replace(/[^A-Z]/g, ''));
  expect(new Set(commands).size).toBe(1);
});
