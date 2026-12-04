import fs from 'fs';
import path from 'path';
import winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';
import { env } from './env';

const logDir = path.resolve(env.LOG_DIR);
try {
  fs.mkdirSync(logDir, { recursive: true });
} catch {
  // Fallback to console-only if directory cannot be created
}

const transports: winston.transport[] = [
  new winston.transports.Console({
    format:
      env.NODE_ENV === 'production'
        ? winston.format.combine(winston.format.timestamp(), winston.format.json())
        : winston.format.combine(
            winston.format.colorize(),
            winston.format.timestamp({ format: 'HH:mm:ss' }),
            winston.format.printf(({ timestamp, level, message, ...meta }) => {
              const metaStr = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
              return `[${timestamp}] ${level}: ${message}${metaStr}`;
            }),
          ),
  }),
];

if (env.NODE_ENV !== 'test' && fs.existsSync(logDir)) {
  transports.push(
    new DailyRotateFile({
      dirname: logDir,
      filename: 'heosl-api-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      zippedArchive: true,
      maxSize: '20m',
      maxFiles: '30d',
      format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
    }),
    new DailyRotateFile({
      dirname: logDir,
      filename: 'heosl-error-%DATE%.log',
      level: 'error',
      datePattern: 'YYYY-MM-DD',
      zippedArchive: true,
      maxSize: '20m',
      maxFiles: '60d',
      format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
    }),
  );
}

export const logger = winston.createLogger({
  level: env.LOG_LEVEL,
  defaultMeta: { service: 'heosl-fileshare-api' },
  transports,
});
