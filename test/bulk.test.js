// Regression test for the bulk modes on a list which sorts itself.
//
// Rescheduling a task in the "Upcoming" view moves it to the day it was
// scheduled for, which can be below tasks the walk has not reached yet. The
// walk used to go by position alone, so it arrived at that task a second
// time - and, going round in circles, never reached the end of the list.

const assert = require('node:assert');
const {after, before, describe, it} = require('node:test');

const api = require('./lib/api');
const browser = require('./lib/browser');
const fixtures = require('./lib/fixtures');
const {pressBinding, sleep} = require('./lib/shortcut-runner');

const TIMEOUT = 240000;

// Tasks due today, plus one already due tomorrow to walk on to at the end.
const TASKS = [
  ['bulk-a', 'today'],
  ['bulk-b', 'today'],
  ['bulk-c', 'today'],
  ['bulk-d', 'tomorrow'],
];

describe('bulk reschedule of overdue tasks', {timeout: TIMEOUT}, () => {
  let chrome = null;
  let page = null;
  let fixture = null;

  before(async () => {
    const user = await api.getUser();
    chrome = await browser.launch();
    const first = await browser.openApp(chrome);
    await browser.assertSameAccountAs(first, user);
    await first.close();
    await fixtures.destroyStale();
    fixture = await fixtures.create('bulk-overdue',
        Array.from({length: 18}, (_, i) => ({
          content: 'overdue-' + i, due_string: 'yesterday',
        })));
    page = await browser.openApp(chrome, 'today');
    await page.bringToFront();
    await browser.waitForTasks(page);
    await page.waitForFunction(() =>
      [...document.querySelectorAll('.task_content')].some(
          (el) => el.textContent === 'overdue-0'), {timeout: 30000});
  });

  after(async () => {
    if (page) await page.close();
    await fixtures.destroy(fixture);
    if (chrome) await chrome.close();
  });

  it('advances only once when an overdue task leaves the list', async () => {
    await page.emulateCPUThrottling(6);
    await browser.putCursorOn(page, 'overdue-0');
    await pressBinding(page, '* t');
    await page.waitForSelector('.scheduler', {timeout: 15000});
    const keys = ['c', '1', 'w', 'm', 'n', 'r'];
    for (let i = 0; i < keys.length; i++) {
      await pressBinding(page, keys[i]);
      await browser.waitForCursorOn(page, 'overdue-' + (i + 1));
      await page.waitForSelector('.scheduler', {timeout: 15000});
      // Let any close/open loop finish, rather than accepting the instant
      // when the cursor first passes through the next task.
      await sleep(3000);
      assert.equal(await browser.cursorContent(page), 'overdue-' + (i + 1),
          keys[i] + ' should advance exactly once');
      assert.equal(await page.$$eval('.scheduler', (els) => els.length), 1);
      await api.waitFor('the overdue task to be rescheduled', async () =>
        (await api.getTask(fixture.id('overdue-' + i))).due?.date !==
          fixture.tasks['overdue-' + i].due.date);
      assert.equal(
          (await api.getTask(fixture.id('overdue-' + (i + 1)))).due.date,
          fixture.tasks['overdue-' + (i + 1)].due.date,
          'the next task should keep its original date');
    }
    await pressBinding(page, 'escape');
  });

  it('waits for delayed dialog dismissal', async () => {
    await browser.putCursorOn(page, 'overdue-8');
    await pressBinding(page, '* t');
    await page.waitForSelector('.scheduler', {timeout: 15000});
    await page.evaluate(() => {
      const replayed = new WeakSet();
      window.tsTestDelayedDismissals = 0;
      window.tsTestDelayDismissal = (event) => {
        const backdrop = event.target.closest(
            '.popper__overlay, [data-popover-backdrop]');
        if (!backdrop || replayed.has(event)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        window.tsTestDelayedDismissals++;
        // Render while the outgoing dialog is still present, as happens
        // when the task list updates before Todoist finishes closing it.
        const marker = document.createComment('delayed dismissal');
        document.body.appendChild(marker);
        marker.remove();
        setTimeout(() => {
          const next = new event.constructor(event.type, {
            bubbles: true, cancelable: true, view: window,
          });
          replayed.add(next);
          backdrop.dispatchEvent(next);
        }, 120);
      };
      for (const type of ['pointerdown', 'mousedown', 'click']) {
        document.addEventListener(type, window.tsTestDelayDismissal, true);
      }
    });
    try {
      await pressBinding(page, 'j');
      await browser.waitForCursorOn(page, 'overdue-9');
      await page.waitForSelector('.scheduler', {timeout: 15000});
      await sleep(3000);
      assert.equal(await browser.cursorContent(page), 'overdue-9');
      assert.equal(await page.$$eval('.scheduler', (els) => els.length), 1);
      assert.ok(await page.evaluate(() => window.tsTestDelayedDismissals > 0),
          'the test should delay at least one dialog dismissal');
    } finally {
      await page.evaluate(() => {
        for (const type of ['pointerdown', 'mousedown', 'click']) {
          document.removeEventListener(type, window.tsTestDelayDismissal, true);
        }
        delete window.tsTestDelayDismissal;
        delete window.tsTestDelayedDismissals;
      });
      await pressBinding(page, 'escape');
    }
  });
});

describe('bulk reschedule on a sorted list', {timeout: TIMEOUT}, () => {
  let chrome = null;
  let page = null;
  let fixture = null;

  before(async () => {
    const user = await api.getUser();
    chrome = await browser.launch();
    const first = await browser.openApp(chrome);
    await browser.assertSameAccountAs(first, user);
    await first.close();
    await fixtures.destroyStale();
    fixture = await fixtures.create('bulk-sorted', []);
    for (const [content, due] of TASKS) {
      await api.createTask({
        content: content, project_id: fixture.project.id, due_string: due,
      });
    }
    page = await browser.openApp(chrome, 'upcoming');
    await page.bringToFront();
    await browser.waitForTasks(page);
  });

  after(async () => {
    if (page) await page.close();
    await fixtures.destroy(fixture);
    if (chrome) await chrome.close();
  });

  it('visits each task once, in a list which re-sorts as it goes', async () => {
    await browser.putCursorOn(page, 'bulk-a');
    await pressBinding(page, '* t');
    await page.waitForSelector('.scheduler', {timeout: 15000});
    // Scheduling for tomorrow moves the task down past the ones still to be
    // done, which is what used to send the walk back around to it.
    // The scheduler being up is what says the walk is still on a task; it
    // closes when there is nothing left, which is the loop's way out. The
    // extra rounds are so that going in circles shows up as a repeat rather
    // than as running out of iterations.
    const visited = [];
    const schedulerIsOpen = () => page.evaluate(
        () => Boolean(document.querySelector('.scheduler')));
    for (let i = 0; i < TASKS.length + 3 && await schedulerIsOpen(); i++) {
      visited.push(await browser.cursorContent(page));
      await pressBinding(page, '1');
      await sleep(2500);
    }
    await pressBinding(page, 'escape');
    const ours = visited.filter((content) => /^bulk-/.test(content || ''));
    assert.deepEqual(
        [...new Set(ours)], ours,
        'expected each task to be visited once, but the walk went ' +
        JSON.stringify(visited));
    for (const [content] of TASKS) {
      assert.ok(
          ours.includes(content),
          content + ' was never reached; the walk went ' +
          JSON.stringify(visited));
    }
  });
});

// The cursor keys used to be no use in bulk reschedule mode: 'j' and 'k' were
// bound to nothing at all, inherited from plain scheduling where they must not
// reschedule a task other than the one the scheduler was opened for, and 'h'
// and 'l' closed the scheduler in a way the mode took for the user having
// finished with the task, so it moved on a task of its own accord as well.
describe('cursor keys in bulk reschedule mode', {timeout: TIMEOUT}, () => {
  let chrome = null;
  let page = null;
  let fixture = null;
  // The subtask is made here rather than by the fixture, which has no way to
  // say that one task is under another, so its id is kept alongside.
  let childId = null;

  // Where the walk is: the scheduler is up for the task under the cursor.
  async function schedulingNow() {
    await page.waitForSelector('.scheduler', {timeout: 15000});
    return await browser.cursorContent(page);
  }

  // Whether the task is in the list at all, which is how collapsing shows up.
  async function showing(content) {
    return await page.$$eval(
        '.task_content',
        (els, wanted) => els.some((el) => el.textContent === wanted),
        content);
  }

  before(async () => {
    const user = await api.getUser();
    chrome = await browser.launch();
    const first = await browser.openApp(chrome);
    await browser.assertSameAccountAs(first, user);
    await first.close();
    await fixtures.destroyStale();
    // A subtask, so that 'h' and 'l' - which collapse and expand - have
    // something to work on.
    fixture = await fixtures.create('bulk-cursor', ['cur-parent', 'cur-last']);
    childId = (await api.createTask({
      content: 'cur-child',
      project_id: fixture.project.id,
      parent_id: fixture.id('cur-parent'),
    })).id;
    page = await browser.openApp(chrome, 'project/' + fixture.project.id);
    await page.bringToFront();
    await browser.waitForTasks(page);
  });

  after(async () => {
    if (page) await page.close();
    await fixtures.destroy(fixture);
    if (chrome) await chrome.close();
  });

  it('takes the walk along with the cursor', async () => {
    await browser.putCursorOn(page, 'cur-parent');
    await pressBinding(page, '* t');
    assert.equal(await schedulingNow(), 'cur-parent');

    await pressBinding(page, 'j');
    assert.equal(await schedulingNow(), 'cur-child', 'j should go down one');

    await pressBinding(page, 'k');
    assert.equal(await schedulingNow(), 'cur-parent', 'k should go back up');

    // 'h' on a task with its subtasks showing collapses it and leaves the
    // cursor where it is, and 'l' expands it again.  Where 'l' then leaves
    // the cursor is not checked, only that the walk is still going: it steps
    // down as well, and does that before the subtasks are back, so it lands
    // past them rather than on the first of them.
    await pressBinding(page, 'h');
    assert.equal(await schedulingNow(), 'cur-parent', 'h should collapse');
    assert.ok(!(await showing('cur-child')), 'h should hide the subtask');
    await pressBinding(page, 'l');
    await page.waitForSelector('.scheduler', {timeout: 15000});
    assert.ok(await showing('cur-child'), 'l should bring the subtask back');

    await pressBinding(page, 'escape');
    // Moving about is not scheduling: the walk stops on each task it passes,
    // and only a date key gives it one.
    const ids = {
      'cur-parent': fixture.id('cur-parent'),
      'cur-child': childId,
      'cur-last': fixture.id('cur-last'),
    };
    for (const [content, id] of Object.entries(ids)) {
      assert.ok(
          !(await api.getTask(id)).due,
          content + ' was scheduled by moving the cursor over it');
    }
  });

  it('keeps one scheduler open when j is pressed rapidly', async () => {
    await browser.putCursorOn(page, 'cur-parent');
    await pressBinding(page, '* t');
    assert.equal(await schedulingNow(), 'cur-parent');

    await page.evaluate(() => {
      window.bulkSchedulerPeak = document.querySelectorAll('.scheduler').length;
      window.bulkSchedulerReady = null;
      window.bulkSchedulerBlur = (event) => {
        const scheduler = event.target.closest('.scheduler');
        if (scheduler) window.bulkSchedulerReady = scheduler;
      };
      document.addEventListener('focusout', window.bulkSchedulerBlur, true);
      window.bulkSchedulerObserver = new MutationObserver(() => {
        window.bulkSchedulerPeak = Math.max(
            window.bulkSchedulerPeak,
            document.querySelectorAll('.scheduler').length);
      });
      window.bulkSchedulerObserver.observe(document, {
        childList: true, subtree: true,
      });
    });
    try {
      // pressBinding waits between keys, which hides the overlapping opens.
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press('j');
      }
      await browser.waitForCursorOn(page, 'cur-last');
      // Opening the last scheduler finishes by blurring its input. Further
      // queued j presses now leave that scheduler open at the boundary.
      await page.waitForFunction(() => {
        const scheduler = document.querySelector('.scheduler');
        return scheduler && scheduler === window.bulkSchedulerReady &&
          !scheduler.contains(document.activeElement);
      }, {timeout: 15000});
      assert.equal(await browser.cursorContent(page), 'cur-last');
      assert.equal(await page.evaluate(() => window.bulkSchedulerPeak), 1,
          'rapid cursor movement opened multiple schedulers');
      assert.equal(await page.$$eval('.scheduler', (els) => els.length), 1);
    } finally {
      await page.evaluate(() => {
        window.bulkSchedulerObserver.disconnect();
        document.removeEventListener(
            'focusout', window.bulkSchedulerBlur, true);
        delete window.bulkSchedulerObserver;
        delete window.bulkSchedulerPeak;
        delete window.bulkSchedulerReady;
        delete window.bulkSchedulerBlur;
      });
      await pressBinding(page, 'escape');
    }
  });

  it('keeps the same scheduler at either end of the list', async () => {
    for (const [content, keys] of [
      ['cur-parent', ['k', 'up', '^']],
      ['cur-last', ['j', 'down', '$']],
    ]) {
      await browser.putCursorOn(page, content);
      await pressBinding(page, '* t');
      assert.equal(await schedulingNow(), content);
      const scheduler = await page.$('.scheduler');
      try {
        for (const key of keys) {
          await pressBinding(page, key);
          assert.ok(await scheduler.evaluate((el) => el.isConnected),
              key + ' replaced the scheduler at the list boundary');
          assert.equal(await browser.cursorContent(page), content);
        }
      } finally {
        await scheduler.dispose();
        await pressBinding(page, 'escape');
      }
    }
  });
});

// 'd' and 'e' deal with a task without giving it a date: the walk down the
// list is as good a place to complete or delete one as to reschedule it.
describe('completing and deleting in the bulk modes', {
  timeout: TIMEOUT,
}, () => {
  let chrome = null;
  let page = null;
  let fixture = null;

  // Where the walk is: the dialog is up for the task under the cursor.
  async function walkIsOn(dialog) {
    await page.waitForFunction(dialog, {timeout: 15000});
    return await browser.cursorContent(page);
  }

  // The two dialogs the walk puts up, as page functions.
  const SCHEDULER = () => Boolean(document.querySelector('.scheduler'));
  const PROJECT_PICKER = () => [...document.querySelectorAll(
      '.popper, [data-popover-popup]')].some(
      (popper) => popper.querySelector(
          'input[role=combobox][aria-controls^="dropdown-select-"]'));

  // Todoist asks before deleting; the confirmation takes enter or escape.
  async function waitForConfirmation() {
    await page.waitForFunction(
        () => [...document.querySelectorAll('[role="dialog"]')].some(
            (dialog) => /delete/i.test(dialog.textContent || '')),
        {timeout: 15000});
  }

  before(async () => {
    const user = await api.getUser();
    chrome = await browser.launch();
    const first = await browser.openApp(chrome);
    await browser.assertSameAccountAs(first, user);
    await first.close();
    await fixtures.destroyStale();
    fixture = await fixtures.create(
        'bulk-done',
        ['bd-a', 'bd-b', 'bd-c', 'bd-d', 'bd-e', 'bd-f', 'bd-g', 'bd-h']);
    page = await browser.openApp(chrome, 'project/' + fixture.project.id);
    await page.bringToFront();
    await browser.waitForTasks(page);
  });

  after(async () => {
    if (page) await page.close();
    await fixtures.destroy(fixture);
    if (chrome) await chrome.close();
  });

  it('completes with d and deletes with e in reschedule mode', async () => {
    await browser.putCursorOn(page, 'bd-a');
    await pressBinding(page, '* t');
    assert.equal(await walkIsOn(SCHEDULER), 'bd-a');

    await pressBinding(page, 'd');
    assert.equal(await walkIsOn(SCHEDULER), 'bd-b', 'd should move on a task');

    // Cancelling the confirmation leaves the walk where it was, rather than
    // moving it past a task which is still there.
    await pressBinding(page, 'e');
    await waitForConfirmation();
    await pressBinding(page, 'escape');
    assert.equal(
        await walkIsOn(SCHEDULER), 'bd-b',
        'cancelling a delete should leave the walk on the task');

    await pressBinding(page, 'e');
    await waitForConfirmation();
    await pressBinding(page, 'enter');
    assert.equal(await walkIsOn(SCHEDULER), 'bd-c', 'e should move on a task');

    await pressBinding(page, 'escape');
    assert.ok(
        await api.waitFor(
            'bd-a to be completed', () => api.isChecked(fixture.id('bd-a'))),
        'd should have completed the task it was pressed on');
    assert.deepEqual(
        await api.waitFor('bd-b to be deleted', async () => {
          const contents = await api.contentsOfProject(fixture.project.id);
          return contents.includes('bd-b') ? null : contents;
        }),
        ['bd-c', 'bd-d', 'bd-e', 'bd-f', 'bd-g', 'bd-h'],
        'e should have deleted the task it was pressed on');
    assert.ok(
        !(await api.getTask(fixture.id('bd-c'))).due,
        'the task the walk moved on to should not have been scheduled');
  });

  // The project picker keeps the focus in its search field, so the unmodified
  // keys are typed into it and these two need alt, as the cursor keys do.
  it('completes with alt+d and deletes with alt+e in move mode', async () => {
    await browser.putCursorOn(page, 'bd-c');
    await pressBinding(page, '* v');
    // Which task the walk starts on is not checked: opening the picker for
    // the first time steps it on a couple of tasks of its own accord, which
    // is a bug of its own.  What is checked is that the keys deal with the
    // task the walk is actually on.
    const completed = await walkIsOn(PROJECT_PICKER);

    await pressBinding(page, 'alt+d');
    const deleted = await walkIsOn(PROJECT_PICKER);
    assert.notEqual(deleted, completed, 'alt+d should move on a task');

    await pressBinding(page, 'alt+e');
    await waitForConfirmation();
    await pressBinding(page, 'enter');
    assert.notEqual(
        await walkIsOn(PROJECT_PICKER), deleted,
        'alt+e should move on a task');

    await pressBinding(page, 'escape');
    assert.ok(
        await api.waitFor(
            completed + ' to be completed',
            () => api.isChecked(fixture.id(completed))),
        'alt+d should have completed the task it was pressed on');
    assert.ok(
        await api.waitFor(deleted + ' to be deleted', async () => {
          const contents = await api.contentsOfProject(fixture.project.id);
          return !contents.includes(deleted);
        }),
        'alt+e should have deleted the task it was pressed on');
  });
});

// Entering bulk move mode used to run the walk a couple of tasks down the
// list before the first dialog had settled: Todoist puts the move-to-project
// popup up, throws it away a few milliseconds later and puts another up in
// its place, and each of those flickers was taken for the user having dealt
// with a task.
describe('entering bulk move mode', {timeout: TIMEOUT}, () => {
  let chrome = null;
  let page = null;
  let fixture = null;

  before(async () => {
    const user = await api.getUser();
    chrome = await browser.launch();
    const first = await browser.openApp(chrome);
    await browser.assertSameAccountAs(first, user);
    await first.close();
    await fixtures.destroyStale();
    fixture = await fixtures.create(
        'bulk-move-start', ['bm-a', 'bm-b', 'bm-c', 'bm-d']);
    page = await browser.openApp(chrome, 'project/' + fixture.project.id);
    await page.bringToFront();
    await browser.waitForTasks(page);
  });

  after(async () => {
    if (page) await page.close();
    await fixtures.destroy(fixture);
    if (chrome) await chrome.close();
  });

  // Todoist's flicker is a race, so this enters the mode several times: it
  // used to slide on by a task or two most times, but not every time.
  it('starts on the task under the cursor, with the picker up', async () => {
    for (let attempt = 0; attempt < 4; attempt++) {
      await browser.putCursorOn(page, 'bm-a');
      await pressBinding(page, '* v');
      await page.waitForFunction(
          () => [...document.querySelectorAll(
              '.popper, [data-popover-popup]')].some(
              (popper) => popper.querySelector(
                  'input[role=combobox][aria-controls^="dropdown-select-"]')),
          {timeout: 15000});
      // A moment for a flicker to have its effect, if it is going to.
      await sleep(2000);
      assert.equal(
          await browser.cursorContent(page), 'bm-a',
          'entering bulk move mode moved the walk off the cursor');
      await pressBinding(page, 'escape');
      await sleep(1000);
    }
    // Nothing was moved by any of that: the walk stops on a task, it does not
    // deal with it.
    assert.deepEqual(
        await api.contentsOfProject(fixture.project.id),
        ['bm-a', 'bm-b', 'bm-c', 'bm-d']);
  });

  it('keeps the same project picker at either end of the list', async () => {
    for (const [content, keys] of [
      ['bm-a', ['alt+k', 'alt+up']],
      ['bm-d', ['alt+j', 'alt+down']],
    ]) {
      await browser.putCursorOn(page, content);
      await pressBinding(page, '* v');
      const input = await page.waitForSelector(
          'input[role=combobox][aria-controls^="dropdown-select-"]',
          {visible: true, timeout: 15000});
      try {
        for (const key of keys) {
          await pressBinding(page, key);
          assert.ok(await input.evaluate((el) => el.isConnected),
              key + ' replaced the project picker at the list boundary');
          assert.equal(await browser.cursorContent(page), content);
        }
      } finally {
        await input.dispose();
        await pressBinding(page, 'escape');
      }
    }
  });
});

// Moving a task out of Inbox removes it from this view. Check both that the
// walk continues with the newer project picker and that every move reaches
// the server.
describe('bulk move from Inbox', {timeout: TIMEOUT}, () => {
  let chrome = null;
  let page = null;
  let fixture = null;

  const PICKER_INPUT =
      'input[role=combobox][aria-controls^="dropdown-select-"]';
  const contents = ['bmi-a', 'bmi-b', 'bmi-c'];

  async function pickerOn(content) {
    await browser.waitForCursorOn(page, content);
    await page.waitForSelector(PICKER_INPUT, {visible: true, timeout: 15000});
    await page.waitForFunction(
        (query) => document.querySelector(query) === document.activeElement,
        {timeout: 15000}, PICKER_INPUT);
  }

  before(async () => {
    const user = await api.getUser();
    chrome = await browser.launch();
    const first = await browser.openApp(chrome);
    await browser.assertSameAccountAs(first, user);
    await first.close();
    await fixtures.destroyStale();
    fixture = await fixtures.create('bulk-inbox', []);
    for (const content of contents) {
      // Omitting project_id creates the task in Inbox.
      fixture.tasks[content] = await api.createTask({content: content});
    }
    page = await browser.openApp(chrome, 'inbox');
    await page.bringToFront();
    await browser.waitForTasks(page);
  });

  after(async () => {
    if (page) await page.close();
    if (fixture) {
      // Inbox cannot be deleted as a fixture project can. Remove only the
      // tasks created here, wherever the test managed to move them.
      for (const task of Object.values(fixture.tasks)) {
        await api.request('DELETE', '/tasks/' + task.id);
      }
    }
    await fixtures.destroy(fixture);
    if (chrome) await chrome.close();
  });

  it('moves each task and supports cursor movement and Escape', async () => {
    await browser.putCursorOn(page, contents[0]);
    await pressBinding(page, '* v');
    await pickerOn(contents[0]);

    await pressBinding(page, 'alt+j');
    await pickerOn(contents[1]);
    await pressBinding(page, 'alt+k');
    await pickerOn(contents[0]);
    await pressBinding(page, 'escape');
    await page.waitForSelector(PICKER_INPUT, {hidden: true, timeout: 15000});
    for (const content of contents) {
      assert.equal(
          (await api.getTask(fixture.id(content))).project_id,
          fixture.tasks[content].project_id,
          'cursor movement and Escape should not move a task');
    }

    await pressBinding(page, '* v');
    for (const content of contents) {
      await pickerOn(content);
      await page.type(PICKER_INPUT, fixture.project.name);
      await page.waitForFunction(
          (query, name) => {
            const input = document.querySelector(query);
            const option = input && document.getElementById(
                input.getAttribute('aria-activedescendant'));
            return option && option.textContent.includes(name);
          },
          {timeout: 15000}, PICKER_INPUT, fixture.project.name);
      await pressBinding(page, 'enter');
      await api.waitFor(content + ' to move out of Inbox', async () =>
        (await api.getTask(fixture.id(content))).project_id ===
          fixture.project.id);
    }
    await page.waitForSelector(PICKER_INPUT, {hidden: true, timeout: 15000});
    assert.deepEqual(
        await api.contentsOfProject(fixture.project.id), contents);
  });
});

// 'z' undoes without moving the walk on: what it undoes is the task before
// this one, which the walk has already finished with.
describe('undoing in bulk reschedule mode', {timeout: TIMEOUT}, () => {
  let chrome = null;
  let page = null;
  let fixture = null;

  const dueDateOf = async (content) =>
    (await api.getTask(fixture.id(content))).due;

  before(async () => {
    const user = await api.getUser();
    chrome = await browser.launch();
    const first = await browser.openApp(chrome);
    await browser.assertSameAccountAs(first, user);
    await first.close();
    await fixtures.destroyStale();
    fixture = await fixtures.create('bulk-undo', ['bz-a', 'bz-b', 'bz-c']);
    page = await browser.openApp(chrome, 'project/' + fixture.project.id);
    await page.bringToFront();
    await browser.waitForTasks(page);
  });

  after(async () => {
    if (page) await page.close();
    await fixtures.destroy(fixture);
    if (chrome) await chrome.close();
  });

  it('takes back the last change and stays where it is', async () => {
    await browser.putCursorOn(page, 'bz-a');
    await pressBinding(page, '* t');
    await page.waitForSelector('.scheduler', {timeout: 15000});

    // Scheduling bz-a takes the walk on to bz-b, which is where it should
    // still be after the undo.
    await pressBinding(page, '1');
    await api.waitFor(
        'bz-a to be scheduled', async () => Boolean(await dueDateOf('bz-a')));
    await page.waitForSelector('.scheduler', {timeout: 15000});
    assert.equal(await browser.cursorContent(page), 'bz-b');

    await pressBinding(page, 'z');
    assert.ok(
        await api.waitFor(
            'bz-a to lose its due date',
            async () => !(await dueDateOf('bz-a')), 30000),
        'z should have undone the scheduling');
    await page.waitForSelector('.scheduler', {timeout: 15000});
    assert.equal(
        await browser.cursorContent(page), 'bz-b',
        'undoing should leave the walk where it was');

    await pressBinding(page, 'escape');
  });
});
