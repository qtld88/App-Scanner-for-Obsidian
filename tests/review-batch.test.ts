import test from 'node:test';
import assert from 'node:assert/strict';
import {
    bulkDecisions,
    canConfirm,
    normalizeUrlInput,
    shouldSkipDismissed,
    summarizeDecisions,
} from '../review-batch.ts';

test('canConfirm requires a non-empty list with every item decided', () => {
    assert.equal(canConfirm([]), false);
    assert.equal(canConfirm([null]), false);
    assert.equal(canConfirm(['valid', null]), false);
    assert.equal(canConfirm(['valid', 'skip']), true);
    assert.equal(canConfirm(['skip', 'skip']), true);
});

test('summarizeDecisions counts valid, skip and undecided', () => {
    assert.deepEqual(summarizeDecisions(['valid', 'skip', null, 'valid', null]), {
        valid: 2,
        skip: 1,
        undecided: 2,
    });
    assert.deepEqual(summarizeDecisions([]), { valid: 0, skip: 0, undecided: 0 });
});

test('bulkDecisions fills every slot', () => {
    assert.deepEqual(bulkDecisions(3, 'valid'), ['valid', 'valid', 'valid']);
    assert.deepEqual(bulkDecisions(2, 'skip'), ['skip', 'skip']);
    assert.deepEqual(bulkDecisions(0, 'valid'), []);
    assert.deepEqual(bulkDecisions(-1, 'skip'), []);
});

test('normalizeUrlInput accepts empty, bare schemes and http(s) URLs', () => {
    for (const raw of ['', '   ', 'https://', '  http://  ', 'HTTPS://', 'Http://']) {
        assert.deepEqual(normalizeUrlInput(raw), { url: '', valid: true });
    }
    assert.deepEqual(normalizeUrlInput('  https://a.com/x  '), { url: 'https://a.com/x', valid: true });
    assert.deepEqual(normalizeUrlInput('http://a.com'), { url: 'http://a.com', valid: true });
    assert.deepEqual(normalizeUrlInput('HTTPS://A.COM'), { url: 'HTTPS://A.COM', valid: true });
});

test('normalizeUrlInput rejects anything else', () => {
    assert.deepEqual(normalizeUrlInput('ftp://a.com'), { url: 'ftp://a.com', valid: false });
    assert.deepEqual(normalizeUrlInput('a.com'), { url: 'a.com', valid: false });
    assert.deepEqual(normalizeUrlInput('javascript:alert(1)'), { url: 'javascript:alert(1)', valid: false });
});

test('shouldSkipDismissed matches empty version or exact version only', () => {
    assert.equal(shouldSkipDismissed(undefined, '1.0'), false);
    assert.equal(shouldSkipDismissed('', '1.0'), true);
    assert.equal(shouldSkipDismissed('', ''), true);
    assert.equal(shouldSkipDismissed('1.0', '1.0'), true);
    assert.equal(shouldSkipDismissed('1.0', '2.0'), false);
    assert.equal(shouldSkipDismissed('1.0', ''), false);
});
