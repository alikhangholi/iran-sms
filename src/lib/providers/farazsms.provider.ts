import { SmsProvider } from './base.provider.js';
import { HttpClient } from '../utils/http.js';
import { IranSmsError } from '../error.js';
import { normalizePhone, normalizePhonesArray } from '../utils/normalize-phone.js';
import type {
  FarazSmsConfig,
  SendParams,
  PatternParams,
  StatusParams,
  SendResult,
  DeliveryResult,
  DeliveryStatus,
  CreditResult,
} from '../types.js';

type FarazResponse<T> = { status: string; message?: string | null; data?: T | null };
type FarazSendData = { id: number; status?: string };
type FarazItemsPage = { data?: { status: string }[]; last_page?: number };
type FarazRequestData = { sendRequest?: { status?: string } };
// The docs say balanceAmount; the live API has also answered balance_amount.
type FarazBalanceData = { balance_amount?: number; balanceAmount?: number };

const BASE = 'https://api.farazsms.com/ws/v1/';
const ITEMS_PER_PAGE = 100;
const RIALS_PER_TOMAN = 10;
// Iran has had no daylight saving since 2022, so the offset is fixed.
const TEHRAN_OFFSET_MS = 3.5 * 60 * 60 * 1000;

const REQUEST_FAILED = ['rejected', 'cancelled', 'insufficient-balance'];
const REQUEST_WAITING = ['init', 'pending-approval', 'in-queue'];

function assertSuccess(res: FarazResponse<unknown>): void {
  if (res.status !== 'success') {
    throw new IranSmsError({
      message:
        res.message !== undefined && res.message !== null && res.message.length > 0
          ? res.message
          : 'Unknown FarazSMS error',
      code: 'PROVIDER_ERROR',
      provider: 'farazsms',
      rawResponse: res,
    });
  }
}

function mapSendStatus(s: string | undefined): SendResult['status'] {
  if (s === 'sent') return 'sent';
  if (s !== undefined && REQUEST_FAILED.includes(s)) return 'failed';
  return 'queued';
}

function mapRequestStatus(s: string | undefined): DeliveryStatus {
  if (s !== undefined && REQUEST_FAILED.includes(s)) return 'failed';
  if (s !== undefined && REQUEST_WAITING.includes(s)) return 'pending';
  return 'unknown';
}

function mapItemStatus(s: string): DeliveryStatus {
  switch (s) {
    case 'delivered':
      return 'delivered';
    case 'not-started':
    case 'in-queue':
    case 'sent':
      return 'pending';
    case 'send-failure':
    case 'delivery-failure':
    case 'system-error':
    case 'blacklist':
      return 'failed';
    default:
      return 'unknown';
  }
}

/** One status for a whole send request: `delivered` only when every recipient got it. */
function combineStatuses(statuses: DeliveryStatus[]): DeliveryStatus {
  if (statuses.includes('pending')) return 'pending';
  if (statuses.includes('failed')) return 'failed';
  if (statuses.includes('unknown')) return 'unknown';
  return 'delivered';
}

/** `YYYY-MM-DD HH:mm:ss` in Tehran time, which is what the API reads `schedule` as. */
function toTehranDateTime(date: Date): string {
  return new Date(date.getTime() + TEHRAN_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ');
}

export class FarazSmsProvider extends SmsProvider {
  private readonly authHeaders: Record<string, string>;

  constructor(config: FarazSmsConfig, timeout: number) {
    super(new HttpClient(timeout), 'farazsms', config.lineNumber);
    // Plain JavaScript callers get no type error when they still pass username/password (v1).
    if (typeof config.apiKey !== 'string' || config.apiKey.length === 0) {
      throw new IranSmsError({
        message:
          'FarazSMS needs an apiKey since v2.0.0. Username and password are no longer supported.',
        code: 'INVALID_PARAMS',
        provider: 'farazsms',
      });
    }
    this.authHeaders = { 'Api-Key': config.apiKey };
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<FarazResponse<T>> {
    const res = await this.http.request<FarazResponse<T>>({
      method,
      url: BASE + path,
      headers: this.authHeaders,
      provider: 'farazsms',
      ...(body !== undefined ? { body } : {}),
    });
    assertSuccess(res.data);
    return res.data;
  }

  async send(params: SendParams): Promise<SendResult | SendResult[]> {
    try {
      const toArr = typeof params.to === 'string' ? [params.to] : params.to;
      const recipients = normalizePhonesArray(toArr).map((p) => p.withZero);

      const res = await this.call<FarazSendData>('POST', 'sms/simple', {
        text: params.message,
        line_number: this.resolveLineNumber(params.lineNumber),
        number_format: 'english',
        recipients,
        ...(params.sendAt !== undefined ? { schedule: toTehranDateTime(params.sendAt) } : {}),
      });

      // FarazSMS gives one id to the whole request, so all recipients share it.
      const result = this.toSendResult({
        messageId: res.data?.id ?? '',
        status: mapSendStatus(res.data?.status),
        rawResponse: res,
      });
      return typeof params.to === 'string' ? result : recipients.map(() => ({ ...result }));
    } catch (error: unknown) {
      throw IranSmsError.from(error, 'farazsms');
    }
  }

  async sendPattern(params: PatternParams): Promise<SendResult> {
    try {
      const res = await this.call<FarazSendData>('POST', 'sms/pattern', {
        code: params.templateId,
        attributes: params.variables,
        recipient: normalizePhone(params.to).withZero,
        line_number: this.resolveLineNumber(params.lineNumber),
        number_format: 'english',
      });

      return this.toSendResult({
        messageId: res.data?.id ?? '',
        status: mapSendStatus(res.data?.status),
        rawResponse: res,
      });
    } catch (error: unknown) {
      throw IranSmsError.from(error, 'farazsms');
    }
  }

  async getStatus(params: StatusParams): Promise<DeliveryResult> {
    try {
      const requestPath = 'send_request/' + encodeURIComponent(String(params.messageId));
      const statuses: DeliveryStatus[] = [];
      const pages: unknown[] = [];

      let lastPage = 1;
      for (let page = 1; page <= lastPage; page++) {
        const res = await this.call<FarazItemsPage>(
          'GET',
          `${requestPath}/items?page=${page}&limit=${ITEMS_PER_PAGE}`,
        );
        pages.push(res);
        statuses.push(...(res.data?.data ?? []).map((item) => mapItemStatus(item.status)));
        // One waiting recipient already decides the answer.
        if (statuses.includes('pending')) break;
        lastPage = res.data?.last_page ?? 1;
      }

      if (statuses.length === 0) {
        // No recipients listed yet: the request may be in review, or refused.
        const res = await this.call<FarazRequestData>('GET', requestPath);
        return {
          messageId: params.messageId,
          status: mapRequestStatus(res.data?.sendRequest?.status),
          rawResponse: res,
        };
      }

      return {
        messageId: params.messageId,
        status: combineStatuses(statuses),
        rawResponse: pages.length === 1 ? pages[0] : pages,
      };
    } catch (error: unknown) {
      throw IranSmsError.from(error, 'farazsms');
    }
  }

  async getCredit(): Promise<CreditResult> {
    try {
      const res = await this.call<FarazBalanceData>('GET', 'account/balance');
      const toman = res.data?.balance_amount ?? res.data?.balanceAmount;
      if (toman === undefined) {
        throw new IranSmsError({
          message: 'FarazSMS answered without a balance',
          code: 'PROVIDER_ERROR',
          provider: 'farazsms',
          rawResponse: res,
        });
      }

      return { balance: toman * RIALS_PER_TOMAN, unit: 'rial', rawResponse: res };
    } catch (error: unknown) {
      throw IranSmsError.from(error, 'farazsms');
    }
  }
}
