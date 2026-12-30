import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNoteContent } from '../note-content.ts';

const base = {
    tags: ['dev', 'tools'],
    url: 'https://a.com',
    foss: true,
    description: 'An app',
    uncertain: false,
};

test('buildNoteContent includes link when url is present', () => {
    const content = buildNoteContent(base, 'Foo_icon.png', 'Foo');
    assert.equal(content, `---
tags:
  - dev
  - tools
type: application
link: "[🔗](https://a.com)"
FOSS: true
icon: "[[Foo_icon.png]]"
---
An app
`);
});

test('buildNoteContent omits the link line when url is empty or whitespace', () => {
    for (const url of ['', '   ']) {
        const content = buildNoteContent({ ...base, url }, 'Foo_icon.png', 'Foo');
        assert.ok(!content.includes('link:'), JSON.stringify(url));
        assert.ok(content.includes('type: application\nFOSS: true'));
        assert.ok(content.includes('tags:\n  - dev\n  - tools\n'));
    }
});

test('buildNoteContent falls back to the generated icon name', () => {
    const content = buildNoteContent({ ...base, url: '' }, '', 'Foo');
    assert.ok(content.includes('icon: "[[Foo_icon.png]]"'));
    assert.ok(content.includes('FOSS: true'));
    assert.ok(content.endsWith('---\nAn app\n'));
});
