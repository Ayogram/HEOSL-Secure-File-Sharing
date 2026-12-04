import net from 'net';
import { Readable } from 'stream';
import { env } from '../../config/env';
import { logger } from '../../config/logger';

export interface ClamAvResult {
  clean: boolean;
  signature?: string;
  rawResponse: string;
}

/**
 * Optional ClamAV antivirus scan hook using clamd's native TCP INSTREAM protocol.
 * Streams the file in chunks (never loads 1.5 GB into memory).
 */
export async function scanStreamWithClamAv(stream: Readable): Promise<ClamAvResult> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({
      host: env.CLAMAV_HOST,
      port: env.CLAMAV_PORT,
    });

    let responseData = '';
    const CHUNK_SIZE = 64 * 1024;

    socket.setTimeout(120_000, () => {
      socket.destroy(new Error('ClamAV scan timed out'));
    });

    socket.on('connect', () => {
      // Initiate INSTREAM command (null-terminated)
      socket.write('zINSTREAM\0');

      stream.on('data', (chunk: Buffer) => {
        let offset = 0;
        while (offset < chunk.length) {
          const slice = chunk.subarray(offset, offset + CHUNK_SIZE);
          const lenBuf = Buffer.alloc(4);
          lenBuf.writeUInt32BE(slice.length, 0);
          const ok = socket.write(lenBuf) && socket.write(slice);
          if (!ok) {
            stream.pause();
            socket.once('drain', () => stream.resume());
          }
          offset += CHUNK_SIZE;
        }
      });

      stream.on('end', () => {
        const zeroBuf = Buffer.alloc(4);
        zeroBuf.writeUInt32BE(0, 0);
        socket.write(zeroBuf);
      });

      stream.on('error', (err) => {
        socket.destroy(err);
      });
    });

    socket.on('data', (data) => {
      responseData += data.toString('utf8');
    });

    socket.on('end', () => {
      const cleaned = responseData.replace(/\0/g, '').trim();
      logger.info('ClamAV scan completed', { response: cleaned });
      if (cleaned.endsWith('OK')) {
        resolve({ clean: true, rawResponse: cleaned });
      } else if (cleaned.includes('FOUND')) {
        const signature = cleaned.replace(/^stream:\s*/i, '').replace(/\s*FOUND$/i, '').trim();
        resolve({ clean: false, signature, rawResponse: cleaned });
      } else {
        reject(new Error(`Unexpected ClamAV response: ${cleaned}`));
      }
    });

    socket.on('error', (err) => {
      reject(err);
    });
  });
}
