import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('fetch-rate-limited', () => ({
	default: class {
		fetch(input: unknown, init?: RequestInit): Promise<Response> {
			return globalThis.fetch(input as RequestInfo, init);
		}
	},
}));

import {
	fetchAddressesUTXOs,
	fetchAddressesUTXOsMapWithoutScript,
	fetchTransactionHex,
} from './whatsonchain.js';

const ADDRESS = '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH';
const KEY_3_SCRIPT = '76a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88ac';

const UNSIGNED_TX_HEX = '010000000200000000000000000000000000000000000000000000000000000000000000000000000000ffffffff11111111111111111111111111111111111111111111111111111111111111110100000000ffffffff0388130000000000001976a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88ac922d0000000000001976a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88acd2460000000000001976a91406afd46bcdfd22ef94ac122aa11f241244a37ecc88ac00000000';

beforeEach(() => {
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('fetchTransactionHex', () => {
	it('downloads and caches transaction hex', async () => {
		const txid = 'a'.repeat(64);
		const fetchMock = vi.fn().mockResolvedValue(new Response(UNSIGNED_TX_HEX, { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);

		expect(await fetchTransactionHex(txid)).toBe(UNSIGNED_TX_HEX);
		expect(await fetchTransactionHex(txid)).toBe(UNSIGNED_TX_HEX);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock.mock.calls[0][0]).toBe(`https://api.whatsonchain.com/v1/bsv/main/tx/${txid}/hex`);
	});

	it('throws on a rejected response', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 500, statusText: 'Server Error' })));
		await expect(fetchTransactionHex('b'.repeat(64))).rejects.toThrow('Request for transaction download rejected with status 500');
	});
});

describe('fetchAddressesUTXOsMapWithoutScript', () => {
	it('returns UTXOs without scripts grouped by address', async () => {
		const txid = 'c'.repeat(64);
		const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify([
			{
				address: ADDRESS,
				error: '',
				result: [{ tx_hash: txid, tx_pos: 0, value: 10000 }],
			},
		]), { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);

		const map = await fetchAddressesUTXOsMapWithoutScript([ADDRESS]);
		expect(map.get(ADDRESS)).toEqual([{ address: ADDRESS, txid, outputIndex: 0, satoshis: 10000 }]);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST' });
	});

	it('rejects non-array responses', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 200 })));
		await expect(fetchAddressesUTXOsMapWithoutScript([ADDRESS])).rejects.toThrow('Invalid data type received');
	});

	it('rejects responses containing an address error', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify([
			{ address: ADDRESS, error: 'bad address', result: [] },
		]), { status: 200 })));
		await expect(fetchAddressesUTXOsMapWithoutScript([ADDRESS])).rejects.toThrow('Error with address');
	});
});

describe('fetchAddressesUTXOs', () => {
	it('downloads scripts for confirmed UTXOs', async () => {
		const txid = 'd'.repeat(64);
		const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
			if (init?.method === 'POST') {
				return new Response(JSON.stringify([
					{
						address: ADDRESS,
						error: '',
						result: [{ tx_hash: txid, tx_pos: 0, value: 10000 }],
					},
				]), { status: 200 });
			}
			expect(input).toBe(`https://api.whatsonchain.com/v1/bsv/main/tx/${txid}/hex`);
			return new Response(UNSIGNED_TX_HEX, { status: 200 });
		});
		vi.stubGlobal('fetch', fetchMock);

		expect(await fetchAddressesUTXOs([ADDRESS])).toEqual([
			{ address: ADDRESS, txid, outputIndex: 0, script: KEY_3_SCRIPT, satoshis: 10000 },
		]);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('sorts UTXOs by txid, output index, and address', async () => {
		const firstTxid = 'e'.repeat(64);
		const secondTxid = 'f'.repeat(64);
		const fetchMock = vi.fn(async (_input: unknown, init?: RequestInit) => {
			if (init?.method === 'POST') {
				return new Response(JSON.stringify([
					{
						address: ADDRESS,
						error: '',
						result: [
							{ tx_hash: secondTxid, tx_pos: 0, value: 20000 },
							{ tx_hash: firstTxid, tx_pos: 0, value: 10000 },
						],
					},
				]), { status: 200 });
			}
			return new Response(UNSIGNED_TX_HEX, { status: 200 });
		});
		vi.stubGlobal('fetch', fetchMock);

		const utxos = await fetchAddressesUTXOs([ADDRESS]);
		expect(utxos.map(utxo => utxo.txid)).toEqual([firstTxid, secondTxid]);
	});

	it('returns an empty array when there are no UTXOs', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify([
			{ address: ADDRESS, error: '', result: [] },
		]), { status: 200 })));

		expect(await fetchAddressesUTXOs([ADDRESS])).toEqual([]);
	});
});
