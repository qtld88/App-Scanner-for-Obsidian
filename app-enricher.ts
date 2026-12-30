import { exec } from 'child_process';
import { promisify } from 'util';
import {
    AppHints,
    domainCandidatesFromBundleId,
    emptyHints,
    githubFromFeedUrl,
    parseCodesign,
    parseInfoPlist,
    pickGithubRepo,
} from './app-hints';

const execAsync = promisify(exec);

const hintsCache = new Map<string, AppHints>();
let lastGithubCall = 0;

function hostOf(url: string): string {
    try {
        return new URL(url).hostname.toLowerCase();
    } catch {
        return '';
    }
}

async function headOk(url: string): Promise<boolean> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);
    try {
        const response = await fetch(url, { method: 'HEAD', signal: controller.signal });
        return response.ok;
    } catch {
        return false;
    } finally {
        clearTimeout(timeoutId);
    }
}

async function throttleGithub(): Promise<void> {
    const elapsed = Date.now() - lastGithubCall;
    const wait = 6500 - elapsed;
    if (wait > 0) {
        await new Promise(resolve => setTimeout(resolve, wait));
    }
    lastGithubCall = Date.now();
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
        const { stdout } = await execAsync(`plutil -convert json -o - "${app.path}/Contents/Info.plist"`);
        Object.assign(hints, parseInfoPlist(JSON.parse(stdout)));
    } catch {
        // Info.plist unreadable, keep empty defaults
    }

    try {
        const { stdout, stderr } = await execAsync(`codesign -dv --verbose=2 "${app.path}" 2>&1`);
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
            if (await headOk(candidate)) {
                website = candidate;
                break;
            }
        }
    }

    const domain = website ? hostOf(website) : hostOf(domainCandidatesFromBundleId(hints.bundleId)[0] ?? '');

    const query = encodeURIComponent(`"${app.name}" in:name`);
    const searchUrl = `https://api.github.com/search/repositories?q=${query}&per_page=10`;
    try {
        await throttleGithub();
        const response = await fetch(searchUrl, {
            headers: { Accept: 'application/vnd.github+json' },
        });
        if (!response.ok) {
            console.error(`GitHub search failed: HTTP ${response.status}`);
        } else {
            const json = await response.json();
            const items: any[] = Array.isArray(json?.items) ? json.items : [];
            if (items.length > 0) {
                const picked = pickGithubRepo(items, {
                    appName: app.name,
                    bundleId: hints.bundleId,
                    domain: domain || null,
                });
                if (!picked.ambiguous && picked.githubUrl) {
                    hints.githubUrl = picked.githubUrl;
                    hints.githubDescription = picked.description;
                    if (!website && picked.homepage) {
                        website = /^https?:\/\//i.test(picked.homepage)
                            ? picked.homepage
                            : `https://${picked.homepage}`;
                    }
                } else if (picked.ambiguous && !hints.githubUrl) {
                    hints.ambiguous = true;
                }
            }
        }
    } catch (error) {
        console.error('GitHub search failed:', error);
    }

    hints.website = website;
    hintsCache.set(app.path, { ...hints });
    return { ...hints };
}
