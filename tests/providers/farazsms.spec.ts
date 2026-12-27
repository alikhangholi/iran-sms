import { FarazSmsProvider } from '../../src/lib/providers/farazsms.provider.js';
import { IranSmsError } from '../../src/lib/error.js';
import { createMockHttpClient, mockSuccess } from '../helpers/mock-http.js';
import type { FarazSmsConfig } from '../../src/lib/types.js';
import type { HttpRequestOptions } from '../../src/lib/utils/http.js';

const API = 'https://api.farazsms.com/ws/v1/';

const config: FarazSmsConfig = {
  provider: 'farazsms',
  apiKey: 'key-1',
  lineNumber: '3000',
};

type WithHttp = { http: ReturnType<typeof createMockHttpClient> };

let mockHttp: ReturnType<typeof createMockHttpClient>;
let provider: FarazSmsProvider;

beforeEach(() => {
  mockHttp = createMockHttpClient();
  provider = new FarazSmsProvider(config, 5000);
  (provider as unknown as WithHttp).http = mockHttp;
});

function reply(data: unknown): void {
  mockHttp.request.mockResolvedValueOnce(mockSuccess({ status: 'success', message: '', data }));
}

function replyItems(statuses: string[], lastPage = 1): void {
  reply({ data: statuses.map((status) => ({ status })), last_page: lastPage });
}

function call(index = 0): HttpRequestOptions {
  return (mockHttp.request.mock.calls as [HttpRequestOptions][])[index]![0];
}

describe('config', () => {
  it('rejects the v1 username/password config with a clear error', () => {
    const old = { provider: 'farazsms', username: 'u', password: 'p', lineNumber: '3000' };
    let error: unknown;
    try {
      new FarazSmsProvider(old as unknown as FarazSmsConfig, 5000);
    } catch (e: unknown) {
      error = e;
    }
    expect(error).toBeInstanceOf(IranSmsError);
    expect((error as IranSmsError).code).toBe('INVALID_PARAMS');
    expect((error as IranSmsError).message).toContain('apiKey');
  });
});

describe('send — single recipient', () => {
  it('posts to sms/simple with the Api-Key header and returns one result', async () => {
    reply({ id: 6976329, type: 'simple', status: 'in-queue' });
    const result = await provider.send({ to: '+989121234567', message: 'test' });

    expect(result).toMatchObject({ messageId: 6976329, provider: 'farazsms', status: 'queued' });
    expect(call().method).toBe('POST');
    expect(call().url).toBe(API + 'sms/simple');
    expect(call().headers).toEqual({ 'Api-Key': 'key-1' });
    expect(call().body).toEqual({
      text: 'test',
      line_number: '3000',
      number_format: 'english',
      recipients: ['09121234567'],
    });
  });

  it('uses the line number override', async () => {
    reply({ id: 1, status: 'in-queue' });
    await provider.send({ to: '09121234567', message: 'test', lineNumber: '5000' });
    expect((call().body as Record<string, unknown>)['line_number']).toBe('5000');
  });

  it('sends sendAt as Tehran time', async () => {
    reply({ id: 1, status: 'in-queue' });
    await provider.send({
      to: '09121234567',
      message: 'test',
      sendAt: new Date('2027-01-01T21:00:00Z'),
    });
    expect((call().body as Record<string, unknown>)['schedule']).toBe('2027-01-02 00:30:00');
  });

  it.each([
    ['in-queue', 'queued'],
    ['pending-approval', 'queued'],
    ['sent', 'sent'],
    ['rejected', 'failed'],
    ['insufficient-balance', 'failed'],
  ])('maps request status "%s" → %s', async (apiStatus, expected) => {
    reply({ id: 1, status: apiStatus });
    expect(await provider.send({ to: '09121234567', message: 'test' })).toMatchObject({
      status: expected,
    });
  });
});

describe('send — bulk recipients', () => {
  it('sends one request and returns one result per recipient with the shared id', async () => {
    reply({ id: 42, status: 'in-queue' });
    const result = await provider.send({ to: ['09121234567', '9361234567'], message: 'bulk' });

    expect(mockHttp.request.mock.calls).toHaveLength(1);
    expect((call().body as Record<string, unknown>)['recipients']).toEqual([
      '09121234567',
      '09361234567',
    ]);
    expect(result).toHaveLength(2);
    expect(result).toMatchObject([{ messageId: 42 }, { messageId: 42 }]);
  });
});

describe('sendPattern', () => {
  it('posts to sms/pattern with code and attributes', async () => {
    reply({ id: 7, type: 'pattern', status: 'in-queue' });
    const result = await provider.sendPattern({
      to: '09121234567',
      templateId: 'SJ3FgPrE0C',
      variables: { name: 'Ali', code: '1234' },
    });

    expect(result).toMatchObject({ messageId: 7, status: 'queued' });
    expect(call().method).toBe('POST');
    expect(call().url).toBe(API + 'sms/pattern');
    expect(call().headers).toEqual({ 'Api-Key': 'key-1' });
    expect(call().body).toEqual({
      code: 'SJ3FgPrE0C',
      attributes: { name: 'Ali', code: '1234' },
      recipient: '09121234567',
      line_number: '3000',
      number_format: 'english',
    });
  });
});

describe('getStatus', () => {
  it.each([
    ['not-started', 'pending'],
    ['in-queue', 'pending'],
    ['sent', 'pending'],
    ['delivered', 'delivered'],
    ['send-failure', 'failed'],
    ['delivery-failure', 'failed'],
    ['system-error', 'failed'],
    ['blacklist', 'failed'],
    ['delivery-undetermined', 'unknown'],
    ['something-new', 'unknown'],
  ])('maps item status "%s" → %s', async (apiStatus, expected) => {
    replyItems([apiStatus]);
    const result = await provider.getStatus({ messageId: 42 });
    expect(result).toMatchObject({ messageId: 42, status: expected });
    expect(call().method).toBe('GET');
    expect(call().url).toBe(API + 'send_request/42/items?page=1&limit=100');
  });

  it.each([
    [['delivered', 'delivered'], 'delivered'],
    [['delivered', 'blacklist'], 'failed'],
    [['delivered', 'delivery-undetermined'], 'unknown'],
    [['delivered', 'blacklist', 'sent'], 'pending'],
  ])('combines %j → %s', async (statuses, expected) => {
    replyItems(statuses);
    expect((await provider.getStatus({ messageId: 42 })).status).toBe(expected);
  });

  it('reads every page of a large request', async () => {
    replyItems(['delivered'], 2);
    replyItems(['delivery-failure'], 2);
    const result = await provider.getStatus({ messageId: 42 });
    expect(result.status).toBe('failed');
    expect(call(1).url).toContain('page=2');
    expect(mockHttp.request.mock.calls).toHaveLength(2);
  });

  it.each([
    ['pending-approval', 'pending'],
    ['insufficient-balance', 'failed'],
    ['rejected', 'failed'],
    ['sent', 'unknown'],
  ])('with no items, uses request status "%s" → %s', async (requestStatus, expected) => {
    replyItems([]);
    reply({ sendRequest: { id: 42, status: requestStatus } });
    expect((await provider.getStatus({ messageId: 42 })).status).toBe(expected);
    expect(call(1).url).toBe(API + 'send_request/42');
  });
});

describe('getCredit', () => {
  it.each([['balance_amount'], ['balanceAmount']])(
    'converts the Toman balance in %s to rial',
    async (key) => {
      reply({ [key]: 5000 });
      expect(await provider.getCredit()).toMatchObject({ balance: 50000, unit: 'rial' });
      expect(call().url).toBe(API + 'account/balance');
    },
  );

  it('throws instead of reporting zero when the balance is missing', async () => {
    reply({});
    await expect(provider.getCredit()).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
  });
});

describe('error handling', () => {
  it('throws IranSmsError PROVIDER_ERROR with the API message when status is error', async () => {
    mockHttp.request.mockResolvedValueOnce(
      mockSuccess({ status: 'error', message: 'line is not valid', data: null }),
    );
    const error = await provider
      .send({ to: '09121234567', message: 'test' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IranSmsError);
    expect(error).toMatchObject({ code: 'PROVIDER_ERROR', message: 'line is not valid' });
  });
});
