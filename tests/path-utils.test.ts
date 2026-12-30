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
