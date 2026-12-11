import {
  closeSync,
  mkdirSync,
  openSync,
  writeFileSync,
  writeSync
} from "node:fs";
import { dirname } from "node:path";

export const MATCH_EVENT_WRITER_VERSION = "snowfield-match-event-writer-v1";

function streamMetrics() {
  return {
    eventsReceived: 0,
    eventsWritten: 0,
    bytesBuffered: 0,
    bytesWritten: 0,
    peakBufferedEvents: 0,
    peakBufferedBytes: 0,
    flushCount: 0,
    batchCount: 0,
    serializationMs: 0,
    writeMs: 0,
    openCount: 0,
    closeCount: 0
  };
}

export class MatchEventWriter {
  constructor({
    streams = {},
    aggregator = null,
    maxEventsPerBatch = 64,
    maxBytesPerBatch = 64 * 1024,
    resetFiles = false
  } = {}) {
    if (!Number.isInteger(maxEventsPerBatch) || maxEventsPerBatch <= 0) {
      throw new Error("maxEventsPerBatch must be a positive integer");
    }
    if (!Number.isFinite(maxBytesPerBatch) || maxBytesPerBatch <= 0) {
      throw new Error("maxBytesPerBatch must be positive");
    }
    this.version = MATCH_EVENT_WRITER_VERSION;
    this.aggregator = aggregator;
    this.maxEventsPerBatch = maxEventsPerBatch;
    this.maxBytesPerBatch = maxBytesPerBatch;
    this._streams = Object.fromEntries(Object.entries(streams).map(([name, path]) => [
      name,
      {
        path,
        fd: null,
        buffer: [],
        bufferBytes: 0,
        metrics: streamMetrics()
      }
    ]));
    this._startedAt = performance.now();
    this._finished = false;
    this._error = null;
    for (const stream of Object.values(this._streams)) {
      mkdirSync(dirname(stream.path), { recursive: true });
      if (resetFiles) writeFileSync(stream.path, "", "utf8");
    }
  }

  sink(name) {
    const writer = this;
    const sink = (event) => writer.append(name, event);
    sink.flush = () => writer.flush(name);
    sink.metrics = () => ({ ...writer._streams[name].metrics });
    return sink;
  }

  append(name, event) {
    if (this._finished) throw new Error("event writer already finished");
    const stream = this._streams[name];
    if (!stream) throw new Error(`Unknown event stream: ${name}`);
    if (this._error) throw this._error;
    const sequence = event?.eventSequence;
    const accepted = this.aggregator?.add(name, event) ?? true;
    if (!accepted) return false;
    stream.metrics.eventsReceived += 1;
    const started = performance.now();
    const line = `${JSON.stringify(event)}\n`;
    stream.metrics.serializationMs += performance.now() - started;
    const bytes = Buffer.byteLength(line, "utf8");
    stream.buffer.push(line);
    stream.bufferBytes += bytes;
    stream.metrics.bytesBuffered += bytes;
    stream.metrics.peakBufferedEvents = Math.max(
      stream.metrics.peakBufferedEvents,
      stream.buffer.length
    );
    stream.metrics.peakBufferedBytes = Math.max(
      stream.metrics.peakBufferedBytes,
      stream.bufferBytes
    );
    if (
      stream.buffer.length >= this.maxEventsPerBatch ||
      stream.bufferBytes >= this.maxBytesPerBatch
    ) {
      this.flush(name);
    }
    return true;
  }

  _open(stream) {
    if (stream.fd !== null) return;
    stream.fd = openSync(stream.path, "a");
    stream.metrics.openCount += 1;
  }

  _writeAll(fd, buffer) {
    let offset = 0;
    while (offset < buffer.length) {
      offset += writeSync(fd, buffer, offset, buffer.length - offset);
    }
  }

  flush(name) {
    const stream = this._streams[name];
    if (!stream) throw new Error(`Unknown event stream: ${name}`);
    if (stream.buffer.length === 0) return;
    const payload = stream.buffer.join("");
    try {
      this._open(stream);
      const started = performance.now();
      const buffer = Buffer.from(payload, "utf8");
      this._writeAll(stream.fd, buffer);
      stream.metrics.writeMs += performance.now() - started;
      stream.metrics.bytesWritten += buffer.length;
      stream.metrics.eventsWritten += stream.buffer.length;
      stream.metrics.flushCount += 1;
      stream.metrics.batchCount += 1;
      stream.buffer = [];
      stream.bufferBytes = 0;
    } catch (error) {
      this._error = error;
      throw error;
    }
  }

  flushAll() {
    for (const name of Object.keys(this._streams)) this.flush(name);
  }

  finish() {
    if (this._finished) return this.metrics();
    this.flushAll();
    for (const stream of Object.values(this._streams)) {
      if (stream.fd === null) continue;
      closeSync(stream.fd);
      stream.fd = null;
      stream.metrics.closeCount += 1;
    }
    this._finished = true;
    return this.metrics();
  }

  abort({ flush = true } = {}) {
    if (this._finished) return this.metrics();
    try {
      if (flush) this.flushAll();
    } finally {
      for (const stream of Object.values(this._streams)) {
        if (stream.fd !== null) {
          closeSync(stream.fd);
          stream.fd = null;
          stream.metrics.closeCount += 1;
        }
      }
      this._finished = true;
    }
    return this.metrics();
  }

  metrics() {
    return {
      version: this.version,
      maxEventsPerBatch: this.maxEventsPerBatch,
      maxBytesPerBatch: this.maxBytesPerBatch,
      totalRuntimeMs: Number((performance.now() - this._startedAt).toFixed(3)),
      streams: Object.fromEntries(Object.entries(this._streams).map(([name, stream]) => [
        name,
        { ...stream.metrics }
      ])),
      aggregator: this.aggregator?.summary?.() || null
    };
  }
}
