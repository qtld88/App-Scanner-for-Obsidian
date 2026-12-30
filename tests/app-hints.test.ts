import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildHintsContext,
    domainCandidatesFromBundleId,
    emptyHints,
    githubFromFeedUrl,
    parseCodesign,
    parseInfoPlist,
    parseItunesLookup,
    isParkedPage,
    pickGithubRepo,
    scoreGithubRepo,
} from '../app-hints.ts';

test('parseInfoPlist extracts bundle fields and strips category prefix', () => {
    const parsed = parseInfoPlist({
        CFBundleIdentifier: 'be.cobaltfilms.alphareplica',
        CFBundleDisplayName: 'AlphaReplica',
        CFBundleShortVersionString: '1.2.3',
        NSHumanReadableCopyright: '© Cobalt',
        LSApplicationCategoryType: 'public.app-category.productivity',
        SUFeedURL: 'https://stonerl.github.io/Thaw/appcast.xml',
    });
    assert.deepEqual(parsed, {
        bundleId: 'be.cobaltfilms.alphareplica',
        displayName: 'AlphaReplica',
        version: '1.2.3',
        copyright: '© Cobalt',
        category: 'productivity',
        feedUrl: 'https://stonerl.github.io/Thaw/appcast.xml',
    });
});

test('parseInfoPlist defaults missing fields to empty strings and falls back to CFBundleName', () => {
    assert.deepEqual(parseInfoPlist({ CFBundleName: 'SolidCraft' }), {
        bundleId: '',
        displayName: 'SolidCraft',
        version: '',
        copyright: '',
        category: '',
        feedUrl: '',
    });
    assert.deepEqual(parseInfoPlist(null), {
        bundleId: '',
        displayName: '',
        version: '',
        copyright: '',
        category: '',
        feedUrl: '',
    });
});

test('parseCodesign extracts signer and team id from the first Authority line', () => {
    const output = [
        'Executable=/Applications/Foo.app/Contents/MacOS/Foo',
        'Identifier=com.example.Foo',
        'Authority=Developer ID Application: Paul Millot (58NDAKGRPT)',
        'Authority=Developer ID Certification Authority',
        'TeamIdentifier=58NDAKGRPT',
    ].join('\n');
    assert.deepEqual(parseCodesign(output), { signer: 'Paul Millot', teamId: '58NDAKGRPT' });
    assert.deepEqual(parseCodesign('no authority here'), { signer: '', teamId: '' });
});

test('domainCandidatesFromBundleId reverses labels after dropping the app segment', () => {
    assert.deepEqual(domainCandidatesFromBundleId('be.cobaltfilms.alphareplica'), [
        'https://cobaltfilms.be',
        'https://www.cobaltfilms.be',
    ]);
    assert.deepEqual(domainCandidatesFromBundleId('io.tangencylabs.solidcraft'), [
        'https://tangencylabs.io',
        'https://www.tangencylabs.io',
    ]);
    assert.deepEqual(domainCandidatesFromBundleId('com.foo'), []);
    assert.deepEqual(domainCandidatesFromBundleId(''), []);
});

test('githubFromFeedUrl maps github.io feeds and plain hosts', () => {
    assert.deepEqual(githubFromFeedUrl('https://stonerl.github.io/Thaw/appcast.xml'), {
        githubUrl: 'https://github.com/stonerl/Thaw',
        website: 'https://stonerl.github.io/Thaw/',
    });
    assert.deepEqual(githubFromFeedUrl('https://www.example.com/updates/appcast.xml'), {
        githubUrl: '',
        website: 'https://www.example.com',
    });
    assert.deepEqual(githubFromFeedUrl('https://github.com/stonerl/Thaw/releases/latest'), {
        githubUrl: 'https://github.com/stonerl/Thaw',
        website: '',
    });
    assert.equal(githubFromFeedUrl('not a url'), null);
    assert.equal(githubFromFeedUrl(''), null);
});

test('scoreGithubRepo matches bundle org, homepage domain and repo name', () => {
    assert.equal(
        scoreGithubRepo(
            { full_name: 'tangency-labs/solidcraft', homepage: 'https://solidcraft.io' },
            { appName: 'SolidCraft', bundleId: 'io.tangencylabs.solidcraft', domain: 'tangencylabs.io', signer: '', copyright: '' },
        ),
        4,
    );
    assert.equal(
        scoreGithubRepo(
            { full_name: 'cobaltfilms/AlphaReplica', homepage: 'https://cobaltfilms.be' },
            { appName: 'AlphaReplica', bundleId: 'be.cobaltfilms.alphareplica', domain: 'cobaltfilms.be', signer: '', copyright: '' },
        ),
        6,
    );
    assert.equal(
        scoreGithubRepo(
            { full_name: 'unrelated/thing', homepage: null },
            { appName: 'SolidCraft', bundleId: 'io.tangencylabs.solidcraft', domain: null, signer: '', copyright: '' },
        ),
        0,
    );
});

test('pickGithubRepo picks AlphaReplica by org and name', () => {
    const results = [
        { full_name: 'cobaltfilms/AlphaReplica', homepage: 'https://cobaltfilms.be', description: 'Film scanner' },
        { full_name: 'someone/alpha-replica', homepage: null, description: 'other' },
    ];
    const picked = pickGithubRepo(results, {
        appName: 'AlphaReplica',
        bundleId: 'be.cobaltfilms.alphareplica',
        domain: 'cobaltfilms.be',
        signer: '', copyright: '',
    });
    assert.equal(picked.ambiguous, false);
    assert.equal(picked.githubUrl, 'https://github.com/cobaltfilms/AlphaReplica');
    assert.equal(picked.homepage, 'https://cobaltfilms.be');
    assert.equal(picked.description, 'Film scanner');
});

test('pickGithubRepo picks SolidCraft by normalized org and name', () => {
    const picked = pickGithubRepo(
        [{ full_name: 'tangency-labs/solidcraft', homepage: 'https://solidcraft.io', description: 'CAD app' }],
        { appName: 'SolidCraft', bundleId: 'io.tangencylabs.solidcraft', domain: 'tangencylabs.io', signer: '', copyright: '' },
    );
    assert.equal(picked.ambiguous, false);
    assert.equal(picked.githubUrl, 'https://github.com/tangency-labs/solidcraft');
    assert.equal(picked.homepage, 'https://solidcraft.io');
});

test('pickGithubRepo prefers the real owner for Thaw', () => {
    const picked = pickGithubRepo(
        [
            { full_name: 'stonerl/Thaw', homepage: 'https://stonerl.github.io/Thaw/', description: 'Menu bar manager' },
            { full_name: 'thaw-app/Thaw', homepage: null, description: 'Fork' },
        ],
        { appName: 'Thaw', bundleId: 'com.stonerl.Thaw', domain: 'stonerl.github.io', signer: '', copyright: '' },
    );
    assert.equal(picked.ambiguous, false);
    assert.equal(picked.githubUrl, 'https://github.com/stonerl/Thaw');
    assert.equal(picked.description, 'Menu bar manager');
});

test('pickGithubRepo flags ambiguous matches', () => {
    const noMatch = pickGithubRepo(
        [{ full_name: 'other/thing', homepage: null, description: '' }],
        { appName: 'Foo', bundleId: 'com.acme.foo', domain: null, signer: '', copyright: '' },
    );
    assert.equal(noMatch.ambiguous, true);
    assert.equal(noMatch.githubUrl, '');

    const tie = pickGithubRepo(
        [
            { full_name: 'acme/Foo', homepage: null, description: 'a' },
            { full_name: 'other/Foo', homepage: null, description: 'b' },
        ],
        { appName: 'Foo', bundleId: 'com.zzz.foo', domain: null, signer: '', copyright: '' },
    );
    assert.equal(tie.ambiguous, true);
    assert.equal(tie.githubUrl, '');

    const empty = pickGithubRepo([], { appName: 'Foo', bundleId: '', domain: null, signer: '', copyright: '' });
    assert.equal(empty.ambiguous, true);
});

test('buildHintsContext prints only non-empty lines', () => {
    const hints = {
        ...emptyHints(),
        bundleId: 'be.x.app',
        version: '1.0',
        copyright: '© X',
        category: 'productivity',
        signer: 'Paul Millot',
        teamId: '58NDAKGRPT',
        githubUrl: 'https://github.com/x/y',
        githubDescription: 'Cool app',
        website: 'https://x.be',
        storeDescription: 'Store words',
    };
    const context = buildHintsContext(hints);
    const lines = context.split('\n');
    assert.ok(lines.includes('Bundle ID: be.x.app'));
    assert.ok(lines.includes('Version: 1.0'));
    assert.ok(lines.includes('Copyright: © X'));
    assert.ok(lines.includes('Category: productivity'));
    assert.ok(lines.some(line => line.startsWith('Signed by: Paul Millot')));
    assert.ok(lines.some(line => line.includes('https://github.com/x/y') && line.includes('Cool app')));
    assert.ok(lines.includes('Website: https://x.be'));
    assert.ok(lines.some(line => line.includes('Store words')));
    assert.ok(!context.includes('Update feed'));
    assert.equal(buildHintsContext(emptyHints()), '');
});

test('parseItunesLookup returns first result fields or null', () => {
    assert.deepEqual(
        parseItunesLookup({
            resultCount: 1,
            results: [{ trackViewUrl: 'https://apps.apple.com/app/id1', sellerUrl: 'https://x.be', description: 'Desc' }],
        }),
        { trackViewUrl: 'https://apps.apple.com/app/id1', sellerUrl: 'https://x.be', description: 'Desc' },
    );
    assert.equal(parseItunesLookup({ results: [] }), null);
    assert.equal(parseItunesLookup({}), null);
    assert.equal(parseItunesLookup(null), null);
});

test('scoreGithubRepo gives +2 for exact repo name match', () => {
    assert.equal(
        scoreGithubRepo(
            { full_name: 'darrylmorley/whatcable', homepage: 'https://whatcable.uk' },
            { appName: 'WhatCable', bundleId: 'com.bitmoor.whatcable', domain: null, signer: '', copyright: '' },
        ),
        2,
    );
    assert.equal(
        scoreGithubRepo(
            { full_name: 'someone/whatcable-linux', homepage: null },
            { appName: 'WhatCable', bundleId: 'com.bitmoor.whatcable', domain: null, signer: '', copyright: '' },
        ),
        0,
    );
});

test('pickGithubRepo picks WhatCable using the codesign signer among exact-name ties', () => {
    const picked = pickGithubRepo(
        [
            {
                full_name: 'rgerstlauer/WhatCable',
                homepage: '',
                description: 'Real-time detection',
            },
            {
                full_name: 'darrylmorley/whatcable',
                homepage: 'https://whatcable.uk',
                description: 'macOS menu bar app that tells you what each USB-C cable does',
            },
            {
                full_name: 'abrauchli/whatcable',
                homepage: null,
                description: 'Linux USB diagnostics',
            },
            { full_name: 'someone/whatcable-linux', homepage: null, description: 'linux port' },
        ],
        {
            appName: 'WhatCable',
            bundleId: 'com.bitmoor.whatcable',
            domain: 'bitmoor.com',
            signer: 'Darryl Morley', copyright: '',
        },
    );
    assert.equal(picked.ambiguous, false);
    assert.equal(picked.githubUrl, 'https://github.com/darrylmorley/whatcable');
    assert.equal(picked.homepage, 'https://whatcable.uk');
    assert.equal(picked.description, 'macOS menu bar app that tells you what each USB-C cable does');
});

test('tie-break prefers the only candidate with a homepage', () => {
    const picked = pickGithubRepo(
        [
            { full_name: 'a/Foo', homepage: 'https://foo.com', description: 'a' },
            { full_name: 'b/Foo', homepage: null, description: 'b' },
        ],
        { appName: 'Foo', bundleId: 'com.zzz.foo', domain: null, signer: '', copyright: '' },
    );
    assert.equal(picked.ambiguous, false);
    assert.equal(picked.githubUrl, 'https://github.com/a/Foo');
});

test('equal scores with the same homepage presence stay ambiguous', () => {
    const neither = pickGithubRepo(
        [
            { full_name: 'a/Foo', homepage: null, description: 'a' },
            { full_name: 'b/Foo', homepage: '', description: 'b' },
        ],
        { appName: 'Foo', bundleId: 'com.zzz.foo', domain: null, signer: '', copyright: '' },
    );
    assert.equal(neither.ambiguous, true);
    assert.equal(neither.githubUrl, '');

    const both = pickGithubRepo(
        [
            { full_name: 'a/Foo', homepage: 'https://a.com', description: 'a' },
            { full_name: 'b/Foo', homepage: 'https://b.com', description: 'b' },
        ],
        { appName: 'Foo', bundleId: 'com.zzz.foo', domain: null, signer: '', copyright: '' },
    );
    assert.equal(both.ambiguous, true);
    assert.equal(both.githubUrl, '');
});

test('isParkedPage rejects stubs, parked titles and tiny pages', () => {
    assert.equal(isParkedPage('<html><body>redirect</body></html>'), true);
    assert.equal(isParkedPage('<html><title>  </title><body>' + 'x'.repeat(700) + '</body></html>'), true);
    assert.equal(
        isParkedPage('<html><title>bitmoor.com is for sale</title><body>' + 'x'.repeat(700) + '</body></html>'),
        true,
    );
    assert.equal(
        isParkedPage('<html><title>Sedo Domain Parking</title><body>' + 'x'.repeat(700) + '</body></html>'),
        true,
    );
    assert.equal(isParkedPage('<html><title>Lander</title><body>' + 'x'.repeat(700) + '</body></html>'), true);
    assert.equal(isParkedPage('<html><title>Real</title><body>x</body></html>'), true);

    const normal = '<html><head><title>Cobalt Films — Laboratoire couleur</title></head><body>' + 'content '.repeat(120) + '</body></html>';
    assert.equal(isParkedPage(normal), false);
});

test('repo name matching ignores case and non-alphanumerics', () => {
    assert.equal(
        scoreGithubRepo(
            { full_name: 'ilyamiskov/caps-pulse', homepage: null },
            { appName: 'Caps Pulse', bundleId: 'local.caps-pulse', domain: null, signer: '', copyright: '' },
        ),
        2,
    );
});

test('copyright-derived owner match scores +2 and picks ilyamiskov/caps-pulse', () => {
    assert.equal(
        scoreGithubRepo(
            { full_name: 'ilyamiskov/caps-pulse', homepage: null },
            {
                appName: 'Caps Pulse',
                bundleId: 'local.caps-pulse',
                domain: null,
                signer: '',
                copyright: '© 2026 Ilya Miskov. All rights reserved.',
            },
        ),
        4,
    );
    const picked = pickGithubRepo(
        [
            { full_name: 'ilyamiskov/caps-pulse', homepage: null, description: '' },
            { full_name: 'zubivan/caps-pulse', homepage: null, description: '' },
        ],
        {
            appName: 'Caps Pulse',
            bundleId: 'local.caps-pulse',
            domain: null,
            signer: '',
            copyright: '© 2026 Ilya Miskov. All rights reserved.',
        },
    );
    assert.equal(picked.ambiguous, false);
    assert.equal(picked.githubUrl, 'https://github.com/ilyamiskov/caps-pulse');

    const slash = pickGithubRepo(
        [{ full_name: 'toniforster/filmthing', homepage: null, description: '' }],
        {
            appName: 'Film Thing',
            bundleId: 'de.other.filmthing',
            domain: null,
            signer: '',
            copyright: 'Copyright © 2026 Toni Förster / All rights reserved',
        },
    );
    assert.equal(slash.ambiguous, false);
    assert.equal(slash.githubUrl, 'https://github.com/toniforster/filmthing');
});
