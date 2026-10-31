import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	assert,
	checkIfConnectedToInternet,
	chunkArray,
	compareObjectReturnDifferencesFromSecondObject,
	splitStringFromNewLineAndComma,
	StringCache,
} from './utils.js';

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('assert', () => {
	it('throws and alerts on failure', () => {
		const alert = vi.fn();
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.stubGlobal('alert', alert);
		expect(() => assert(false)).toThrow('Assertion failed: false');
		expect(alert).toHaveBeenCalledOnce();
		expect(consoleError).toHaveBeenCalledOnce();
	});

	it('does nothing on success', () => {
		expect(() => assert(true)).not.toThrow();
	});
});

describe('chunkArray', () => {
	it('splits arrays without mutating the input', () => {
		const input = [1, 2, 3, 4, 5];
		expect(chunkArray(input, 2)).toEqual([[1, 2], [3, 4], [5]]);
		expect(input).toEqual([1, 2, 3, 4, 5]);
	});
});

describe('splitStringFromNewLineAndComma', () => {
	it('splits, trims, and removes empty entries', () => {
		expect(splitStringFromNewLineAndComma(' a, b\n\nc ,, d ')).toEqual(['a', 'b', 'c', 'd']);
	});
});

describe('compareObjectReturnDifferencesFromSecondObject', () => {
	it('returns only changed properties that exist in both objects', () => {
		const defaults = { a: 1, b: 2 };
		const changed = { a: 1, b: 3, c: 4 };
		expect(compareObjectReturnDifferencesFromSecondObject(defaults, changed)).toEqual({ b: 3 });
	});
});

describe('checkIfConnectedToInternet', () => {
	it('resolves true when any request succeeds', async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response('', { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);

		await expect(checkIfConnectedToInternet()).resolves.toBe(true);
		expect(fetchMock).toHaveBeenCalledTimes(3);
		for (const [url, init] of fetchMock.mock.calls) {
			expect(url).toMatch(/^https:\/\//);
			expect(init).toMatchObject({ mode: 'no-cors', cache: 'no-store' });
		}
	});

	it('resolves true when at least one request succeeds', async () => {
		let callCount = 0;
		vi.stubGlobal('fetch', vi.fn(() => {
			callCount++;
			return callCount === 1
				? Promise.reject(new TypeError('Failed to fetch'))
				: Promise.resolve(new Response('', { status: 200 }));
		}));

		await expect(checkIfConnectedToInternet()).resolves.toBe(true);
	});

	it('resolves false when every request fails', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

		await expect(checkIfConnectedToInternet()).resolves.toBe(false);
	});

	it('resolves false when every request times out', async () => {
		vi.useFakeTimers();
		vi.stubGlobal('fetch', vi.fn((_input: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
			init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
		})));

		const resultPromise = checkIfConnectedToInternet(1000);
		await vi.advanceTimersByTimeAsync(1000);

		await expect(resultPromise).resolves.toBe(false);
	});

	it('does not linger when a request succeeds', async () => {
		vi.useFakeTimers();
		const signals: AbortSignal[] = [];
		vi.stubGlobal('fetch', vi.fn((_input: unknown, init?: RequestInit) => {
			signals.push(init!.signal!);
			return Promise.resolve(new Response('', { status: 200 }));
		}));

		await expect(checkIfConnectedToInternet(1000)).resolves.toBe(true);
		expect(signals.every(signal => signal.aborted)).toBe(true);
	});
});

describe('StringCache', () => {
	it('caches values and evicts the oldest entries', () => {
		const cache = new StringCache(2, 10);
		cache.add('a', '1');
		cache.add('b', '2');
		cache.add('c', '3');
		expect(cache.get('a')).toBeUndefined();
		expect(cache.get('b')).toBe('2');
		expect(cache.get('c')).toBe('3');
	});

	it('does not cache values that exceed the length limit', () => {
		const cache = new StringCache(2, 3);
		cache.add('a', '1234');
		expect(cache.get('a')).toBeUndefined();
	});

	it('keeps the first value when a key is added twice', () => {
		const cache = new StringCache(2, 10);
		cache.add('a', '1');
		cache.add('a', '2');
		expect(cache.get('a')).toBe('1');
	});
});
