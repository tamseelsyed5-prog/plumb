type Detail = Record<string, unknown>;
const write = (level: 'info' | 'warn' | 'error', message: string, detail: Detail = {}) => {
  if (process.env.NODE_ENV === 'test') return;
  const line =
    process.env.NODE_ENV === 'production'
      ? JSON.stringify({ time: new Date().toISOString(), level, message, ...detail })
      : [
          message,
          ...Object.entries(detail).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`),
        ].join('  ');
  (level === 'info' ? console.log : console.error)(line);
};

/** One JSON object per line in production, plain text while developing. */
export const logger = {
  info: (message: string, detail?: Detail) => write('info', message, detail),
  warn: (message: string, detail?: Detail) => write('warn', message, detail),
  error: (message: string, detail?: Detail) => write('error', message, detail),
};
