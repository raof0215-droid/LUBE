import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCooldown } from '../js/cooldown.js';

test('cooldown blocks a second action within the window, for any member', () => {
  let t = 1000;
  const ready = createCooldown(700, () => t);
  assert.equal(ready(), true);
  t = 1300;
  assert.equal(ready(), false);
  t = 1701;
  assert.equal(ready(), true);
});
