import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface AiStatus {
  available: boolean;
  reason?: 'unreachable' | 'key_mismatch' | 'bad_response';
  service?: string;
  version?: string;
}

class AiHttpError extends Error {
  constructor(readonly status: number) {
    super(`AI service responded ${status}`);
  }
}

/**
 * The only place the API talks to the FastAPI service.
 * Sends the shared secret on every call; never logs it or request bodies
 * (bodies may contain patient data).
 */
@Injectable()
export class AiClientService {
  private readonly logger = new Logger(AiClientService.name);
  private readonly baseUrl: string;
  private readonly key: string;

  constructor(config: ConfigService) {
    this.baseUrl = (
      config.get<string>('AI_SERVICE_URL') ?? 'http://localhost:8000'
    ).replace(/\/+$/, '');
    this.key = config.get<string>('AI_SERVICE_KEY') ?? '';
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    timeoutMs = 3000,
  ): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Key': this.key,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new AiHttpError(res.status);
    return (await res.json()) as T;
  }

  /** Never throws: reports whether the AI service is usable and why not. */
  async status(): Promise<AiStatus> {
    try {
      const health = await this.call<{ service: string; version: string }>(
        'GET',
        '/health',
      );
      try {
        await this.call('GET', '/internal/ping');
      } catch (e) {
        if (
          e instanceof AiHttpError &&
          [401, 403, 503].includes(e.status)
        ) {
          return { available: false, reason: 'key_mismatch' };
        }
        throw e;
      }
      return {
        available: true,
        service: health.service,
        version: health.version,
      };
    } catch (e) {
      this.logger.warn(`AI service check failed: ${String(e)}`);
      return {
        available: false,
        reason: e instanceof AiHttpError ? 'bad_response' : 'unreachable',
      };
    }
  }

  /** For future features (report analysis, forecasting...). */
  async post<T>(path: string, body: unknown, timeoutMs = 15000): Promise<T> {
    try {
      return await this.call<T>('POST', path, body, timeoutMs);
    } catch (e) {
      this.logger.warn(`AI request to ${path} failed: ${String(e)}`);
      throw new ServiceUnavailableException('AI service is unavailable');
    }
  }
}
