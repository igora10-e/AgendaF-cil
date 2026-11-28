/** Logger JSON estruturado com redação de campos sensíveis. */
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };
const SENSITIVE = /pass(word)?|token|secret|authorization|cookie|credential|id_token|hash|document|csrf/i;

export function redact(value, depth = 0) {
  if (depth > 4 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SENSITIVE.test(key) ? '[REDACTED]' : redact(item, depth + 1),
    ]),
  );
}

export function createLogger(level = 'info', sink = (line) => process.stdout.write(`${line}\n`)) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  const write = (name, message, fields = {}) => {
    if (LEVELS[name] < threshold) return;
    sink(JSON.stringify({ time: new Date().toISOString(), level: name, message, ...redact(fields) }));
  };
  return {
    debug: (m, f) => write('debug', m, f),
    info: (m, f) => write('info', m, f),
    warn: (m, f) => write('warn', m, f),
    error: (m, f) => write('error', m, f),
  };
}
