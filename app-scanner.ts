import { App, TFile, normalizePath } from 'obsidian';
import { exec } from 'child_process';
import { promisify } from 'util';
import * as path from 'path';

const execAsync = promisify(exec);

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

    async scanApplications(): Promise<Application[]> {
        try {
            const { stdout } = await execAsync(
                `find "${this.applicationsPath}" -maxdepth 2 \\( -type d -o -type l \\) -name "*.app" ! -path "*/Utilities/*" 2>/dev/null`
            );

            const apps: Application[] = [];
            const lines = stdout.trim().split('\n').filter(Boolean);

            for (const appPath of lines) {
                const appName = path.basename(appPath, '.app');
                
                if (this.shouldSkip(appName)) {
                    continue;
                }

                try {
                    const { stdout: typeCheck } = await execAsync(`test -L "${appPath}" && echo "link" || echo "dir"`);
                    const isSymlink = typeCheck.trim() === 'link';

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
        } catch (error) {
            console.error('Failed to scan applications:', error);
            return [];
        }
    }

    async extractIcon(appName: string, appPath: string, iconFolder: string): Promise<string | null> {
        const cleanName = appName.replace(/\s/g, '_').replace(/:/g, '');
        const iconFile = `${cleanName}_icon.png`;
        const iconPath = normalizePath(`${iconFolder}/${iconFile}`);

        // Ensure icon folder exists in vault
        const adapter = this.app.vault.adapter;
        const iconFolderPath = normalizePath(iconFolder);
        
        try {
            await adapter.exists(iconFolderPath).then(exists => {
                if (!exists) {
                    return adapter.mkdir(iconFolderPath);
                }
            });
        } catch (error) {
            console.error('Failed to create icon folder:', error);
            return null;
        }

        const vaultPath = (adapter as any).basePath;
        const fullIconPath = path.join(vaultPath, iconPath);

        try {
            // Try to find .icns file
            const { stdout: icnsFile } = await execAsync(
                `find "${appPath}/Contents/Resources" -name "*.icns" 2>/dev/null | head -1`
            );

            if (icnsFile.trim()) {
                await execAsync(
                    `sips -s format png "${icnsFile.trim()}" --out "${fullIconPath}" >/dev/null 2>&1`
                );
                return iconFile;
            }

            // Try to find .png file
            const { stdout: pngFile } = await execAsync(
                `find "${appPath}/Contents/Resources" -name "*.png" 2>/dev/null | head -1`
            );

            if (pngFile.trim()) {
                await execAsync(`cp "${pngFile.trim()}" "${fullIconPath}"`);
                return iconFile;
            }

            // Fallback to generic icon
            await execAsync(
                `sips -s format png -z 256 256 /System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericApplicationIcon.icns --out "${fullIconPath}" >/dev/null 2>&1`
            );
            return iconFile;
        } catch (error) {
            console.error(`Failed to extract icon for ${appName}:`, error);
            return null;
        }
    }

    normalizeAppName(name: string): string {
        return name
            .replace(/:/g, '')
            .toLowerCase()
            .replace(/[\s_.-]/g, '_')
            .replace(/^_+|_+$/g, '');
    }
}
