import type { Transaction } from '@bsv/sdk';
import FetchRateLimited from 'fetch-rate-limited';
import { checkAndFormatPlainUTXOs, stringToTransaction } from './transaction.js';
import type { UTXOWithoutScript, UTXOWithAddress } from './types.js';
import { assert, chunkArray, StringCache } from './utils.js';

const whatsonchainFetch = new FetchRateLimited({ windowMs: 1050, limit: 3 });

const transactionHexCache = new StringCache(50, 10000);

function validateAddresses(addresses: string[]): void {
	if (!Array.isArray(addresses) || !addresses.length || addresses.some(address => typeof address !== 'string' || !address.length)) {
		throw new Error('Addresses must be a non-empty array of non-empty strings.');
	}
	if (new Set(addresses).size !== addresses.length) {
		throw new Error('Addresses must not contain duplicates.');
	}
}

export async function fetchTransactionHex(txid: string): Promise<string> {
	if (typeof txid !== 'string' || !txid.length) {
		throw new Error('Transaction ID must be a non-empty string.');
	}

	const cachedTransaction = transactionHexCache.get(txid);
	if (cachedTransaction) {
		return cachedTransaction;
	}

	const url = `https://api.whatsonchain.com/v1/bsv/main/tx/${txid}/hex`;
	const response = await whatsonchainFetch.fetch(url);
	if (!response.ok) {
		console.log(response);
		throw new Error(`Request for transaction download rejected with status ${response.status}`);
	}

	const transactionHex = await response.text();
	transactionHexCache.add(txid, transactionHex);
	return transactionHex;
}

export async function fetchAddressesUTXOsMapWithoutScript(addresses: string[]): Promise<Map<string, UTXOWithoutScript[]>> {
	validateAddresses(addresses);

	const chunksOfAddresses = chunkArray([...addresses], 20);

	const url = 'https://api.whatsonchain.com/v1/bsv/main/addresses/confirmed/unspent';

	type AddressUnspentTransactionInfo = {
		address: string;
		error: string;
		result: Array<{
			tx_hash: string;
			tx_pos: number;
			value: number;
		}>;
	};

	const addressUnspentTransactionInfos: AddressUnspentTransactionInfo[] = [];
	for (const chunkOfAddresses of chunksOfAddresses) {
		const response = await whatsonchainFetch.fetch(url, {
			method: 'POST',
			cache: 'no-cache',
			headers: {
				'Content-Type': 'application/json',
			},
			body: JSON.stringify({
				addresses: chunkOfAddresses,
			}),
		});

		if (!response.ok) {
			throw new Error(`Request for address info rejected with status ${response.status}`);
		}

		const responseJSON: unknown = await response.json();

		if (!Array.isArray(responseJSON)) {
			console.error(`Error: Expected an array but received ${typeof responseJSON}.`);
			throw new Error('Invalid data type received');
		}

		addressUnspentTransactionInfos.push(...responseJSON as AddressUnspentTransactionInfo[]);
	}

	const addressesUTXOsMapWithoutScript = new Map<string, UTXOWithoutScript[]>();
	for (const address of addresses) {
		addressesUTXOsMapWithoutScript.set(address, []);
	}

	addressUnspentTransactionInfos.forEach(addressUnspentTransactionInfo => {
		const address = addressUnspentTransactionInfo.address;
		const errorString = addressUnspentTransactionInfo.error;
		if (errorString.length) {
			throw new Error(`Error with address "${address}": "${errorString}"`);
		}
		if (typeof address !== 'string' || !address.length) {
			throw new Error(`Address "${address}" is not a string or is an empty string`);
		}

		addressUnspentTransactionInfo.result.forEach(unspentObj => {
			const txid = unspentObj.tx_hash;
			if (typeof txid !== 'string' || !txid.length) {
				throw new Error(`Error with txid for address "${address}": "${txid}" is not a string or is an empty string`);
			}
			const outputIndex = unspentObj.tx_pos;
			if (!Number.isSafeInteger(outputIndex) || outputIndex < 0) {
				throw new Error(`Error with outputIndex for address "${address}": "${outputIndex}" is not a number or is negative`);
			}
			const satoshis = unspentObj.value;
			if (!Number.isSafeInteger(satoshis) || satoshis < 0) {
				throw new Error(`Error with value for address "${address}": "${satoshis}" is not a number or is negative`);
			}

			addressesUTXOsMapWithoutScript.get(address)!.push({
				address,
				txid,
				outputIndex,
				satoshis,
			});
		});
	});

	return addressesUTXOsMapWithoutScript;
}

export async function fetchAddressesUTXOs(addresses: string[]): Promise<UTXOWithAddress[]> {
	const addressesUTXOsMapWithoutScript = await fetchAddressesUTXOsMapWithoutScript(addresses);
	let txids: string[] = [];
	for (const [, utxosWithoutScript] of addressesUTXOsMapWithoutScript) {
		for (const utxoWithoutScript of utxosWithoutScript) {
			txids.push(utxoWithoutScript.txid);
		}
	}
	txids = [...new Set(txids)];

	const transactionsMap = new Map<string, Transaction>();
	{
		for (const txid of txids) {
			transactionsMap.set(txid, stringToTransaction(await fetchTransactionHex(txid)));
		}
	}

	let utxos: UTXOWithAddress[] = [];
	for (const [address, utxosWithoutScript] of addressesUTXOsMapWithoutScript) {
		for (const utxoWithoutScript of utxosWithoutScript) {
			const { txid, outputIndex, satoshis } = utxoWithoutScript;
			assert(address === utxoWithoutScript.address);
			const transaction = transactionsMap.get(txid);
			if (!transaction) {
				throw new Error(`Transaction ${txid} was not downloaded.`);
			}
			const output = transaction.outputs.at(outputIndex);
			if (!output) {
				throw new Error(`Transaction ${txid} does not have output ${outputIndex}.`);
			}
			const script = output.lockingScript.toHex();
			if (!script.length) {
				throw new Error(`Output ${outputIndex} of transaction ${txid} has an empty script.`);
			}
			utxos.push({ address, txid, outputIndex, script, satoshis });
		}
	}
	utxos = checkAndFormatPlainUTXOs(utxos);
	utxos.sort((a, b) => {
		return a.txid.localeCompare(b.txid)
			|| a.outputIndex - b.outputIndex
			|| a.address.localeCompare(b.address);
	});

	return utxos;
}
