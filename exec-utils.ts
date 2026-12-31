import { exec, execFile } from 'child_process';

export interface ExecResult {
    stdout: string;
    stderr: string;
}

function toFailure(error: Error, result: ExecResult): Error & ExecResult {
    return Object.assign(new Error(error.message), result);
}

export function runCommand(file: string, args: string[]): Promise<ExecResult> {
    return new Promise((resolve, reject) => {
        execFile(file, args, { encoding: 'utf8' }, (error, stdout, stderr) => {
            const result: ExecResult = { stdout, stderr };
            if (error) {
                reject(toFailure(error, result));
                return;
            }
            resolve(result);
        });
    });
}

export function runShell(command: string): Promise<ExecResult> {
    return new Promise((resolve, reject) => {
        exec(command, { encoding: 'utf8' }, (error, stdout, stderr) => {
            const result: ExecResult = { stdout, stderr };
            if (error) {
                reject(toFailure(error, result));
                return;
            }
            resolve(result);
        });
    });
}
