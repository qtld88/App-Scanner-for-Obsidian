import test from 'node:test';
import assert from 'node:assert/strict';
import { isNoteInFolder } from '../path-utils.ts';

test('isNoteInFolder matches only notes inside the folder', () => {
    assert.equal(isNoteInFolder('Apps/Foo.md', 'Apps'), true);
    assert.equal(isNoteInFolder('Apps/Sub/Foo.md', 'Apps'), true);
    assert.equal(isNoteInFolder('Apps2/Foo.md', 'Apps'), false);
    assert.equal(isNoteInFolder('Other/Apps/Foo.md', 'Apps'), false);
    assert.equal(isNoteInFolder('Apps.md', 'Apps'), false);
});

test('isNoteInFolder handles empty folders, slashes and nested folders', () => {
    assert.equal(isNoteInFolder('Apps/Foo.md', ''), false);
    assert.equal(isNoteInFolder('Apps/Foo.md', '   '), false);
    assert.equal(isNoteInFolder('Apps/Foo.md', '/Apps/'), true);
    assert.equal(isNoteInFolder('GEEK/APPS/Foo.md', 'GEEK/APPS'), true);
    assert.equal(isNoteInFolder('GEEK/APPS2/Foo.md', 'GEEK/APPS'), false);
    assert.equal(isNoteInFolder('', 'Apps'), false);
});

import { cleanAppName, matchNotesToApps, normalizeAppName } from '../path-utils.ts';

test('normalizeAppName and cleanAppName normalize app names', () => {
    assert.equal(normalizeAppName('Foo:Bar Baz'), 'foobar_baz');
    assert.equal(normalizeAppName('  My-App.name  '), 'my_app_name');
    assert.equal(cleanAppName('Foo:Bar Baz'), 'FooBar_Baz');
});

test('matchNotesToApps matches normalized names and reports unmatched apps', () => {
    const result = matchNotesToApps(
        ['Foo:Bar', 'WhatCable', 'Missing App'],
        ['FooBar', 'WhatCable', 'Other'],
    );
    assert.deepEqual(result.matched, [['Foo:Bar', 'FooBar'], ['WhatCable', 'WhatCable']]);
    assert.deepEqual(result.unmatchedApps, ['Missing App']);
});
