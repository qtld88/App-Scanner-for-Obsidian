import test from 'node:test';
import assert from 'node:assert/strict';
import {
    formatSyncStatus,
    formatSyncSummary,
    quitWarningMessage,
    shouldBlockQuit,
    shouldWarnOnQuit,
} from '../sync-status.ts';

test('formatSyncStatus shows app name and processed counter', () => {
    assert.equal(
        formatSyncStatus(1, 5, 'WhatCable'),
        'App inventory: syncing WhatCable (1/5)',
    );
    assert.equal(
        formatSyncStatus(3, 3, 'Safari'),
        'App inventory: syncing Safari (3/3)',
    );
});

test('formatSyncSummary shows added and skipped counts', () => {
    assert.equal(
        formatSyncSummary(4, 2),
        'App inventory: +4 added, 2 skipped',
    );
    assert.equal(
        formatSyncSummary(0, 0),
        'App inventory: +0 added, 0 skipped',
    );
});

test('quitWarningMessage is the stable status bar/notice text', () => {
    assert.equal(
        quitWarningMessage(),
        'App inventory: a sync is still running. Quitting now will interrupt it.',
    );
});

test('shouldWarnOnQuit only when syncing', () => {
    assert.equal(shouldWarnOnQuit(true), true);
    assert.equal(shouldWarnOnQuit(false), false);
});

test('shouldBlockQuit blocks only while syncing and not allowed', () => {
    assert.equal(shouldBlockQuit(true, false), true);
    assert.equal(shouldBlockQuit(true, true), false);
    assert.equal(shouldBlockQuit(false, false), false);
    assert.equal(shouldBlockQuit(false, true), false);
});
