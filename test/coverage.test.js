// Checks that every keybinding in src/todoist-shortcuts.js is either tested or
// deliberately excluded, so that adding a shortcut without a test fails.
//
// This test runs no browser, so it is quick.

const assert = require('node:assert');
const {describe, it} = require('node:test');

const {bindingId, readBindings} = require('./lib/bindings');
const {COVERED_ELSEWHERE, EXCLUDED, TABLES} = require('./shortcuts');

// Every binding id which some table claims to test.
function testedBindings() {
  const tested = new Set();
  const cases = new Map();
  for (const [name, table] of Object.entries(TABLES)) {
    for (const entry of table) {
      for (const key of entry.keys) {
        const id = bindingId(entry.keymap, key);
        // The same binding can behave differently in different views.
        const view = entry.where ?? 'fixture project';
        const testCase = JSON.stringify([id, view]);
        if (cases.has(testCase)) {
          throw new Error(
              id + ' is tested in ' + view + ' by both the ' +
              cases.get(testCase) + ' and ' + name + ' tables');
        }
        cases.set(testCase, name);
        tested.add(id);
      }
    }
  }
  return tested;
}

describe('shortcut coverage', () => {
  const bindings = readBindings();
  const tested = testedBindings();

  it('tests or excludes every binding', () => {
    const missing = bindings
        .map((binding) => bindingId(binding.keymap, binding.key))
        .filter((id) => !tested.has(id) && !(id in EXCLUDED) &&
                        !(id in COVERED_ELSEWHERE));
    assert.deepEqual(
        missing, [],
        missing.length + ' shortcut(s) have no test: add one to a table in ' +
        'test/shortcuts, or a reason to EXCLUDED');
  });

  it('has no tests for bindings which no longer exist', () => {
    const ids = new Set(
        bindings.map((binding) => bindingId(binding.keymap, binding.key)));
    const stale = [...tested, ...Object.keys(EXCLUDED),
      ...Object.keys(COVERED_ELSEWHERE)]
        .filter((id) => !ids.has(id));
    assert.deepEqual(
        stale, [], 'these are tested or excluded but are not bound any more');
  });

  it('found the bindings at all', () => {
    // A parser which silently stops matching would make the checks above
    // pass while testing nothing.
    assert.ok(
        bindings.length > 100,
        'expected well over 100 key spellings, found ' + bindings.length);
    for (const keymap of ['default', 'schedule', 'task_view', 'menu_list']) {
      assert.ok(
          bindings.some((binding) => binding.keymap === keymap),
          'no bindings parsed for the ' + keymap + ' keymap');
    }
  });
});
