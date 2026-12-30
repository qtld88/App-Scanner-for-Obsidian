import test from 'node:test';
import assert from 'node:assert/strict';
import {
    formatRefreshStatus,
    formatRefreshSummary,
    formatSyncStatus,
    formatSyncSummary,
    shouldBlockQuit,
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

test('shouldBlockQuit blocks only while syncing and not allowed', () => {
    assert.equal(shouldBlockQuit(true, false), true);
    assert.equal(shouldBlockQuit(true, true), false);
    assert.equal(shouldBlockQuit(false, false), false);
    assert.equal(shouldBlockQuit(false, true), false);
});

test('refresh progress and summary helpers format counts', () => {
    assert.equal(formatRefreshStatus(2, 5, 'Figma'), 'Refreshing Figma (2/5)');
    assert.equal(formatRefreshSummary(3, 1, 2), 'App inventory: 3 refreshed, 1 created, 2 skipped');
});
