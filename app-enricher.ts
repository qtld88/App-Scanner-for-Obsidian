import { requestUrl } from 'obsidian';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
    AppHints,
    domainCandidatesFromBundleId,
    emptyHints,
    githubFromFeedUrl,
    isParkedPage,
    parseCodesign,
    parseInfoPlist,
    pickGithubRepo,
} from './app-hints';

const execFileAsync = promisify(execFile);

const hintsCache = new Map<string, AppHints>();
let lastGithubCall = 0;
let githubQueue: Promise<unknown> = Promise.resolve();

function hostOf(url: string): string {
    try {
        return new URL(url).hostname.toLowerCase();
    } catch {
        return '';
    }
}

async function probeWebsite(url: string): Promise<boolean> {
    const request = requestUrl({ url, method: 'GET', throw: false })
        .then(response => response.status === 200 && !isParkedPage(response.text))
        .catch(() => false);
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>(resolve => {
        timeoutId = setTimeout(() => resolve(false), 3000);
    });
    const result = await Promise.race([request, timeout]);
    if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
    }
    return result;
}

async function throttleGithub(): Promise<void> {
    const elapsed = Date.now() - lastGithubCall;
    const wait = 6500 - elapsed;
    if (wait > 0) {
        await new Promise(resolve => setTimeout(resolve, wait));
    }
    lastGithubCall = Date.now();
}

function runGithubSerialized<T>(task: () => Promise<T>): Promise<T> {
    const run = githubQueue.then(task, task);
    githubQueue = run.then(() => undefined, () => undefined);
    return run;
}

async function searchGithub(searchUrl: string): Promise<{ ok: boolean; items: any[] }> {
    return runGithubSerialized(async () => {
        await throttleGithub();
        try {
            const response = await fetch(searchUrl, {
                headers: { Accept: 'application/vnd.github+json' },
            });
            if (!response.ok) {
                console.error(`GitHub search failed: HTTP ${response.status}`);
                return { ok: false, items: [] };
            }
            const json = await response.json();
            return { ok: true, items: Array.isArray(json?.items) ? json.items : [] };
        } catch (error) {
            console.error('GitHub search failed:', error);
            return { ok: false, items: [] };
        }
    });
}

function outputOf(error: any): string {
    return `${error?.stdout ?? ''}\n${error?.stderr ?? ''}`;
}

export async function collectAppHints(app: { name: string; path: string }): Promise<AppHints> {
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
        Object.assign(hints, parseInfoPlist(JSON.parse(stdout)));
    } catch {
        // Info.plist unreadable, keep empty defaults
    }

    try {
        const { stdout, stderr } = await execFileAsync('codesign', ['-dv', '--verbose=2', app.path]);
        Object.assign(hints, parseCodesign(`${stdout}\n${stderr}`));
    } catch (error) {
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
                website = fromFeed.website;
            }
        }
    }

    if (!website) {
        for (const candidate of domainCandidatesFromBundleId(hints.bundleId)) {
            if (await probeWebsite(candidate)) {
                website = candidate;
                break;
            }
        }
    }

    const domain = website ? hostOf(website) : hostOf(domainCandidatesFromBundleId(hints.bundleId)[0] ?? '');

    const query = encodeURIComponent(`"${app.name}" in:name`);
    const searchUrl = `https://api.github.com/search/repositories?q=${query}&per_page=10`;
    const search = await searchGithub(searchUrl);
    let githubSucceeded = search.ok;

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
            if (!website) {
                if (picked.homepage) {
                    website = /^https?:\/\//i.test(picked.homepage)
                        ? picked.homepage
                        : `https://${picked.homepage}`;
                } else {
                    website = picked.githubUrl;
                }
            }
        } else if (picked.ambiguous && !hints.githubUrl) {
            hints.ambiguous = true;
        }
    }

    hints.website = website;
    if (githubSucceeded) {
        hintsCache.set(app.path, { ...hints });
    }
    return { ...hints };
}
