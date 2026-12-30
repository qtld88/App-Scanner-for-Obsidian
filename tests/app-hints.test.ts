import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildHintsContext,
    domainCandidatesFromBundleId,
    emptyHints,
    extractCanonicalUrl,
    extractPageSummary,
    githubFromFeedUrl,
    isLikelyAppWebsite,
    isLikelyBundleSite,
    isParkedPage,
    isSoftwareSite,
    parseCodesign,
    parseInfoPlist,
    parseItunesLookup,
    nameDomainCandidates,
    pageMentionsApp,
    parseSearchResults,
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
        CFBundleIconFile: 'AppIcon',
        SUFeedURL: 'https://stonerl.github.io/Thaw/appcast.xml',
    });
    assert.deepEqual(parsed, {
        bundleId: 'be.cobaltfilms.alphareplica',
        displayName: 'AlphaReplica',
        version: '1.2.3',
        copyright: '© Cobalt',
        category: 'productivity',
        iconFile: 'AppIcon',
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
        iconFile: '',
        feedUrl: '',
    });
    assert.deepEqual(parseInfoPlist(null), {
        bundleId: '',
        displayName: '',
        version: '',
        copyright: '',
        category: '',
        iconFile: '',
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
    assert.deepEqual(githubFromFeedUrl('https://raw.githubusercontent.com/ubersicht/ubersicht/master/appcast.xml'), {
        githubUrl: 'https://github.com/ubersicht/ubersicht',
        website: '',
    });
    assert.equal(githubFromFeedUrl('https://raw.githubusercontent.com/only-one-segment'), null);
    assert.equal(githubFromFeedUrl('https://cdn.jsdelivr.net/gh/owner/repo/appcast.xml'), null);

    const rawUbersicht = githubFromFeedUrl('https://raw.githubusercontent.com/felixhageloh/uebersicht/master/feed.xml');
    assert.deepEqual(rawUbersicht, {
        githubUrl: 'https://github.com/felixhageloh/uebersicht',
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
        websiteTitle: 'X app site',
        websiteDescription: 'X does things',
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
    assert.ok(lines.includes('Website title: X app site'));
    assert.ok(lines.includes('Website description: X does things'));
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

test('fork repos score 0 and are ignored by the picker', () => {
    const repo = { full_name: 'acme/Foo', homepage: 'https://foo.com', fork: true };
    assert.equal(
        scoreGithubRepo(repo, { appName: 'Foo', bundleId: 'com.acme.foo', domain: 'foo.com', signer: '', copyright: '' }),
        0,
    );
    const picked = pickGithubRepo(
        [
            { ...repo, stargazers_count: 9999, description: 'fork' },
            { full_name: 'other/Foo', fork: false, homepage: null, stargazers_count: 1, description: 'original' },
        ],
        { appName: 'Foo', bundleId: 'com.zzz.foo', domain: null, signer: '', copyright: '' },
    );
    assert.equal(picked.ambiguous, false);
    assert.equal(picked.githubUrl, 'https://github.com/other/Foo');
});

test('tie-break prefers more stars among equal scores and homepage presence', () => {
    const picked = pickGithubRepo(
        [
            { full_name: 'acme/Foo', fork: false, homepage: 'https://a.com', stargazers_count: 10, description: 'a' },
            { full_name: 'other/Foo', fork: false, homepage: 'https://b.com', stargazers_count: 500, description: 'b' },
        ],
        { appName: 'Foo', bundleId: 'com.zzz.foo', domain: null, signer: '', copyright: '' },
    );
    assert.equal(picked.ambiguous, false);
    assert.equal(picked.githubUrl, 'https://github.com/other/Foo');

    const frozen = pickGithubRepo(
        [
            { full_name: 'acme/Foo', fork: false, homepage: null, stargazers_count: 0, description: 'a' },
            { full_name: 'other/Foo', fork: false, homepage: null, stargazers_count: 0, description: 'b' },
        ],
        { appName: 'Foo', bundleId: 'com.zzz.foo', domain: null, signer: '', copyright: '' },
    );
    assert.equal(frozen.ambiguous, true);
});

test('nameDomainCandidates derives five domains from the normalized app name', () => {
    assert.deepEqual(nameDomainCandidates('Llama'), [
        'https://llama.com',
        'https://llama.org',
        'https://llama.app',
        'https://llama.io',
        'https://llama.dev',
    ]);
    assert.deepEqual(nameDomainCandidates('Caps Pulse!'), [
        'https://capspulse.com',
        'https://capspulse.org',
        'https://capspulse.app',
        'https://capspulse.io',
        'https://capspulse.dev',
    ]);
    assert.deepEqual(nameDomainCandidates('---'), []);
});

test('pageMentionsApp checks case-insensitive app name presence', () => {
    assert.equal(pageMentionsApp('<title>Llama · Your AI</title>', 'Llama'), true);
    assert.equal(pageMentionsApp('<body>Welcome to the LLAMA app</body>', 'Llama'), true);
    assert.equal(pageMentionsApp('<title>Unrelated</title>', 'Llama'), false);
    assert.equal(pageMentionsApp('', 'Llama'), false);
    assert.equal(pageMentionsApp('<title>Foo</title>', '   '), false);
});

test('parseSearchResults parses Bing result links and decodes redirects', () => {
    const encoded = 'a1' + Buffer.from('https://www.blender.org/').toString('base64url');
    const encoded2 = 'a1' + Buffer.from('https://example.org/llam').toString('base64url');
    const html = `
        <h2><a target="_blank" href="https://www.bing.com/ck/a?!&amp;&amp;u=${encoded}&amp;ntb=1">Blender <strong>official</strong></a></h2>
        <h2><a href="https://www.bing.com/ck/a?u=${encoded2}">Llama &amp; friends</a></h2>
        <h2><a href="https://docs.blender.org/manual">Docs</a></h2>
        <h2><a href="https://docs.blender.org/manual">Duplicate</a></h2>
    `;
    const results = parseSearchResults(html, 'bing');
    assert.equal(results.length, 3);
    assert.equal(results[0].url, 'https://www.blender.org/');
    assert.equal(results[0].title, 'Blender official');
    assert.equal(results[1].url, 'https://example.org/llam');
    assert.equal(results[1].title, 'Llama & friends');
    assert.equal(results[2].url, 'https://docs.blender.org/manual');
});

test('parseSearchResults caps results at five', () => {
    const links = Array.from({ length: 8 }, (_, i) => `<h2><a href="https://e${i}.com/">T${i}</a></h2>`).join('');
    const results = parseSearchResults(links, 'bing');
    assert.equal(results.length, 5);
    assert.equal(results[4].url, 'https://e4.com/');
});

test('isLikelyAppWebsite rejects same-name ecommerce sites', () => {
    const blenderShop = `<html><head><title>Blender</title></head><body><h1>Blender</h1><p>Add to cart</p><p>Free shipping</p><p>Kitchen appliances</p></body></html>`;
    assert.equal(isLikelyAppWebsite(blenderShop, 'Blender'), false);
    assert.equal(isSoftwareSite(blenderShop), false);

    const blenderOrg = `<html><head><title>Blender</title></head><body><h1>Blender</h1><p>Download Blender</p><p>Open Source 3D creation software</p></body></html>`;
    assert.equal(isLikelyAppWebsite(blenderOrg, 'Blender'), true);
    assert.equal(isSoftwareSite(blenderOrg), true);

    const llamaApp = `<html><head><title>Llama</title></head><body><p>Download for macOS</p></body></html>`;
    assert.equal(isLikelyAppWebsite(llamaApp, 'Llama'), true);
});

test('isLikelyAppWebsite rejects ecommerce pages even with software signals', () => {
    const mixed = `<html><head><title>Foo</title></head><body><p>Download</p><p>Add to cart</p><p>free shipping</p></body></html>`;
    assert.equal(isLikelyAppWebsite(mixed, 'Foo'), false);
    const mixedStrong = `<html><head><title>Foo</title></head><body><p>Download macOS software</p><p>Add to cart</p></body></html>`;
    assert.equal(isLikelyAppWebsite(mixedStrong, 'Foo'), false);
});

test('isLikelyAppWebsite requires the app name in the page title or meta description', () => {
    const bodyOnly = `<html><head><title>Home</title></head><body><p>Blender 3D software download</p></body></html>`;
    assert.equal(isLikelyAppWebsite(bodyOnly, 'Blender'), false);
    const titleOnly = `<html><head><title>Blender - 3D software</title></head><body><p>Download</p></body></html>`;
    assert.equal(isLikelyAppWebsite(titleOnly, 'Blender'), true);
});

test('real blender.com kitchen page is rejected and blender.org-like page accepted', () => {
    const blenderCom = `<html><head><title>Blender - All Things Blender, All In One Place</title>
        <meta name="description" content="The authority on kitchen blender appliance for the home or business, providing expert blender reviews to help consumers make the best buying decision." />
        <link rel="https://api.w.org/" href="https://blender.com/wp-json/" />
        </head><body><h1>Blender</h1><p>Add to cart</p><p>Free shipping</p>
        <script>var download = "Download image"; var li = "Share on Twitter";</script>
        <p>Kitchen recipes and cookware reviews</p></body></html>`;
    assert.equal(isLikelyAppWebsite(blenderCom, 'Blender'), false);
    assert.equal(isSoftwareSite(blenderCom), true);

    const blenderOrg = `<html><head><title>Blender - The Free and Open Source 3D Creation Software</title>
        <meta name="description" content="Blender is the free and open source 3D creation suite." />
        </head><body><p>Download Blender</p><p>macOS documentation and release notes</p></body></html>`;
    assert.equal(isLikelyAppWebsite(blenderOrg, 'Blender'), true);
});

test('isLikelyBundleSite allows minimal sites mentioning the org label but vetoes pure shops', () => {
    const cobalt = `<html><head><title>Cobalt Films</title></head><body><p>Laboratoire couleur</p></body></html>`;
    assert.equal(isLikelyBundleSite(cobalt, 'cobaltfilms'), true);
    assert.equal(isLikelyBundleSite(cobalt, 'otherorg'), false);

    const shop = `<html><head><title>Cobalt Films Shop</title></head><body><p>Add to cart</p><p>Kitchen cookware</p></body></html>`;
    assert.equal(isLikelyBundleSite(shop, 'cobaltfilms'), false);
    const shopWithSoftware = `<html><head><title>Cobalt Films</title></head><body><p>Add to cart</p><p>Download our macOS app</p></body></html>`;
    assert.equal(isLikelyBundleSite(shopWithSoftware, 'cobaltfilms'), true);
});

test('feed-host pages not mentioning the app are rejected by isLikelyAppWebsite', () => {
    const huggingFace = `<html><head><title>Hugging Face – The AI community building the future.</title>
        <meta name="description" content="We're on a journey to advance and democratize artificial intelligence." />
        </head><body><p>Download models · API · Documentation</p></body></html>`;
    assert.equal(isLikelyAppWebsite(huggingFace, 'Llama'), false);
    const projectPage = `<html><head><title>Thaw</title></head><body><p>Download for macOS · release notes</p></body></html>`;
    assert.equal(isLikelyAppWebsite(projectPage, 'Thaw'), true);
});

test('extractPageSummary reads title, meta description and og:description', () => {
    assert.deepEqual(
        extractPageSummary(
            '<html><head><title> Llama &amp; friends </title><meta name="description" content="Your AI on your computer"></head></html>',
        ),
        { title: 'Llama & friends', description: 'Your AI on your computer' },
    );
    assert.deepEqual(
        extractPageSummary(
            `<html><head><title>Blender</title><meta property="og:description" content="3D creation software"></head></html>`,
        ),
        { title: 'Blender', description: '3D creation software' },
    );
    assert.deepEqual(extractPageSummary('<html><body>no head</body></html>'), { title: '', description: '' });
    assert.deepEqual(extractPageSummary(''), { title: '', description: '' });
});

test('extractCanonicalUrl reads the canonical link and ignores missing or relative ones', () => {
    assert.equal(
        extractCanonicalUrl('<html><head><link rel="canonical" href="https://www.blender.org/" /></head></html>'),
        'https://www.blender.org/',
    );
    assert.equal(
        extractCanonicalUrl('<head><link href="https://example.com/page" rel="canonical"></head>'),
        'https://example.com/page',
    );
    assert.equal(extractCanonicalUrl('<head><link rel="canonical" href="/relative"></head>'), '');
    assert.equal(extractCanonicalUrl('<head></head>'), '');
});

test('buildHintsContext truncates long hint lines to 200 chars', () => {
    const hints = {
        ...emptyHints(),
        storeDescription: 'x'.repeat(500),
    };
    const context = buildHintsContext(hints);
    assert.equal(context.length <= 200, true);
});
