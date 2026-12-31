import { App, normalizePath } from 'obsidian';
import { execFile } from 'child_process';
import { promisify } from 'util';
import * as path from 'path';
import * as fs from 'fs';
import { cleanAppName, normalizeAppName as normalizeAppNamePure } from './path-utils';

const execFileAsync = promisify(execFile);

export interface Application {
    name: string;
    path: string;
    isSymlink: boolean;
}

export class AppScanner {
    private app: App;
    private applicationsPath: string;
    private blacklist: string[];

    constructor(app: App, applicationsPath: string, blacklist: string[]) {
        this.app = app;
        this.applicationsPath = applicationsPath;
        this.blacklist = blacklist;
    }

    private shouldSkip(appName: string): boolean {
        const lowerName = appName.toLowerCase();
        return this.blacklist.some(term => 
            lowerName.includes(term.toLowerCase())
        );
    }

    private async ensureFolder(folder: string): Promise<void> {
        const normalized = normalizePath(folder);
        if (!normalized) {
            return;
        }
        const adapter = this.app.vault.adapter;
        const parts = normalized.split('/').filter(Boolean);
        let current = '';
        for (const part of parts) {
            current = current ? `${current}/${part}` : part;
            if (await adapter.exists(current)) {
                continue;
            }
            try {
                await adapter.mkdir(current);
            } catch (error: unknown) {
                if (!(await adapter.exists(current))) {
                    throw error;
                }
            }
        }
    }

    async scanApplications(): Promise<Application[]> {
        try {
            const { stdout } = await execFileAsync('find', [
                this.applicationsPath,
                '-maxdepth',
                '2',
                '(',
                '-type',
                'd',
                '-o',
                '-type',
                'l',
                ')',
                '-name',
                '*.app',
                '!',
                '-path',
                '*/Utilities/*',
            ]);

            const apps: Application[] = [];
            const lines = stdout.trim().split('\n').filter(Boolean);

            for (const appPath of lines) {
                const appName = path.basename(appPath, '.app');
                
                if (this.shouldSkip(appName)) {
                    continue;
                }

                try {
                    const stats = await fs.promises.lstat(appPath);
                    const isSymlink = stats.isSymbolicLink();

                    apps.push({
                        name: appName,
                        path: appPath,
                        isSymlink: isSymlink
                    });
                } catch {
                    continue;
                }
            }

            return apps;
        } catch (error: unknown) {
            console.error('Failed to scan applications:', error);
            return [];
        }
    }

    async extractIcon(appName: string, appPath: string, iconFolder: string, preferredIconFile = ''): Promise<string | null> {
        const cleanName = cleanAppName(appName);
        const iconFile = `${cleanName}_icon.png`;
        const iconPath = normalizePath(`${iconFolder}/${iconFile}`);

        // Ensure icon folder exists in vault (recursive)
        const adapter = this.app.vault.adapter;
        try {
            await this.ensureFolder(iconFolder);
        } catch (error: unknown) {
            console.error('Failed to create icon folder:', error);
            return null;
        }

        const basePath = (adapter as unknown as { basePath?: unknown }).basePath;
        const vaultPath = typeof basePath === 'string' ? basePath : '';
        const fullIconPath = path.join(vaultPath, iconPath);

        try {
            if (preferredIconFile) {
                const preferredName = preferredIconFile.endsWith('.icns')
                    ? preferredIconFile
                    : `${preferredIconFile}.icns`;
                const preferredPath = path.join(appPath, 'Contents', 'Resources', preferredName);
                if (fs.existsSync(preferredPath)) {
                    await execFileAsync('sips', ['-s', 'format', 'png', preferredPath, '--out', fullIconPath]);
                    return iconFile;
                }
            }

            // Try to find .icns file
            const { stdout: icnsOut } = await execFileAsync('find', [
                `${appPath}/Contents/Resources`,
                '-name',
                '*.icns',
            ]);
            const icnsFile = icnsOut.split('\n').map(line => line.trim()).filter(Boolean)[0] || '';

            if (icnsFile) {
                await execFileAsync('sips', ['-s', 'format', 'png', icnsFile, '--out', fullIconPath]);
                return iconFile;
            }

            // Try to find .png file
            const { stdout: pngOut } = await execFileAsync('find', [
                `${appPath}/Contents/Resources`,
                '-name',
                '*.png',
            ]);
            const pngFile = pngOut.split('\n').map(line => line.trim()).filter(Boolean)[0] || '';

            if (pngFile) {
                await execFileAsync('cp', [pngFile, fullIconPath]);
                return iconFile;
            }

            // Fallback to generic icon
            await execFileAsync('sips', [
                '-s',
                'format',
                'png',
                '-z',
                '256',
                '256',
                '/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericApplicationIcon.icns',
                '--out',
                fullIconPath,
            ]);
            return iconFile;
        } catch (error: unknown) {
            console.error(`Failed to extract icon for ${appName}:`, error);
            return null;
        }
    }

    normalizeAppName(name: string): string {
        return normalizeAppNamePure(name);
    }
}
