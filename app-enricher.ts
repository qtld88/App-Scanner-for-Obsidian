import { requestUrl } from 'obsidian';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
    AppHints,
    domainCandidatesFromBundleId,
    emptyHints,
    extractCanonicalUrl,
    extractPageSummary,
    githubFromFeedUrl,
    isLikelyAppWebsite,
    isLikelyBundleSite,
    isParkedPage,
    nameDomainCandidates,
    parseCodesign,
    parseSearchResults,
    bundleOrgSegment,
    parseInfoPlist,
    pickGithubRepo,
} from './app-hints';

const execFileAsync = promisify(execFile);

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

const hintsCache = new Map<string, AppHints>();
const pageCache = new Map<string, string | null>();
let lastGithubCall = 0;
let githubQueue: Promise<unknown> = Promise.resolve();

export function clearHintsCache(): void {
    hintsCache.clear();
    pageCache.clear();
}

function hostOf(url: string): string {
    try {
        return new URL(url).hostname.toLowerCase();
    } catch {
        return '';
    }
}

async function fetchPage(url: string, timeoutMs: number): Promise<string | null> {
    if (pageCache.has(url)) {
        return pageCache.get(url) ?? null;
    }
    const request = requestUrl({ url, method: 'GET', throw: false })
        .then(response => response.status === 200 ? (response.text ?? '') : null)
        .catch(() => null);
    let timeoutId: number | undefined;
    const timeout = new Promise<null>(resolve => {
        timeoutId = window.setTimeout(() => resolve(null), timeoutMs);
    });
    const result = await Promise.race([request, timeout]);
    if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
    }
    pageCache.set(url, result);
    return result;
}

function canonicalHostDiffers(url: string, html: string): boolean {
    const canonical = extractCanonicalUrl(html);
    if (!canonical) {
        return false;
    }
    try {
        const candidateUrl = new URL(url);
        const canonicalUrl = new URL(canonical);
        const candidateHost = candidateUrl.hostname.toLowerCase().replace(/^www\./, '');
        const canonicalHost = canonicalUrl.hostname.toLowerCase().replace(/^www\./, '');
        return !candidateHost || !canonicalHost || candidateHost !== canonicalHost;
    } catch {
        return true;
    }
}

async function probeBundleWebsite(url: string, orgLabel: string): Promise<boolean> {
    const html = await fetchPage(url, 3000);
    if (!html) {
        return false;
    }
    if (isParkedPage(html)) {
        return false;
    }
    if (canonicalHostDiffers(url, html)) {
        return false;
    }
    return isLikelyBundleSite(html, orgLabel);
}

async function probeNameWebsite(url: string, appName: string): Promise<string | null> {
    const html = await fetchPage(url, 3000);
    if (!html) {
        return null;
    }
    if (isParkedPage(html)) {
        return null;
    }
    if (!isLikelyAppWebsite(html, appName)) {
        return null;
    }
    if (canonicalHostDiffers(url, html)) {
        return null;
    }
    const canonical = extractCanonicalUrl(html);
    if (canonical) {
        try {
            const canonicalUrl = new URL(canonical);
            if (canonicalUrl.pathname === '/' && !canonicalUrl.search) {
                return canonicalUrl.origin;
            }
            return canonicalUrl.toString();
        } catch {
            // ignore malformed canonical URL
        }
    }
    return url;
}

export async function fetchWebsiteSummary(url: string): Promise<{ title: string; description: string }> {
    const html = await fetchPage(url, 5000);
    if (!html) {
        return { title: '', description: '' };
    }
    return extractPageSummary(html);
}

const IGNORED_SEARCH_DOMAINS = [
    'github.com',
    'facebook.com',
    'twitter.com',
    'x.com',
    'reddit.com',
    'linkedin.com',
    'wikipedia.org',
    'youtube.com',
    'apple.com',
    'macupdate.com',
    'softpedia.com',
    'alternativeto.net',
    'producthunt.com',
    'crunchbase.com',
    'duckduckgo.com',
    'bing.com',
    'mojeek.com',
    'startpage.com',
    'brave.com',
    'instagram.com',
    'tiktok.com',
    'pinterest.com',
    'medium.com',
    'stackoverflow.com',
    'sourceforge.net',
];

function isIgnoredSearchDomain(host: string): boolean {
    const clean = host.toLowerCase().replace(/^www\./, '');
    return IGNORED_SEARCH_DOMAINS.some(domain => clean === domain || clean.endsWith(`.${domain}`));
}

export async function searchWebsite(appName: string, signer: string): Promise<string | null> {
    try {
        const cleanSigner = (signer || '').trim();
        const query = cleanSigner
            ? `"${appName}" ${cleanSigner} app`
            : `"${appName}" macOS app`;
        const searchUrl = `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=en&cc=us`;
        const html = await fetchPage(searchUrl, 5000);
        if (!html) {
            return null;
        }
        const results = parseSearchResults(html, 'bing').slice(0, 5);
        const lowerName = appName.trim().toLowerCase();
        const normalizedName = lowerName.replace(/[^a-z0-9]/g, '');
        for (const result of results) {
            let host = '';
            let pathText = '';
            try {
                const parsed = new URL(result.url);
                host = parsed.hostname.toLowerCase().replace(/^www\./, '');
                pathText = decodeURIComponent(`${parsed.pathname}${parsed.search}`).toLowerCase();
            } catch {
                continue;
            }
            if (isIgnoredSearchDomain(host)) {
                continue;
            }
            const hostCompact = host.replace(/[^a-z0-9]/g, '');
            const domainMatches = normalizedName.length > 0 && hostCompact.includes(normalizedName);
            const titleText = result.title.toLowerCase();
            const haystack = `${pathText} ${titleText}`;
            const textMatches = (lowerName.length > 0 && haystack.includes(lowerName)) ||
                (normalizedName.length > 0 && haystack.replace(/[^a-z0-9]/g, '').includes(normalizedName));
            if (!domainMatches && !textMatches) {
                continue;
            }
            const verified = await probeNameWebsite(result.url, appName);
            if (verified) {
                return verified;
            }
        }
    } catch (error: unknown) {
        console.error('Web search failed:', errorMessage(error));
    }
    return null;
}

async function throttleGithub(): Promise<void> {
    const elapsed = Date.now() - lastGithubCall;
    const wait = 6500 - elapsed;
    if (wait > 0) {
        await new Promise(resolve => window.setTimeout(resolve, wait));
    }
    lastGithubCall = Date.now();
}

function runGithubSerialized<T>(task: () => Promise<T>): Promise<T> {
    const run = githubQueue.then(task, task);
    githubQueue = run.then(() => undefined, () => undefined);
    return run;
}

async function searchGithub(searchUrl: string, githubToken: string): Promise<{ ok: boolean; items: unknown[] }> {
    return runGithubSerialized(async () => {
        await throttleGithub();
        const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
        if (githubToken && githubToken.trim()) {
            headers.Authorization = `Bearer ${githubToken.trim()}`;
        }
        try {
            const request = requestUrl({ url: searchUrl, method: 'GET', headers, throw: false })
                .then(response => ({
                    status: response.status,
                    json: (response.status >= 200 && response.status < 300 ? response.json : null) as unknown,
                }))
                .catch(() => ({ status: 0, json: null as unknown }));
            let timeoutId: number | undefined;
            const timeout = new Promise<{ status: number; json: unknown }>(resolve => {
                timeoutId = window.setTimeout(() => resolve({ status: 0, json: null }), 3000);
            });
            const result = await Promise.race([request, timeout]);
            if (timeoutId !== undefined) {
                window.clearTimeout(timeoutId);
            }
            if (result.status < 200 || result.status >= 300) {
                console.error(`GitHub search failed: HTTP ${result.status}`);
                return { ok: false, items: [] };
            }
            const items = isRecord(result.json) && Array.isArray(result.json.items) ? result.json.items : [];
            return { ok: true, items };
        } catch (error: unknown) {
            console.error('GitHub search failed:', errorMessage(error));
            return { ok: false, items: [] };
        }
    });
}

function outputOf(error: unknown): string {
    if (!isRecord(error)) {
        return '\n';
    }
    const stdout = typeof error.stdout === 'string' ? error.stdout : '';
    const stderr = typeof error.stderr === 'string' ? error.stderr : '';
    return `${stdout}\n${stderr}`;
}

export async function collectAppHints(app: { name: string; path: string }, githubToken = ''): Promise<AppHints> {
    const cached = hintsCache.get(app.path);
    if (cached) {
        return { ...cached };
    }

    const hints = emptyHints();

    try {
        const { stdout } = await execFileAsync('plutil', [
            '-convert',
            'json',
            '-o',
            '-',
            `${app.path}/Contents/Info.plist`,
        ]);
        const plist: unknown = JSON.parse(stdout);
        Object.assign(hints, parseInfoPlist(plist));
    } catch {
        // Info.plist unreadable, keep empty defaults
    }

    try {
        const { stdout, stderr } = await execFileAsync('codesign', ['-dv', '--verbose=2', app.path]);
        Object.assign(hints, parseCodesign(`${stdout}\n${stderr}`));
    } catch (error: unknown) {
        Object.assign(hints, parseCodesign(outputOf(error)));
    }

    let website: string | null = null;
    if (hints.feedUrl) {
        const fromFeed = githubFromFeedUrl(hints.feedUrl);
        if (fromFeed) {
            if (fromFeed.githubUrl) {
                hints.githubUrl = fromFeed.githubUrl;
            }
            if (fromFeed.website) {
                const verified = await probeNameWebsite(fromFeed.website, app.name);
                if (verified) {
                    website = verified;
                }
            }
        }
    }

    if (!website) {
        const orgLabel = bundleOrgSegment(hints.bundleId);
        for (const candidate of domainCandidatesFromBundleId(hints.bundleId)) {
            if (await probeBundleWebsite(candidate, orgLabel)) {
                website = candidate;
                break;
            }
        }
    }

    if (!website) {
        for (const candidate of nameDomainCandidates(app.name)) {
            const accepted = await probeNameWebsite(candidate, app.name);
            if (accepted) {
                website = accepted;
                break;
            }
        }
    }

    const domain = website ? hostOf(website) : hostOf(domainCandidatesFromBundleId(hints.bundleId)[0] ?? '');

    let githubSucceeded = true;
    if (!website) {
        const query = encodeURIComponent(`"${app.name}" in:name fork:false`);
        const searchUrl = `https://api.github.com/search/repositories?q=${query}&per_page=10`;
        const search = await searchGithub(searchUrl, githubToken);
        githubSucceeded = search.ok;

        if (search.ok && search.items.length > 0) {
            const picked = pickGithubRepo(search.items, {
                appName: app.name,
                bundleId: hints.bundleId,
                domain: domain || null,
                signer: hints.signer,
                copyright: hints.copyright,
            });
            if (!picked.ambiguous && picked.githubUrl) {
                hints.githubUrl = picked.githubUrl;
                hints.githubDescription = picked.description;
                if (picked.homepage) {
                    const homepageUrl = /^https?:\/\//i.test(picked.homepage)
                        ? picked.homepage
                        : `https://${picked.homepage}`;
                    const verified = await probeNameWebsite(homepageUrl, app.name);
                    if (verified) {
                        website = verified;
                    }
                } else {
                    website = picked.githubUrl;
                }
            } else if (picked.ambiguous && !hints.githubUrl) {
                hints.ambiguous = true;
            }
        }
    }

    hints.website = website;
    if (githubSucceeded) {
        hintsCache.set(app.path, { ...hints });
    }
    return { ...hints };
}
