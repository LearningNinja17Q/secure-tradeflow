// Minimal structured logger. Emits single-line JSON so logs stay grep-able and
// ingestible by log pipelines. A small redaction pass keeps secrets and tokens
// out of the output.

const REDACT_KEYS = /(secret|token|password|pass|apikey|api_key|authorization)/i;

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = REDACT_KEYS.test(k) ? '[redacted]' : redact(v);
    }
    return out;
  }
  return value;
}

function emit(level, message, meta) {
  const line = {
    level,
    time: new Date().toISOString(),
    message,
    ...(meta ? redact(meta) : {}),
  };
  const stream = level === 'error' ? process.stderr : process.stdout;
  stream.write(`${JSON.stringify(line)}\n`);
}

export const logger = {
  info: (message, meta) => emit('info', message, meta),
  warn: (message, meta) => emit('warn', message, meta),
  error: (message, meta) => emit('error', message, meta),
  debug: (message, meta) => {
    if (process.env.LOG_LEVEL === 'debug') emit('debug', message, meta);
  },
};

export default logger;
