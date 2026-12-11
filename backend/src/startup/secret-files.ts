/**
 * Startup assertion for secret *files*.
 *
 * A Docker bind mount whose host path is missing silently becomes an empty directory at the mount
 * target. The API then dies on `EISDIR: illegal operation on a directory, read` from deep inside the key
 * loader, which names neither the path nor the cause. Standing the stack up from a worktree without
 * `deploy/secrets/` did exactly that. These helpers run before anything reads a key and refuse to boot
 * with a message that names the path, why it is a directory, and the command that fixes it.
 */
import { statSync } from "node:fs";

export class SecretFileError extends Error {
  readonly path: string;
  readonly fix: string;

  constructor(args: { path: string; detail: string; fix: string }) {
    super(`${args.detail} Fix: ${args.fix}`);
    this.name = "SecretFileError";
    this.path = args.path;
    this.fix = args.fix;
  }
}

/**
 * Fails unless `path` is a regular file. Symlinks are followed, so a symlinked key file is accepted;
 * a directory, FIFO or socket is not. `envVar` names the variable that pointed here, so an operator
 * knows which knob to turn when several secrets are configured the same way.
 */
export function assertRegularSecretFile(
  path: string,
  options: { envVar?: string; purpose: string; fix?: string },
): void {
  const via = options.envVar ? ` (${options.envVar})` : "";
  const fix =
    options.fix ??
    "create the host file this mounts (for the compose stack: sudo install -m 0400 -o 1000 -g 1000 ./secrets/sui.key deploy/secrets/sui.key) and restart the API";

  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "unknown";
    if (code === "ENOENT") {
      throw new SecretFileError({
        path,
        detail: `missing secret file ${path}${via}: it holds the ${options.purpose} and nothing can start without it.`,
        fix,
      });
    }
    throw new SecretFileError({
      path,
      detail: `cannot stat secret file ${path}${via} for the ${options.purpose}: ${code}.`,
      fix: `make ${path} a readable regular file (mode 0400) owned by the container user (uid 1000) and restart`,
    });
  }

  if (stat.isDirectory()) {
    throw new SecretFileError({
      path,
      detail: `${path}${via} is a directory, not a file, so the ${options.purpose} cannot be read. Docker creates an empty directory at a bind-mount target when the host path does not exist — an absent secret file, not a broken key.`,
      fix:
        options.fix ??
        "create the host file behind this mount (for the compose stack: sudo install -m 0400 -o 1000 -g 1000 ./secrets/sui.key deploy/secrets/sui.key), remove the empty directory inside the container with docker compose down, then start again",
    });
  }

  if (!stat.isFile()) {
    throw new SecretFileError({
      path,
      detail: `${path}${via} is not a regular file (mode ${stat.mode.toString(8)}) and cannot hold the ${options.purpose}.`,
      fix: `replace ${path} with a regular file (mode 0400, owner uid 1000) containing the ${options.purpose}`,
    });
  }
}
