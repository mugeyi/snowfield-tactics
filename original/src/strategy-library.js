import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile
} from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { BUILT_IN_STRATEGIES } from "../agents/strategies/index.mjs";

const MAX_STRATEGY_BYTES = 512 * 1024;
const BUILTIN_KEYS = {
  defensive: "defensive",
  aggressive: "aggressive",
  evasive: "evasive",
  apex: "apex",
  advanced: "advanced-squad-commander",
  "defensive-v2": "defensive-v2",
  "aggressive-v2": "aggressive-v2",
  "evasive-v2": "evasive-v2",
  "apex-v2": "apex-v2",
  "adaptive-v2": "adaptive-v2"
};

export class StrategyLibraryError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "StrategyLibraryError";
    this.code = code;
    this.status = status;
  }
}

export class StrategyLibrary {
  constructor({
    root,
    directory = join(root, "agent-data", "strategies"),
    nodeExecutable = process.execPath
  }) {
    this.root = root;
    this.directory = directory;
    this.indexPath = join(directory, "strategies.json");
    this.nodeExecutable = nodeExecutable;
    this.custom = [];
  }

  async initialize() {
    await mkdir(this.directory, { recursive: true });
    try {
      const payload = JSON.parse(await readFile(this.indexPath, "utf8"));
      this.custom = Array.isArray(payload.strategies) ? payload.strategies : [];
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      this.custom = [];
      await this.persist();
    }
    return this;
  }

  builtins() {
    return Object.entries(BUILTIN_KEYS).map(([key, id]) => {
      const strategy = BUILT_IN_STRATEGIES[key];
      return {
        id: `builtin-${id}`,
        strategyKey: key,
        name: strategy.meta?.name || id,
        fileName: `${key}.mjs`,
        version: strategy.meta?.version || "1.0.0",
        protocolVersion: Number(strategy.meta?.protocolVersion || 1),
        uploadedAt: null,
        size: null,
        builtin: true,
        canStart: true,
        description: strategy.meta?.description || ""
      };
    });
  }

  list() {
    return [...this.builtins(), ...this.custom.map((entry) => ({ ...entry }))];
  }

  get(id) {
    const builtin = this.builtins().find((entry) => entry.id === id);
    if (builtin) return builtin;
    return this.custom.find((entry) => entry.id === id) || null;
  }

  launchDescriptor(id) {
    const strategy = this.get(id);
    if (!strategy) {
      throw new StrategyLibraryError("STRATEGY_NOT_FOUND", "Strategy does not exist", 404);
    }
    if (strategy.builtin) {
      return {
        ...strategy,
        launchType: "builtin",
        strategyKey: strategy.strategyKey
      };
    }
    return {
      ...strategy,
      launchType: "module",
      absolutePath: this.resolveStorage(strategy)
    };
  }

  async upload({ fileName, content, protocolVersion = 1 }) {
    const requestedProtocol = this.validateProtocolVersion(protocolVersion);
    const validated = await this.validate(fileName, content);
    const id = `custom-${randomUUID()}`;
    const storageName = `${id}.mjs`;
    const finalPath = join(this.directory, storageName);
    await writeFile(finalPath, content, { encoding: "utf8", mode: 0o600 });
    const entry = {
      id,
      name: validated.name,
      fileName: validated.fileName,
      storageName,
      version: validated.version,
      protocolVersion: requestedProtocol,
      uploadedAt: new Date().toISOString(),
      size: Buffer.byteLength(content),
      builtin: false,
      canStart: true,
      description: validated.description || ""
    };
    this.custom.push(entry);
    await this.persist();
    return { ...entry };
  }

  async replace(id, { fileName, content, protocolVersion }) {
    const index = this.custom.findIndex((entry) => entry.id === id);
    if (index < 0) {
      throw new StrategyLibraryError(
        "BUILTIN_OR_UNKNOWN_STRATEGY",
        "Only custom strategies can be replaced",
        400
      );
    }
    const entry = this.custom[index];
    const requestedProtocol = protocolVersion === undefined
      ? Number(entry.protocolVersion || 1)
      : this.validateProtocolVersion(protocolVersion);
    const validated = await this.validate(fileName, content);
    await writeFile(this.resolveStorage(entry), content, {
      encoding: "utf8",
      mode: 0o600
    });
    this.custom[index] = {
      ...entry,
      name: validated.name,
      fileName: validated.fileName,
      version: validated.version,
      protocolVersion: requestedProtocol,
      uploadedAt: new Date().toISOString(),
      size: Buffer.byteLength(content),
      description: validated.description || ""
    };
    await this.persist();
    return { ...this.custom[index] };
  }

  async delete(id) {
    const index = this.custom.findIndex((entry) => entry.id === id);
    if (index < 0) {
      throw new StrategyLibraryError(
        "BUILTIN_OR_UNKNOWN_STRATEGY",
        "Only custom strategies can be deleted",
        400
      );
    }
    const [entry] = this.custom.splice(index, 1);
    try {
      await unlink(this.resolveStorage(entry));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await this.persist();
    return true;
  }

  async validate(fileName, content) {
    if (typeof content !== "string" || content.length === 0) {
      throw new StrategyLibraryError("EMPTY_STRATEGY", "Strategy file is empty");
    }
    if (Buffer.byteLength(content) > MAX_STRATEGY_BYTES) {
      throw new StrategyLibraryError(
        "STRATEGY_TOO_LARGE",
        "Strategy file exceeds 512 KB"
      );
    }
    const safeFileName = basename(String(fileName || "strategy.mjs"));
    if (extname(safeFileName).toLowerCase() !== ".mjs") {
      throw new StrategyLibraryError(
        "INVALID_STRATEGY_EXTENSION",
        "Only .mjs strategy files are accepted"
      );
    }
    if (!/\bexport\b/.test(content) || !/\bdecide\b/.test(content)) {
      throw new StrategyLibraryError(
        "INVALID_STRATEGY_MODULE",
        "Strategy must export a decide function"
      );
    }
    const temporaryName = `.upload-${randomUUID()}.mjs`;
    const temporaryPath = join(this.directory, temporaryName);
    await writeFile(temporaryPath, content, { encoding: "utf8", mode: 0o600 });
    try {
      await this.syntaxCheck(temporaryPath);
    } finally {
      await unlink(temporaryPath).catch(() => {});
    }
    const nameMatch = content.match(/\bname\s*:\s*["'`]([^"'`]{1,80})["'`]/);
    const versionMatch = content.match(/\bversion\s*:\s*["'`]([^"'`]{1,30})["'`]/);
    const descriptionMatch = content.match(/\bdescription\s*:\s*["'`]([^"'`]{1,160})["'`]/);
    return {
      fileName: safeFileName,
      name: nameMatch?.[1] || safeFileName.replace(/\.mjs$/i, ""),
      version: versionMatch?.[1] || "unknown",
      description: descriptionMatch?.[1] || ""
    };
  }

  validateProtocolVersion(value) {
    const protocolVersion = Number(value ?? 1);
    if (![1, 2].includes(protocolVersion)) {
      throw new StrategyLibraryError(
        "INVALID_PROTOCOL_VERSION",
        "strategy protocolVersion must be 1 or 2"
      );
    }
    return protocolVersion;
  }

  syntaxCheck(path) {
    return new Promise((resolveCheck, reject) => {
      const child = spawn(this.nodeExecutable, ["--check", path], {
        cwd: this.root,
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"]
      });
      let errorOutput = "";
      child.stderr.on("data", (chunk) => {
        errorOutput += chunk.toString();
      });
      child.once("error", reject);
      child.once("exit", (code) => {
        if (code === 0) resolveCheck();
        else reject(new StrategyLibraryError(
          "STRATEGY_SYNTAX_ERROR",
          errorOutput.trim().slice(0, 500) || "Strategy syntax check failed"
        ));
      });
    });
  }

  resolveStorage(entry) {
    const storageName = String(entry?.storageName || "");
    if (
      !storageName ||
      basename(storageName) !== storageName ||
      extname(storageName).toLowerCase() !== ".mjs"
    ) {
      throw new StrategyLibraryError(
        "INVALID_STRATEGY_PATH",
        "Strategy storage metadata is invalid"
      );
    }
    const directory = resolve(this.directory);
    const absolutePath = resolve(directory, storageName);
    if (!absolutePath.startsWith(`${directory}${process.platform === "win32" ? "\\" : "/"}`)) {
      throw new StrategyLibraryError("INVALID_STRATEGY_PATH", "Unsafe strategy path");
    }
    return absolutePath;
  }

  async persist() {
    const temporaryPath = `${this.indexPath}.tmp`;
    await writeFile(
      temporaryPath,
      `${JSON.stringify({ strategies: this.custom }, null, 2)}\n`,
      "utf8"
    );
    await rename(temporaryPath, this.indexPath);
  }
}

export { MAX_STRATEGY_BYTES };
