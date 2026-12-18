import { spawn } from "node:child_process";

export interface RunCommandOptions {
  cwd?: string;
  timeoutMs?: number;
  onStdout?: (line: string) => void;
  onStderr?: (line: string) => void;
}

export interface RunCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export function runCommand(
  command: string,
  args: string[],
  opts: RunCommandOptions = {}
): Promise<RunCommandResult> {
    return new Promise((resolve, reject) => {
    // 1. Spawn the child process:
        const child = spawn(command, args, { cwd: opts.cwd, shell: false });

    let stdout = "";
    let stderr = "";
    
    child.stdout.on("data", (chunk) => {
      const str = chunk.toString();
      stdout += str;
      opts.onStdout?.(str);
    });

    child.stderr.on("data", (chunk) => {
      const str = chunk.toString();
      stderr += str;
      opts.onStderr?.(str);
    });

    let timeout: NodeJS.Timeout;
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      fn();
    };

    if(opts.timeoutMs){
        timeout = setTimeout(() => {
            child.kill("SIGKILL");
            finish(()=> reject(new Error(`Command "${command} ${args.join(" ")}" timed out after ${opts.timeoutMs}ms`)))
        }, opts.timeoutMs);

    }

    child.on("error", (err) => {
        finish(() =>
        reject(new Error(`Failed to start command "${command} ${args.join(" ")}": ${err.message}`))
      )
    });

    child.on("close",(code)=>{
        finish(() => {
        if (code === 0) {
          resolve({ exitCode: 0, stdout, stderr });
        } else {
          reject(
            new Error(
              `Command "${command} ${args.join(" ")}" exited with code ${code}: ${stderr || stdout}`
            )
          );
        }
      });
    })
  });
}
