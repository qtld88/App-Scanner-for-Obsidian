export interface AppHints {
    bundleId: string;
    displayName: string;
    version: string;
    copyright: string;
    category: string;
    signer: string;
    teamId: string;
    feedUrl: string;
    website: string | null;
    githubUrl: string | null;
    githubDescription: string;
    ambiguous: boolean;
    storeDescription: string;
    webSearchUsed: boolean;
}

export function emptyHints(): AppHints {
    return {
        bundleId: '',
        displayName: '',
        version: '',
        copyright: '',
        category: '',
        signer: '',
        teamId: '',
        feedUrl: '',
        website: null,
        githubUrl: null,
        githubDescription: '',
        ambiguous: false,
        storeDescription: '',
        webSearchUsed: false,
    };
}

function asString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

export function parseInfoPlist(json: any): Partial<AppHints> {
    const source = json && typeof json === 'object' ? json : {};
    const category = asString(source.LSApplicationCategoryType).replace(/^public\.app-category\./, '');
    return {
        bundleId: asString(source.CFBundleIdentifier),
        displayName: asString(source.CFBundleDisplayName) || asString(source.CFBundleName),
        version: asString(source.CFBundleShortVersionString),
        copyright: asString(source.NSHumanReadableCopyright),
        category,
        feedUrl: asString(source.SUFeedURL),
    };
}

export function parseCodesign(output: string): { signer: string; teamId: string } {
    const line = (output || '')
        .split('\n')
        .map(entry => entry.trim())
        .find(entry => entry.startsWith('Authority='));
    if (!line) {
        return { signer: '', teamId: '' };
    }

    let value = line.slice('Authority='.length).trim();
    const colonIndex = value.indexOf(':');
    if (colonIndex !== -1) {
        value = value.slice(colonIndex + 1).trim();
    }
    const match = value.match(/^(.*?)\s*\(([A-Z0-9]+)\)\s*$/);
    if (!match) {
        return { signer: value, teamId: '' };
    }
    return { signer: match[1].trim(), teamId: match[2] };
}

export function domainCandidatesFromBundleId(bundleId: string): string[] {
    const labels = (bundleId || '').split('.').map(label => label.trim()).filter(Boolean);
    if (labels.length < 3) {
        return [];
    }
    const domain = labels.slice(0, -1).reverse().join('.');
    return [`https://${domain}`, `https://www.${domain}`];
}

function hostOfUrl(url: string): string {
    try {
        return new URL(url).hostname.toLowerCase();
    } catch {
        return '';
    }
}

export function githubFromFeedUrl(feedUrl: string): { githubUrl: string; website: string } | null {
    if (!feedUrl) {
        return null;
    }
    let parsed: URL;
    try {
        parsed = new URL(feedUrl);
    } catch {
        return null;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
    }

    const host = parsed.hostname.toLowerCase();
    if (host.endsWith('.github.io')) {
        const owner = host.slice(0, -'.github.io'.length);
        const repo = parsed.pathname.split('/').filter(Boolean)[0] || '';
        if (!owner || !repo) {
            return { githubUrl: '', website: `https://${host}/` };
        }
        return {
            githubUrl: `https://github.com/${owner}/${repo}`,
            website: `https://${host}/${repo}/`,
        };
    }

    if (host === 'github.com' || host === 'www.github.com') {
        const segments = parsed.pathname.split('/').filter(Boolean);
        const owner = segments[0] || '';
        const repo = segments[1] || '';
        return {
            githubUrl: owner && repo ? `https://github.com/${owner}/${repo}` : '',
            website: '',
        };
    }

    return { githubUrl: '', website: `https://${host}` };
}

function normalizeToken(value: string): string {
    return (value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function bundleOrgSegment(bundleId: string): string {
    const labels = (bundleId || '').split('.').filter(Boolean);
    if (labels.length < 3) {
        return '';
    }
    return labels[labels.length - 2];
}

function normalizeHost(value: string | null | undefined): string {
    if (!value) {
        return '';
    }
    let host = hostOfUrl(value);
    if (!host && !/^[a-z]+:\/\//i.test(value)) {
        host = hostOfUrl(`https://${value}`);
    }
    return host.replace(/^www\./, '');
}

function lettersOnly(value: string): string {
    return (value || '').toLowerCase().replace(/[^a-z]/g, '');
}

function copyrightOwners(copyright: string): string[] {
    return (copyright || '')
        .split('/')
        .map(chunk => chunk
            .replace(/copyright/gi, '')
            .replace(/all rights reserved/gi, '')
            .toLowerCase()
            .replace(/[^a-z]/g, ''))
        .filter(chunk => chunk.length > 0);
}

export function scoreGithubRepo(
    repo: { full_name: string; homepage?: string | null; description?: string | null; fork?: boolean; stargazers_count?: number },
    hints: { appName: string; bundleId: string; domain: string | null; signer: string; copyright: string },
): number {
    if (repo.fork === true) {
        return 0;
    }
    const parts = (repo.full_name || '').split('/');
    const owner = parts[0] || '';
    const name = parts[1] || '';
    let score = 0;

    const org = bundleOrgSegment(hints.bundleId);
    if (org && owner && normalizeToken(org) === normalizeToken(owner)) {
        score += 2;
    }

    if (repo.homepage && hints.domain) {
        const homepageHost = normalizeHost(repo.homepage);
        const hintDomain = normalizeHost(hints.domain);
        if (homepageHost && hintDomain && homepageHost === hintDomain) {
            score += 2;
        }
    }

    if (name && hints.appName && normalizeToken(name) === normalizeToken(hints.appName)) {
        score += 2;
    }

    if (hints.signer && owner && normalizeToken(hints.signer) === normalizeToken(owner)) {
        score += 2;
    }

    if (owner && copyrightOwners(hints.copyright).indexOf(lettersOnly(owner)) !== -1) {
        score += 2;
    }

    return score;
}

export function pickGithubRepo(
    results: any[],
    hints: { appName: string; bundleId: string; domain: string | null; signer: string; copyright: string },
): { githubUrl: string; homepage: string; description: string; ambiguous: boolean } {
    const hasHomepage = (repo: any): boolean =>
        typeof repo.homepage === 'string' && repo.homepage.trim().length > 0;

    const scored = (Array.isArray(results) ? results : [])
        .filter(repo => repo && typeof repo.full_name === 'string' && repo.fork !== true)
        .map(repo => ({ repo, score: scoreGithubRepo(repo, hints) }))
        .sort((a, b) => b.score - a.score);

    if (scored.length === 0) {
        return { githubUrl: '', homepage: '', description: '', ambiguous: true };
    }

    const bestScore = scored[0].score;
    const top = scored.filter(entry => entry.score === bestScore);
    let contenders = top;

    if (contenders.length > 1) {
        const withHomepage = contenders.filter(entry => hasHomepage(entry.repo));
        if (withHomepage.length > 0) {
            contenders = withHomepage;
        }
    }

    if (contenders.length > 1) {
        const starsOf = (entry: { repo: any }): number =>
            typeof entry.repo.stargazers_count === 'number' ? entry.repo.stargazers_count : 0;
        const maxStars = Math.max(...contenders.map(starsOf));
        if (maxStars > 0) {
            contenders = contenders.filter(entry => starsOf(entry) === maxStars);
        }
    }

    const best = contenders[0];
    if (best.score < 2 || contenders.length > 1) {
        return { githubUrl: '', homepage: '', description: '', ambiguous: true };
    }

    return {
        githubUrl: `https://github.com/${best.repo.full_name}`,
        homepage: typeof best.repo.homepage === 'string' ? best.repo.homepage : '',
        description: typeof best.repo.description === 'string' ? best.repo.description : '',
        ambiguous: false,
    };
}

export function isParkedPage(html: string): boolean {
    const source = typeof html === 'string' ? html : '';
    if (source.length < 600) {
        return true;
    }
    const titleMatch = source.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';
    if (!title) {
        return true;
    }
    return /for sale|parked|domain parking|buy this domain|sedo|afternic|hugedomains|dan\.com|lander/i.test(title);
}

export function buildHintsContext(hints: AppHints): string {
    const lines: string[] = [];
    if (hints.bundleId) lines.push(`Bundle ID: ${hints.bundleId}`);
    if (hints.version) lines.push(`Version: ${hints.version}`);
    if (hints.copyright) lines.push(`Copyright: ${hints.copyright}`);
    if (hints.category) lines.push(`Category: ${hints.category}`);
    if (hints.signer) {
        lines.push(`Signed by: ${hints.signer}${hints.teamId ? ` (${hints.teamId})` : ''}`);
    }
    if (hints.feedUrl) lines.push(`Update feed: ${hints.feedUrl}`);
    if (hints.githubUrl) {
        const desc = hints.githubDescription ? ` — ${hints.githubDescription}` : '';
        lines.push(`GitHub: ${hints.githubUrl}${desc}`);
    }
    if (hints.website) lines.push(`Website: ${hints.website}`);
    if (hints.storeDescription) lines.push(`App Store description: ${hints.storeDescription}`);
    return lines.join('\n');
}

export function parseItunesLookup(json: any): { trackViewUrl: string; sellerUrl: string; description: string } | null {
    const first = json && Array.isArray(json.results) ? json.results[0] : null;
    if (!first || typeof first !== 'object') {
        return null;
    }
    return {
        trackViewUrl: asString(first.trackViewUrl),
        sellerUrl: asString(first.sellerUrl),
        description: asString(first.description),
    };
}

export function nameDomainCandidates(appName: string): string[] {
    const normalized = (appName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!normalized) {
        return [];
    }
    const tlds = ['com', 'org', 'app', 'io', 'dev'];
    const candidates: string[] = [];
    for (const tld of tlds) {
        candidates.push(`https://${normalized}.${tld}`);
    }
    return candidates;
}

export function pageMentionsApp(html: string, appName: string): boolean {
    const name = (appName || '').trim().toLowerCase();
    if (!name) {
        return false;
    }
    const source = (html || '').toLowerCase();
    if (source.includes(name)) {
        return true;
    }
    const compactName = name.replace(/[^a-z0-9]/g, '');
    if (!compactName) {
        return false;
    }
    return source.replace(/[^a-z0-9]/g, '').includes(compactName);
}

export interface SearchResult {
    url: string;
    title: string;
}

function decodeHtmlEntities(value: string): string {
    return value
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
}

function decodeBingResultUrl(href: string): string {
    const raw = decodeHtmlEntities(href);
    if (/^https?:\/\//i.test(raw) && !/bing\.com\/ck\/a/i.test(raw)) {
        return raw;
    }
    try {
        const parsed = new URL(raw, 'https://www.bing.com');
        const encoded = parsed.searchParams.get('u');
        if (encoded && encoded.startsWith('a1')) {
            let b64 = encoded.slice(2).replace(/-/g, '+').replace(/_/g, '/');
            while (b64.length % 4 !== 0) {
                b64 += '=';
            }
            const decoded = atob(b64);
            if (/^https?:\/\//i.test(decoded)) {
                return decoded;
            }
        }
    } catch {
        // keep raw href
    }
    return raw;
}

export function parseSearchResults(html: string, engine: string): SearchResult[] {
    const source = typeof html === 'string' ? html : '';
    const results: SearchResult[] = [];
    const seen = new Set<string>();
    const add = (url: string, title: string) => {
        if (!/^https?:\/\//i.test(url) || seen.has(url)) {
            return;
        }
        seen.add(url);
        results.push({ url, title });
    };

    if ((engine || '').toLowerCase() === 'bing') {
        const pattern = /<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>\s*<\/h2>/gi;
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(source)) !== null && results.length < 5) {
            const url = decodeBingResultUrl(match[1]);
            const title = decodeHtmlEntities(match[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
            add(url, title);
        }
    } else {
        const pattern = /<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(source)) !== null && results.length < 5) {
            const url = decodeHtmlEntities(match[1]);
            const title = decodeHtmlEntities(match[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
            add(url, title);
        }
    }

    return results.slice(0, 5);
}
