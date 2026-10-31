import { LockingScript, P2PKH, PrivateKey, Spend, Transaction, UnlockingScript, Utils } from '@bsv/sdk';
import type { TransactionInput, TransactionOutput } from '@bsv/sdk';
import type {
	AddressAndAmount,
	SourceOutput,
	TransactionDisplayObject,
	UTXO,
	UTXOWithAddress,
} from './types.js';
import {
	checkAndFormatAddressString,
	getAddressFromScript,
	getP2PKHPubkeyHash,
	getP2PKPubkey,
	isP2PKHOutScript,
	isP2PKOutScript,
	isStandardScript,
	lockingScriptFromAddress,
	lockingScriptFromHex,
	pubkeyEquals,
	pubkeyHashEquals,
} from './script.js';
import { assert, splitStringFromNewLineAndComma } from './utils.js';

export const DEFAULT_FEE_PER_KB = 500;
const DEFAULT_SEQUENCE = 0xffffffff;
const NON_FINAL_SEQUENCE = 0xfffffffe;
// The SDK EF decoder allocates the source transaction's outputs up to the
// source output index and refuses indices above this limit.
const MAX_EF_SOURCE_OUTPUT_INDEX = 1_000_000;
// Maximum standard unlocking script lengths for compressed keys, including
// the push opcodes and a 73-byte signature with its sighash byte.
const MAX_P2PKH_UNLOCKING_SCRIPT_LENGTH = 108;
const MAX_P2PK_UNLOCKING_SCRIPT_LENGTH = 74;
// Maximum multiple of the transaction's estimated fee at DEFAULT_FEE_PER_KB
// that the signer will accept. Increase this to allow unusually high fees or
// decrease it to enforce a stricter spending limit.
const FEE_SECURITY_MARGIN = 150;

const transactionSourceOutputs = new WeakMap<Transaction, Map<string, SourceOutput>>();
const sourceTransactionStubs = new WeakSet<Transaction>();

function getInputSourceTXID(input: TransactionInput): string | undefined {
	return input.sourceTXID ?? input.sourceTransaction?.id('hex');
}

function getInputOutpointKey(txid: string, outputIndex: number): string {
	return `${txid.toLowerCase()}:${outputIndex}`;
}

function getInputOutpointKeyFromInput(input: TransactionInput): string | undefined {
	const txid = getInputSourceTXID(input);
	return txid === undefined ? undefined : getInputOutpointKey(txid, input.sourceOutputIndex);
}

function getSourceOutputFromInput(input: TransactionInput): SourceOutput | undefined {
	const sourceOutput = input.sourceTransaction?.outputs[input.sourceOutputIndex];
	if (sourceOutput?.lockingScript && typeof sourceOutput.satoshis === 'number') {
		return {
			satoshis: sourceOutput.satoshis,
			script: sourceOutput.lockingScript.toHex(),
		};
	}
	return undefined;
}

function getSourceOutputForInput(tx: Transaction, input: TransactionInput): SourceOutput | undefined {
	const outpointKey = getInputOutpointKeyFromInput(input);
	if (outpointKey !== undefined) {
		const sourceOutput = transactionSourceOutputs.get(tx)?.get(outpointKey);
		if (sourceOutput) {
			return sourceOutput;
		}
	}
	return getSourceOutputFromInput(input);
}

type UnsignedTransactionSettings = {
	utxos: UTXO[];
	outputAddressesAndAmounts: AddressAndAmount[];
	feePerKb?: number;
	nLockTime?: number;
};

function isHex(value: string): boolean {
	return /^[0-9a-fA-F]*$/.test(value);
}

function isHexScript(value: string): boolean {
	return value.length > 0 && value.length % 2 === 0 && isHex(value);
}

function validateUInt32(value: number, name: string): void {
	if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
		throw new Error(`${name} (${value}) must be an integer between 0 and ${0xffffffff}.`);
	}
}

function validateFeePerKb(value: number): void {
	if (!Number.isSafeInteger(value) || value < 0) {
		throw new Error(`feePerKb (${value}) must be a non-negative safe integer.`);
	}
}

function assertOutputSatoshis(value: number): void {
	if (!Number.isSafeInteger(value) || value <= 0) {
		throw new Error(`Output satoshis (${value}) must be a positive safe integer.`);
	}
}

function normalizeUTXOForCreation(utxo: unknown): UTXO {
	if (typeof utxo !== 'object' || utxo === null) {
		throw new Error('UTXO must be an object');
	}
	const data = utxo as Record<string, unknown>;

	if (typeof data.txid !== 'string' || !/^[0-9a-fA-F]{64}$/.test(data.txid)) {
		throw new Error('UTXO must have a 32-byte hexadecimal txid');
	}
	if (!Number.isSafeInteger(data.outputIndex) || (data.outputIndex as number) < 0) {
		throw new Error('UTXO must have a non-negative safe integer outputIndex');
	}
	if ((data.outputIndex as number) > MAX_EF_SOURCE_OUTPUT_INDEX) {
		throw new Error(`UTXO outputIndex (${data.outputIndex}) must not exceed ${MAX_EF_SOURCE_OUTPUT_INDEX}`);
	}
	if (typeof data.script !== 'string' || !isHexScript(data.script)) {
		throw new Error('UTXO must have a hexadecimal script');
	}
	if (!Number.isSafeInteger(data.satoshis) || (data.satoshis as number) <= 0) {
		throw new Error('UTXO must have a positive safe integer satoshis amount');
	}

	return {
		txid: data.txid.toLowerCase(),
		outputIndex: data.outputIndex as number,
		script: data.script.toLowerCase(),
		satoshis: data.satoshis as number,
	};
}

export function checkPlainUTXO(utxo: unknown): UTXOWithAddress {
	if (typeof utxo !== 'object' || utxo === null) {
		throw new Error(`UTXO is a "${typeof utxo}" but expected to be an object`);
	}
	const data = utxo as Record<string, unknown>;

	if (typeof data.address !== 'string' || data.address.length === 0) {
		throw new Error('UTXO must have an address property of type string');
	}
	checkAndFormatAddressString(data.address);
	if (typeof data.txid !== 'string' || !/^[0-9a-fA-F]{64}$/.test(data.txid)) {
		throw new Error('UTXO must have a 32-byte hexadecimal txid');
	}
	if (!Number.isSafeInteger(data.outputIndex) || (data.outputIndex as number) < 0) {
		throw new Error('UTXO must have a non-negative safe integer outputIndex');
	}
	if (typeof data.script !== 'string' || !isHexScript(data.script)) {
		throw new Error('UTXO must have a hexadecimal script');
	}
	if (!Number.isSafeInteger(data.satoshis) || (data.satoshis as number) <= 0) {
		throw new Error('UTXO must have a positive safe integer satoshis amount');
	}

	return utxo as UTXOWithAddress;
}

export function checkAndFormatPlainUTXO(utxo: unknown): UTXOWithAddress {
	if (typeof utxo !== 'object' || utxo === null) {
		throw new Error(`UTXO is a "${typeof utxo}" but expected to be an object`);
	}
	const data = utxo as Record<string, unknown>;
	const normalized = normalizeUTXOForCreation(utxo);
	if (typeof data.address !== 'string' || data.address.length === 0) {
		throw new Error('UTXO must have an address property of type string');
	}

	return {
		address: checkAndFormatAddressString(data.address),
		...normalized,
	};
}

export function checkPlainUTXOs(utxos: unknown): UTXOWithAddress[] {
	if (!Array.isArray(utxos)) {
		throw new Error(`UTXOs are a "${typeof utxos}" but expected to be an array`);
	}
	utxos.forEach(checkPlainUTXO);
	return utxos as UTXOWithAddress[];
}

export function checkAndFormatPlainUTXOs(utxos: unknown): UTXOWithAddress[] {
	if (!Array.isArray(utxos)) {
		throw new Error(`UTXOs are a "${typeof utxos}" but expected to be an array`);
	}
	return utxos.map(checkAndFormatPlainUTXO);
}

function isEFHex(str: string): boolean {
	return str.length > 20
		&& isHex(str)
		&& str.slice(8, 20).toLowerCase() === '0000000000ef';
}

function isAtomicBEEFHex(str: string): boolean {
	return /^01010101/i.test(str);
}

function isBEEFHex(str: string): boolean {
	return /^(0100beef|0200beef)/i.test(str);
}

function sourceTransactionStub(outputIndex: number, satoshis: number, lockingScript: LockingScript): Transaction {
	const sourceTransaction = new Transaction(1, [], [], 0);
	sourceTransaction.outputs = new Array(outputIndex + 1);
	sourceTransaction.outputs[outputIndex] = { satoshis, lockingScript };
	sourceTransactionStubs.add(sourceTransaction);
	return sourceTransaction;
}

function storeSourceOutputsFromInputs(tx: Transaction): void {
	const sourceOutputs = new Map<string, SourceOutput>();
	tx.inputs.forEach(input => {
		const sourceOutput = getSourceOutputFromInput(input);
		const outpointKey = getInputOutpointKeyFromInput(input);
		if (sourceOutput && outpointKey !== undefined) {
			sourceOutputs.set(outpointKey, sourceOutput);
		}
	});
	transactionSourceOutputs.set(tx, sourceOutputs);
}

function stripSourceTransactions(tx: Transaction): void {
	tx.inputs.forEach(input => {
		input.sourceTransaction = undefined;
	});
}

export function stringToTransaction(str: string): Transaction {
	str = str.trim();
	if (isEFHex(str)) {
		const tx = Transaction.fromHexEF(str);
		storeSourceOutputsFromInputs(tx);
		stripSourceTransactions(tx);
		return tx;
	}
	if (isAtomicBEEFHex(str)) {
		const tx = Transaction.fromAtomicBEEF(Utils.toUint8Array(str, 'hex'));
		storeSourceOutputsFromInputs(tx);
		return tx;
	}
	if (isBEEFHex(str)) {
		const tx = Transaction.fromHexBEEF(str);
		storeSourceOutputsFromInputs(tx);
		return tx;
	}
	return Transaction.fromHex(str);
}

export function transactionToEFHex(tx: Transaction): string {
	assert(tx instanceof Transaction);
	validateUInt32(tx.lockTime, 'lockTime');

	const efTransaction = new Transaction(
		tx.version,
		tx.inputs.map((input, index) => {
			const sourceOutput = getSourceOutputForInput(tx, input);
			if (!sourceOutput) {
				throw new Error(`Input ${index} is missing its source output; cannot serialize to EF.`);
			}
			const sourceTXID = getInputSourceTXID(input);
			if (sourceTXID === undefined) {
				throw new Error(`Input ${index} is missing its source transaction ID; cannot serialize to EF.`);
			}
			return {
				sourceTXID,
				sourceOutputIndex: input.sourceOutputIndex,
				sourceTransaction: sourceTransactionStub(
					input.sourceOutputIndex,
					sourceOutput.satoshis,
					lockingScriptFromHex(sourceOutput.script),
				),
				sequence: input.sequence ?? DEFAULT_SEQUENCE,
				unlockingScript: input.unlockingScript ?? new UnlockingScript([]),
			};
		}),
		tx.outputs.map(output => ({
			satoshis: output.satoshis,
			lockingScript: output.lockingScript,
		})),
		tx.lockTime,
	);

	return efTransaction.toHexEF();
}

export function transactionToDisplayObject(tx: Transaction): TransactionDisplayObject {
	assert(tx instanceof Transaction);

	return {
		id: tx.id('hex') as string,
		version: tx.version,
		lockTime: tx.lockTime,
		inputs: tx.inputs.map((input, index) => {
			const sourceOutput = getSourceOutputForInput(tx, input);
			const sourceTXID = getInputSourceTXID(input);
			if (sourceTXID === undefined) {
				throw new Error(`Input ${index} is missing its source transaction ID.`);
			}
			const displayInput: TransactionDisplayObject['inputs'][number] = {
				sourceTXID: sourceTXID.toLowerCase(),
				sourceOutputIndex: input.sourceOutputIndex,
				sequence: input.sequence ?? DEFAULT_SEQUENCE,
				unlockingScript: input.unlockingScript?.toHex() ?? '',
			};
			if (sourceOutput) {
				displayInput.sourceSatoshis = sourceOutput.satoshis;
				displayInput.sourceScript = sourceOutput.script;
			}
			return displayInput;
		}),
		outputs: tx.outputs.map((output, index) => {
			if (typeof output.satoshis !== 'number') {
				throw new Error(`Output ${index} is missing its satoshi amount.`);
			}
			return {
				satoshis: output.satoshis,
				lockingScript: output.lockingScript.toHex(),
			};
		}),
	};
}

export function getTransactionInfoObject(tx: Transaction): {
	inputAddressAmounts: Record<string, number | null>;
	outputAddressAmounts: Record<string, number>;
	warnings: string[];
} {
	assert(tx instanceof Transaction);

	const inputAddressAmounts: Record<string, number | null> = {};
	let nonStandardInputScriptCount = 0;
	tx.inputs.forEach(input => {
		const sourceOutput = getSourceOutputForInput(tx, input);
		const sourceScript = sourceOutput ? lockingScriptFromHex(sourceOutput.script) : undefined;
		const unlockingScript = input.unlockingScript ?? new UnlockingScript([]);
		const hasUnlockingScript = unlockingScript.toHex().length > 0;
		const addressScript = sourceScript ?? unlockingScript;
		const address = getAddressFromScript(addressScript, sourceScript === undefined).toString();
		const amount = sourceOutput ? sourceOutput.satoshis : null;
		if (!inputAddressAmounts[address]) {
			inputAddressAmounts[address] = amount;
		} else {
			inputAddressAmounts[address] = (inputAddressAmounts[address] as number) + (amount ?? 0);
		}
		const sourceIsStandard = sourceScript === undefined || isStandardScript(sourceScript, false);
		const unlockingIsStandard = hasUnlockingScript
			? isStandardScript(unlockingScript, true)
			: sourceScript !== undefined;
		if (!sourceIsStandard || !unlockingIsStandard) {
			nonStandardInputScriptCount++;
		}
	});

	const outputAddressAmounts: Record<string, number> = {};
	let nonStandardOutputScriptCount = 0;
	tx.outputs.forEach((output, index) => {
		const address = getAddressFromScript(output.lockingScript, false).toString();
		if (typeof output.satoshis !== 'number') {
			throw new Error(`Output ${index} is missing its satoshi amount.`);
		}
		if (!outputAddressAmounts[address]) {
			outputAddressAmounts[address] = output.satoshis;
		} else {
			outputAddressAmounts[address] += output.satoshis;
		}
		if (!isStandardScript(output.lockingScript, false)) {
			nonStandardOutputScriptCount++;
		}
	});

	const warnings: string[] = [];
	{
		const lockTime = tx.lockTime;
		const hasNonFinalInput = tx.inputs.some(input => (input.sequence ?? DEFAULT_SEQUENCE) < DEFAULT_SEQUENCE);
		if (lockTime && hasNonFinalInput) {
			warnings.push(`Locked until ${lockTime < 500000000 ? 'block #' + lockTime : new Date(1000 * lockTime).toISOString()}`);
		}
	}
	if (nonStandardInputScriptCount) {
		warnings.push(`${nonStandardInputScriptCount} non standard inputs`);
	}
	if (nonStandardOutputScriptCount) {
		warnings.push(`${nonStandardOutputScriptCount} non standard outputs`);
	}
	if (Object.keys(outputAddressAmounts).length !== tx.outputs.length) {
		warnings.push('Multiple outputs with the same address');
	}
	const outputAddressInInputAddresses = Object.keys(outputAddressAmounts).reduce((matchFound, outputAddress) => matchFound || outputAddress in inputAddressAmounts, false);
	if (outputAddressInInputAddresses) {
		warnings.push('Addresses are being reused');
	}

	return {
		inputAddressAmounts,
		outputAddressAmounts,
		warnings,
	};
}

export function getTransactionInfoString(tx: Transaction): string {
	assert(tx instanceof Transaction);

	const transactionInfoObject = getTransactionInfoObject(tx);
	const indent = '   ';
	let str = '';

	if (transactionInfoObject.warnings.length) {
		for (const warning of transactionInfoObject.warnings) {
			str += `Warning: ${warning}.\n`;
		}
		str += '\n';
	}

	str += 'Input address amounts:';
	for (const [address, amount] of Object.entries(transactionInfoObject.inputAddressAmounts)) {
		str += `\n${indent}${address}: ${amount || 'Unknown amount'}.`;
	}

	str += '\n\nOutput address amounts:';
	for (const [address, amount] of Object.entries(transactionInfoObject.outputAddressAmounts)) {
		str += `\n${indent}${address}: ${amount}.`;
	}

	return str;
}

function varIntSize(value: number): number {
	if (value > 0xffffffff) {
		return 9;
	}
	if (value > 0xffff) {
		return 5;
	}
	if (value >= 253) {
		return 3;
	}
	return 1;
}

function estimateInputSize(script: string): number {
	const lockingScript = lockingScriptFromHex(script);
	let unlockingScriptLength = 0;
	if (isP2PKHOutScript(lockingScript)) {
		unlockingScriptLength = MAX_P2PKH_UNLOCKING_SCRIPT_LENGTH;
	} else if (isP2PKOutScript(lockingScript)) {
		unlockingScriptLength = MAX_P2PK_UNLOCKING_SCRIPT_LENGTH;
	}
	return 40 + varIntSize(unlockingScriptLength) + unlockingScriptLength;
}

function estimateOutputSize(script: string): number {
	const scriptLength = script.length / 2;
	return 8 + varIntSize(scriptLength) + scriptLength;
}

function estimateFee(inputScripts: string[], outputScripts: string[], feePerKb: number): number {
	let size = 4 + 4;
	size += varIntSize(inputScripts.length);
	size += varIntSize(outputScripts.length);
	for (const script of inputScripts) {
		size += estimateInputSize(script);
	}
	for (const script of outputScripts) {
		size += estimateOutputSize(script);
	}
	return Math.ceil(size / 1000 * feePerKb);
}

function assertSupportedInputScript(script: string): void {
	const lockingScript = lockingScriptFromHex(script);
	if (!isP2PKHOutScript(lockingScript) && !isP2PKOutScript(lockingScript)) {
		throw new Error('Unsupported input script type. Only P2PKH and P2PK inputs can be signed.');
	}
}

export function createUnsignedTransaction(settings: UnsignedTransactionSettings): Transaction {
	const utxos = settings.utxos;
	if (!Array.isArray(utxos)) {
		throw new Error('UTXOs must be an array.');
	}
	if (!utxos.length) {
		throw new Error('At least one UTXO is required.');
	}
	const normalizedUtxos = utxos.map(normalizeUTXOForCreation);
	normalizedUtxos.forEach(utxo => assertSupportedInputScript(utxo.script));
	const outputAddressesAndAmounts = settings.outputAddressesAndAmounts;
	if (!Array.isArray(outputAddressesAndAmounts)) {
		throw new Error('Output addresses and amounts must be an array.');
	}
	if (!outputAddressesAndAmounts.length) {
		throw new Error('At least one output address is required.');
	}
	if (outputAddressesAndAmounts[outputAddressesAndAmounts.length - 1].satoshis !== undefined) {
		throw new Error('The last output address is the change address and must not have an amount.');
	}

	const nLockTime = settings.nLockTime ?? 0;
	validateUInt32(nLockTime, 'nLockTime');

	const requestedFeePerKb = settings.feePerKb;
	if (requestedFeePerKb !== undefined) {
		validateFeePerKb(requestedFeePerKb);
	}

	const uniqueUtxos: UTXO[] = [];
	const seenOutpoints = new Set<string>();
	for (const utxo of normalizedUtxos) {
		const outpointKey = getInputOutpointKey(utxo.txid, utxo.outputIndex);
		if (seenOutpoints.has(outpointKey)) {
			continue;
		}
		seenOutpoints.add(outpointKey);
		uniqueUtxos.push(utxo);
	}

	const totalAmount = uniqueUtxos.reduce((t, utxo) => t + utxo.satoshis, 0);
	console.log(`Total amount from UTXOs: ${totalAmount}.`);
	assert(totalAmount);

	const changeAddress = outputAddressesAndAmounts[outputAddressesAndAmounts.length - 1].address;
	const spendingOutputs = outputAddressesAndAmounts.slice(0, -1);
	const changeLockingScript = lockingScriptFromAddress(changeAddress);

	let explicitTotalAmount = 0;
	for (const addressAndAmount of spendingOutputs) {
		if (!addressAndAmount.address) {
			throw new Error('Each output must have an address.');
		}
		if (addressAndAmount.satoshis !== undefined) {
			assertOutputSatoshis(addressAndAmount.satoshis);
		}
		explicitTotalAmount += addressAndAmount.satoshis ?? 0;
	}
	if (explicitTotalAmount > totalAmount) {
		throw new Error(`Output amounts (${explicitTotalAmount}) exceed the total input amount (${totalAmount}).`);
	}

	const outputsWithoutAmount = outputAddressesAndAmounts.filter(addressAndAmount => addressAndAmount.satoshis === undefined);
	assert(outputsWithoutAmount.length);
	const amountRemainingForOutputsWithoutAmount = totalAmount - explicitTotalAmount;
	const splitAmount = Math.floor(amountRemainingForOutputsWithoutAmount / outputsWithoutAmount.length);
	if (outputsWithoutAmount.length > 1 && splitAmount <= 0) {
		throw new Error(`Insufficient funds: ${amountRemainingForOutputsWithoutAmount} satoshis remain for ${outputsWithoutAmount.length} outputs without amounts.`);
	}
	assert(splitAmount <= Number.MAX_SAFE_INTEGER);

	// Attach claimed source-output stubs so the returned transaction is
	// self-contained for fee, display, and EF helpers. signTransaction
	// detaches them while signing because the stubs cannot reproduce the real
	// source transaction ID.
	const inputs: TransactionInput[] = [];
	const sourceOutputs = new Map<string, SourceOutput>();
	for (const utxo of uniqueUtxos) {
		const txid = utxo.txid.toLowerCase();
		inputs.push({
			sourceTXID: txid,
			sourceOutputIndex: utxo.outputIndex,
			sourceTransaction: sourceTransactionStub(
				utxo.outputIndex,
				utxo.satoshis,
				lockingScriptFromHex(utxo.script),
			),
			sequence: DEFAULT_SEQUENCE,
			unlockingScript: new UnlockingScript([]),
		});
		sourceOutputs.set(getInputOutpointKey(txid, utxo.outputIndex), {
			satoshis: utxo.satoshis,
			script: utxo.script,
		});
	}

	// nLockTime is only enforced when at least one input is non-final.
	if (nLockTime !== 0) {
		inputs[0].sequence = NON_FINAL_SEQUENCE;
	}

	const outputs: TransactionOutput[] = [];
	const outputScripts: string[] = [];
	spendingOutputs.forEach(addressAndAmount => {
		const address = addressAndAmount.address;
		const amount = addressAndAmount.satoshis !== undefined ? addressAndAmount.satoshis : splitAmount;
		const lockingScript = lockingScriptFromAddress(address);
		outputs.push({ satoshis: amount, lockingScript });
		outputScripts.push(lockingScript.toHex());
	});

	const inputAmount = uniqueUtxos.reduce((t, utxo) => t + utxo.satoshis, 0);
	const outputAmount = outputs.reduce((t, output) => t + (output.satoshis ?? 0), 0);
	const feePerKb = requestedFeePerKb ?? DEFAULT_FEE_PER_KB;
	const inputScripts = uniqueUtxos.map(utxo => utxo.script);

	// Estimate with a change output first. If that leaves no positive change,
	// fall back to the smaller transaction without one and check that the
	// remaining amount still covers its fee.
	const feeWithChange = estimateFee(inputScripts, [...outputScripts, changeLockingScript.toHex()], feePerKb);
	const changeAmount = inputAmount - outputAmount - feeWithChange;
	if (changeAmount > 0) {
		outputs.push({ satoshis: changeAmount, lockingScript: changeLockingScript });
	} else {
		const feeWithoutChange = estimateFee(inputScripts, outputScripts, feePerKb);
		const remainingAmount = inputAmount - outputAmount;
		if (remainingAmount < feeWithoutChange) {
			throw new Error(`Insufficient funds: outputs plus the ${feeWithoutChange} satoshi fee exceed the ${inputAmount} satoshi input amount by ${feeWithoutChange - remainingAmount} satoshi.`);
		}
	}

	if (outputs.length === 0) {
		throw new Error('Insufficient funds: the transaction would have no outputs.');
	}

	const tx = new Transaction(1, inputs, outputs, nLockTime);
	transactionSourceOutputs.set(tx, sourceOutputs);
	return tx;
}

export function transactionHasUnlockingScripts(tx: Transaction): boolean {
	assert(tx instanceof Transaction);
	return tx.inputs.length > 0 && tx.inputs.every(input => (input.unlockingScript?.toHex().length ?? 0) > 0);
}

export function getP2PKHOutputsAsUTXOs(tx: Transaction): UTXOWithAddress[] {
	assert(tx instanceof Transaction);
	if (!transactionHasUnlockingScripts(tx)) {
		throw new Error('Transaction must be signed before extracting UTXOs.');
	}
	assert(Array.isArray(tx.outputs));

	const txid = tx.id('hex') as string;
	const utxos = tx.outputs
		.map((output, outputIndex) => {
			if (!isP2PKHOutScript(output.lockingScript)) {
				return null;
			}
			if (typeof output.satoshis !== 'number' || !Number.isSafeInteger(output.satoshis)) {
				throw new Error(`Output ${outputIndex} has an invalid satoshi amount.`);
			}
			if (!output.satoshis) {
				return null;
			}
			const address = getAddressFromScript(output.lockingScript, false);
			assert(address);
			return {
				address,
				txid,
				outputIndex,
				script: output.lockingScript.toHex(),
				satoshis: output.satoshis,
			};
		})
		.filter((output): output is UTXOWithAddress => !!output);

	checkPlainUTXOs(utxos);
	return utxos;
}

export function getP2PKHOutputsForAddressesAsUTXOs(tx: Transaction, addresses: Set<string>): UTXOWithAddress[] {
	assert(tx instanceof Transaction);
	assert(addresses instanceof Set);
	assert(Array.isArray(tx.outputs));
	return getP2PKHOutputsAsUTXOs(tx).filter(utxo => addresses.has(utxo.address));
}

export function getP2PKHOutputsForAddressesFromTransactionsAsUTXOs(txs: Transaction[], addresses: Set<string>): UTXOWithAddress[] {
	assert(Array.isArray(txs));
	assert(addresses instanceof Set);
	const allUTXOs: UTXOWithAddress[] = [];
	txs.forEach(tx => {
		assert(tx instanceof Transaction);
		assert(Array.isArray(tx.outputs));
		allUTXOs.push(...getP2PKHOutputsForAddressesAsUTXOs(tx, addresses));
	});
	return allUTXOs;
}

function createP2PKUnlock(privateKey: PrivateKey, sourceSatoshis: number, lockingScript: LockingScript): {
	sign: (tx: Transaction, inputIndex: number) => Promise<UnlockingScript>;
	estimateLength: () => Promise<number>;
} {
	const p2pkhUnlock = new P2PKH().unlock(privateKey, 'all', false, sourceSatoshis, lockingScript);
	return {
		sign: async (tx, inputIndex) => {
			const script = await p2pkhUnlock.sign(tx, inputIndex);
			return new UnlockingScript([script.chunks[0]]);
		},
		estimateLength: async () => 74,
	};
}

function validateSignedTransaction(tx: Transaction, sourceOutputs: SourceOutput[]): void {
	if (tx.outputs.length === 0) {
		throw new Error('Transaction must have at least one output');
	}

	for (const output of tx.outputs) {
		if (typeof output.satoshis !== 'number' || !Number.isSafeInteger(output.satoshis) || output.satoshis < 0) {
			throw new Error('Output satoshis are invalid');
		}
	}

	let inputAmount = 0;
	for (let index = 0; index < tx.inputs.length; index++) {
		inputAmount += sourceOutputs[index].satoshis;
	}
	let outputAmount = 0;
	for (const output of tx.outputs) {
		outputAmount += output.satoshis!;
	}
	if (outputAmount > inputAmount) {
		throw new Error('Transaction has more output than input');
	}

	// Guard against signing a pasted transaction with an unexpectedly large fee.
	const fee = inputAmount - outputAmount;
	const estimatedFee = estimateFee(
		sourceOutputs.map(sourceOutput => sourceOutput.script),
		tx.outputs.map(output => output.lockingScript.toHex()),
		DEFAULT_FEE_PER_KB,
	);
	const feeLimit = Math.floor(FEE_SECURITY_MARGIN * estimatedFee);
	if (fee > feeLimit) {
		throw new Error(`Transaction fee (${fee}) is too large. The safety limit is ${feeLimit} satoshis.`);
	}

	// Non-empty scripts may have come from a pasted partially signed transaction,
	// so verify each spend instead of trusting the script shape or existence.
	for (let index = 0; index < tx.inputs.length; index++) {
		const input = tx.inputs[index];
		const unlockingScript = input.unlockingScript;
		if (!unlockingScript || unlockingScript.toHex().length === 0) {
			throw new Error('Some inputs have not been fully signed');
		}

		const sourceTXID = getInputSourceTXID(input);
		if (sourceTXID === undefined) {
			throw new Error(`Input ${index} is missing its source transaction ID`);
		}

		const sourceOutput = sourceOutputs[index];
		try {
			new Spend({
				sourceTXID,
				sourceOutputIndex: input.sourceOutputIndex,
				sourceSatoshis: sourceOutput.satoshis,
				lockingScript: lockingScriptFromHex(sourceOutput.script),
				transactionVersion: tx.version,
				otherInputs: [],
				allInputs: tx.inputs,
				outputs: tx.outputs,
				inputIndex: index,
				unlockingScript,
				inputSequence: input.sequence ?? DEFAULT_SEQUENCE,
				lockTime: tx.lockTime,
			}).validateJavaScript();
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			throw new Error(`Script verification failed for input ${index}: ${message}`);
		}
	}
}

export async function signTransaction(tx: Transaction, privateKeys: PrivateKey[]): Promise<void> {
	const sourceOutputs: SourceOutput[] = [];
	for (const input of tx.inputs) {
		const sourceOutput = getSourceOutputForInput(tx, input);
		if (!sourceOutput) {
			throw new Error('Not all utxo information is available to sign the transaction.');
		}
		if (input.sourceTransaction !== undefined
			&& !sourceTransactionStubs.has(input.sourceTransaction)
			&& input.sourceTXID !== undefined
			&& input.sourceTXID.toLowerCase() !== input.sourceTransaction.id('hex').toLowerCase()) {
			throw new Error('The input sourceTXID does not match the input sourceTransaction.');
		}
		sourceOutputs.push(sourceOutput);
	}

	for (let index = 0; index < tx.inputs.length; index++) {
		const input = tx.inputs[index];
		const sourceOutput = sourceOutputs[index];
		const lockingScript = lockingScriptFromHex(sourceOutput.script);
		if (isP2PKHOutScript(lockingScript)) {
			const expectedHash = getP2PKHPubkeyHash(lockingScript);
			for (const privateKey of privateKeys) {
				const hash = privateKey.toPublicKey().toHash() as number[];
				if (pubkeyHashEquals(hash, expectedHash)) {
					input.unlockingScriptTemplate = new P2PKH().unlock(privateKey, 'all', false, sourceOutput.satoshis, lockingScript);
					break;
				}
			}
		} else if (isP2PKOutScript(lockingScript)) {
			const expectedPubkey = getP2PKPubkey(lockingScript);
			for (const privateKey of privateKeys) {
				const pubkey = privateKey.toPublicKey().toDER() as number[];
				if (pubkeyEquals(pubkey, expectedPubkey)) {
					input.unlockingScriptTemplate = createP2PKUnlock(privateKey, sourceOutput.satoshis, lockingScript);
					break;
				}
			}
		} else {
			throw new Error('Unsupported script type for signing');
		}
	}

	// SDK source transaction snapshots require the source transaction's real ID.
	// Unsigned source stubs only carry a claimed outpoint, so detach them while
	// signing and use the explicit source details already stored in the templates.
	const sourceTransactions = tx.inputs.map(input => input.sourceTransaction);
	for (const input of tx.inputs) {
		const sourceTXID = getInputSourceTXID(input);
		if (sourceTXID !== undefined) {
			input.sourceTXID = sourceTXID;
		}
		input.sourceTransaction = undefined;
	}

	try {
		await tx.sign();
	} finally {
		tx.inputs.forEach((input, index) => {
			input.sourceTransaction = sourceTransactions[index];
		});
	}

	validateSignedTransaction(tx, sourceOutputs);
}

export function privateKeyFromString(str: string): PrivateKey {
	if (isHex(str)) {
		return PrivateKey.fromHex(str);
	}
	return PrivateKey.fromWif(str);
}

export function privateKeysTextAreaValueToArrayOfPrivateKeys(privateKeysText: string): PrivateKey[] {
	return splitStringFromNewLineAndComma(privateKeysText).map(privateKeyFromString);
}

export { normalizeUTXOForCreation };
