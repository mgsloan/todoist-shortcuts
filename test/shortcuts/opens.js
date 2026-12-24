// Shortcuts whose job is to open something. The check is that the thing
// appeared; what it then does is Todoist's business.

const assert = require('node:assert');

const onAlpha = async (t) => await t.browser.putCursorOn(t.page, 'alpha');

// Waits for an element, and says which shortcut was being tested if it never
// turns up.
const opens = (selector) => async (t) => {
  try {
    await t.page.waitForSelector(selector, {timeout: 15000});
  } catch (e) {
    throw new Error(t.key + ' did not open anything matching ' + selector);
  }
};

// Several of the things Todoist puts up have no distinctive attributes, so
// this looks for a dialog, menu or popup mentioning the given words.
const opensSomethingSaying = (pattern) => async (t) => {
  try {
    await t.page.waitForFunction((source) => {
      const regexp = new RegExp(source, 'i');
      return [...document.querySelectorAll(
          '[role="dialog"], [role="menu"], .reactist_menulist, .popper')]
          .some((el) => regexp.test(el.textContent || ''));
    }, {timeout: 15000}, pattern.source);
  } catch (e) {
    throw new Error(t.key + ' did not open anything saying ' + pattern.source);
  }
};

module.exports = [
  {
    keymap: 'default',
    keys: ['i'],
    what: 'opens the task view',
    setUp: onAlpha,
    check: opens('div[data-testid="task-details-modal"]'),
  },
  {
    keymap: 'default',
    keys: ['c'],
    what: 'opens the comments for the task at the cursor',
    setUp: onAlpha,
    // The empty comment editor has an accessible label, but no text content.
    check: async (t) => await t.page.waitForFunction(() => {
      const active = document.activeElement;
      return Boolean(active && active.matches(
          '[role="textbox"][aria-label="Comment"][contenteditable="true"]') &&
          active.closest('[data-testid="task-details-modal"]'));
    }, {timeout: 15000}),
  },
  {
    keymap: 'default',
    keys: ['shift+r'],
    what: 'opens the reminders for the task at the cursor',
    setUp: onAlpha,
    check: opensSomethingSaying(/reminder/),
  },
  {
    keymap: 'default',
    keys: ['>'],
    what: 'opens the deadline picker',
    setUp: onAlpha,
    check: opensSomethingSaying(/deadline/),
  },
  {
    keymap: 'default',
    keys: ['v'],
    what: 'focuses the move to project picker in a short window',
    setUp: async (t) => {
      // The task menu has to scroll to show "Move to…" at this height.
      await t.page.setViewport({width: 800, height: 480});
      await onAlpha(t);
    },
    check: async (t) => await t.page.waitForSelector(
        'input[role=combobox][aria-controls^="dropdown-select-"]:focus',
        {visible: true, timeout: 15000}),
  },
  {
    keymap: 'default',
    keys: ['y', '@'],
    what: 'opens the label picker',
    setUp: onAlpha,
    // The picker's text is in a portal with nothing to match on, so this
    // settles for the popup it opens in.
    check: opens('[data-testid="popper__overlay"], .popper, ' +
        '[data-popover-popup]'),
  },
  {
    keymap: 'default',
    keys: ['q'],
    what: 'opens quick add',
    check: opens('[data-testid="quick-add"]'),
  },
  {
    keymap: 'default',
    keys: ['w'],
    what: 'opens the view\'s more actions menu',
    setUp: async (t) => await t.page.waitForSelector(
        'header button[aria-label="Choose icon and color"]'),
    check: opensSomethingSaying(/add section/),
  },
  {
    keymap: 'default',
    keys: ['shift+p'],
    what: 'opens the current project\'s menu in the left nav',
    // The menu is only kept open while the row it belongs to stays hovered,
    // so this waits long enough to catch it being taken away again.
    settle: 2000,
    check: opensSomethingSaying(/add project above/),
  },
  {
    keymap: 'default',
    keys: ['?'],
    what: 'opens the shortcuts help',
    check: opens('.todoist_shortcuts_help'),
  },
  {
    keymap: 'default',
    keys: ['ctrl+k'],
    // Todoist has folded its command menu into search.
    what: 'opens Todoist\'s command menu',
    check: async (t) => await t.page.waitForFunction(() => {
      const active = document.activeElement;
      return Boolean(active && (active.tagName === 'INPUT' ||
          active.getAttribute('role') === 'combobox' ||
          active.isContentEditable));
    }, {timeout: 15000}),
  },
  {
    keymap: 'default',
    keys: ['f', '/'],
    what: 'focuses the search input',
    check: async (t) => await t.page.waitForFunction(() => {
      const active = document.activeElement;
      return active && (active.tagName === 'INPUT' ||
          active.getAttribute('role') === 'combobox' ||
          active.isContentEditable);
    }, {timeout: 15000}),
  },
  {
    keymap: 'default',
    keys: ['m'],
    what: 'toggles the sidebar',
    // The container keeps its width when collapsed, so this goes by what the
    // toggle button says about it. Todoist remembers whether the sidebar is
    // open, so this compares against how it started rather than expecting it
    // to start open.
    setUp: async (t) => {
      t.wasExpanded = await t.page.evaluate(() => {
        const button = document.querySelector('button[aria-controls=sidebar]');
        return button && button.getAttribute('aria-expanded');
      });
    },
    check: async (t) => await t.page.waitForFunction(
        (was) => {
          const button = document.querySelector(
              'button[aria-controls=sidebar]');
          return button && button.getAttribute('aria-expanded') !== was;
        }, {timeout: 15000}, t.wasExpanded),
  },
  {
    keymap: 'default',
    keys: ['g'],
    what: 'shows the sidebar navigation tips',
    check: async (t) => await t.page.waitForFunction(
        () => document.querySelectorAll('.todoist_shortcuts_tip').length > 0,
        {timeout: 15000}),
  },
  {
    keymap: 'default',
    keys: ['G'],
    what: 'goes to the project of the task at the cursor',
    where: 'today',
    seed: async ({api, fixture}) => await api.createTask({
      content: 'today-task',
      project_id: fixture.project.id,
      due_string: 'today',
    }),
    setUp: async (t) => {
      await t.browser.waitForTasks(t.page);
      await t.browser.putCursorOn(t.page, 'today-task');
    },
    settle: 2500,
    check: async (t) => assert.ok(
        t.page.url().includes(t.fixture.project.id),
        'expected to end up in the task\'s project, at ' + t.page.url()),
  },
  {
    keymap: 'default',
    keys: ['t'],
    what: 'opens the scheduler',
    setUp: onAlpha,
    check: opens('.scheduler'),
  },
  {
    keymap: 'default',
    keys: ['shift+t'],
    what: 'opens the scheduler with its input focused',
    setUp: onAlpha,
    check: async (t) => {
      await opens('.scheduler')(t);
      await t.page.waitForFunction(() => {
        const active = document.activeElement;
        return Boolean(active && active.closest('.scheduler'));
      }, {timeout: 15000});
    },
  },
  {
    keymap: 'default',
    keys: ['alt+t'],
    what: 'opens the scheduler ready to type a time',
    setUp: onAlpha,
    check: async (t) => await t.page.waitForFunction(() => {
      const active = document.activeElement;
      return Boolean(active && active.getAttribute('aria-label') ===
          'Start time');
    }, {timeout: 15000}),
  },
  {
    keymap: 'default',
    keys: ['ctrl+shift+/'],
    what: 'opens a random task',
    settle: 2500,
    check: opens('div[data-testid="task-details-modal"]'),
  },
];
