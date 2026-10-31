import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { P2PKH, Transaction, UnlockingScript } from '@bsv/sdk';
import { lockingScriptFromHex } from './script.js';
import {
	checkAndFormatPlainUTXO,
	checkPlainUTXO,
	createUnsignedTransaction,
	getP2PKHOutputsAsUTXOs,
	getTransactionInfoString,
	normalizeUTXOForCreation,
	privateKeyFromString,
	signTransaction,
	stringToTransaction,
	transactionHasUnlockingScripts,
	transactionToDisplayObject,
	transactionToEFHex,
} from './transaction.js';
import type { AddressAndAmount, UTXOWithAddress } from './types.js';

const KEY_1_WIF = 'KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn';
const KEY_3_HEX = '0000000000000000000000000000000000000000000000000000000000000003';
const KEY_1_ADDRESS = '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH';
const KEY_2_ADDRESS = '1cMh228HTCiwS8ZsaakH8A8wze1JR5ZsP';
const KEY_3_ADDRESS = '1CUNEBjYrCn2y1SdiUMohaKUi4wpP326Lb';
const KEY_1_SCRIPT = '76a914751e76e8199196d454941c45d1b3a323f1433bd688ac';
const KEY_2_SCRIPT = '76a91406afd46bcdfd22ef94ac122aa11f241244a37ecc88ac';
const KEY_3_SCRIPT = '76a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88ac';
const KEY_1_P2PK_SCRIPT = '210279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798ac';
const P2SH_SCRIPT = `a914${'11'.repeat(20)}87`;
const P2SH_ADDRESS = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';

const UTXOS: UTXOWithAddress[] = [
	{ address: KEY_1_ADDRESS, txid: '0'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 10000 },
	{ address: KEY_1_ADDRESS, txid: '1'.repeat(64), outputIndex: 1, script: KEY_1_SCRIPT, satoshis: 25000 },
];

const EXPECTED_UNSIGNED_EF = '010000000000000000ef0200000000000000000000000000000000000000000000000000000000000000000000000000ffffffff10270000000000001976a914751e76e8199196d454941c45d1b3a323f1433bd688ac11111111111111111111111111111111111111111111111111111111111111110100000000ffffffffa8610000000000001976a914751e76e8199196d454941c45d1b3a323f1433bd688ac0388130000000000001976a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88ac983a0000000000001976a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88accb390000000000001976a91406afd46bcdfd22ef94ac122aa11f241244a37ecc88ac00000000';
const EXPECTED_ZERO_FEE_EF = '010000000000000000ef0200000000000000000000000000000000000000000000000000000000000000000000000000ffffffff10270000000000001976a914751e76e8199196d454941c45d1b3a323f1433bd688ac11111111111111111111111111111111111111111111111111111111111111110100000000ffffffffa8610000000000001976a914751e76e8199196d454941c45d1b3a323f1433bd688ac0288130000000000001976a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88ac30750000000000001976a91406afd46bcdfd22ef94ac122aa11f241244a37ecc88ac00000000';
const EXPECTED_P2PK_EF = '010000000000000000ef0133333333333333333333333333333333333333333333333333333333333333330000000000ffffffffa08601000000000023210279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798ac0250c30000000000001976a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88acefc20000000000001976a91406afd46bcdfd22ef94ac122aa11f241244a37ecc88ac00000000';

const EXPECTED_SIGNED_HEX = '01000000020000000000000000000000000000000000000000000000000000000000000000000000006a47304402206384edd1c7a49ac269efcfad27157c8b0de6a11cd4b45417bc9c231af1cbbf8c022078fcf6281dd2541388da51b79a46d93f733029e9e63dece8f3d6777de6ca3b5241210279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798ffffffff1111111111111111111111111111111111111111111111111111111111111111010000006a473044022000d45d0aaa1f7334ce615779fdf9433f07f6f07add9dbc2de09b87dfc00f87d1022056328af687719ef4e10abbd45e817b6ffb6c4b1e756113d1afaf6e0cc9683eb341210279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798ffffffff0388130000000000001976a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88ac983a0000000000001976a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88accb390000000000001976a91406afd46bcdfd22ef94ac122aa11f241244a37ecc88ac00000000';
const EXPECTED_SIGNED_ID = '44cf819d0c2f0df9b008961dc11abe0573fd966e9a4d91cbc6256235955b4dd9';

const EXPECTED_P2PK_SIGNED_HEX = '0100000001333333333333333333333333333333333333333333333333333333333333333300000000494830450221008c900fadd5137032c049a2cb1503aa60f2bafad963a3dda95b4c4cbda473fdcb022014dae904a61e78fcf3e858e0fa187e16ad92a0239c342d731fc5b4410d42beba41ffffffff0250c30000000000001976a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88acefc20000000000001976a91406afd46bcdfd22ef94ac122aa11f241244a37ecc88ac00000000';

const EXPECTED_BEEF_HEX = '0100beef0002010000000200000000000000000000000000000000000000000000000000000000000000000000000000ffffffff11111111111111111111111111111111111111111111111111111111111111110100000000ffffffff0388130000000000001976a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88ac922d0000000000001976a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88acd2460000000000001976a91406afd46bcdfd22ef94ac122aa11f241244a37ecc88ac000000000001000000013d05730cc8cd766d122ca195bfd1b0548d1f9acbe279a02eff41190ee5c5228b0000000000ffffffff01a00f0000000000001976a914751e76e8199196d454941c45d1b3a323f1433bd688ac0000000000';
const EXPECTED_ATOMIC_BEEF_HEX = '01010101ee774ba372c8b34823c380e74838a9d6e6bcc6114433e0ec9db4b3c2267e78b80100beef0002010000000200000000000000000000000000000000000000000000000000000000000000000000000000ffffffff11111111111111111111111111111111111111111111111111111111111111110100000000ffffffff0388130000000000001976a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88ac922d0000000000001976a9147dd65592d0ab2fe0d0257d571abf032cd9db93dc88acd2460000000000001976a91406afd46bcdfd22ef94ac122aa11f241244a37ecc88ac000000000001000000013d05730cc8cd766d122ca195bfd1b0548d1f9acbe279a02eff41190ee5c5228b0000000000ffffffff01a00f0000000000001976a914751e76e8199196d454941c45d1b3a323f1433bd688ac0000000000';
const EXPECTED_BEEF_SIGNED_HEX = '01000000013d05730cc8cd766d122ca195bfd1b0548d1f9acbe279a02eff41190ee5c5228b000000006b48304502210084c931705323e36807cd9a44238f4e14320aca56bbf38d91fa9bbe995bfd035702202ea7d58385e4176b36bd2f60080701f3e1ddf2ba5e06dc83db9401a99cdbea83412102f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9ffffffff01a00f0000000000001976a914751e76e8199196d454941c45d1b3a323f1433bd688ac00000000';

beforeEach(() => {
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function getOutputs(): AddressAndAmount[] {
	return [
		{ address: KEY_3_ADDRESS, satoshis: 5000 },
		{ address: KEY_3_ADDRESS },
		{ address: KEY_2_ADDRESS },
	];
}

function createSampleTransaction(extra: { feePerKb?: number; nLockTime?: number } = {}): Transaction {
	return createUnsignedTransaction({ utxos: UTXOS, outputAddressesAndAmounts: getOutputs(), ...extra });
}

function createSdkTransaction(): { source: Transaction; tx: Transaction } {
	const source = new Transaction(1, [], [
		{ satoshis: 10000, lockingScript: lockingScriptFromHex(KEY_1_SCRIPT) },
	], 0);

	const tx = new Transaction(1, [{
		sourceTXID: source.id('hex'),
		sourceOutputIndex: 0,
		sourceTransaction: source,
		sequence: 0xffffffff,
		unlockingScript: new UnlockingScript([]),
	}], [
		{ satoshis: 5000, lockingScript: lockingScriptFromHex(KEY_3_SCRIPT) },
		{ satoshis: 4000, lockingScript: lockingScriptFromHex(KEY_2_SCRIPT) },
	], 0);

	return { source, tx };
}

describe('transaction creation', () => {
	it('exports the unsigned transaction in EF hex', () => {
		const tx = createSampleTransaction();
		expect(transactionToEFHex(tx)).toBe(EXPECTED_UNSIGNED_EF);
		expect(tx.id('hex')).toBe('1d88e181046751df8f98dce0c94a755fd57a0bc16287301e6280d14b76ba29f3');
	});

	it('throws a descriptive error when EF source output information is missing', () => {
		const tx = new Transaction(1, [{
			sourceTXID: 'a'.repeat(64),
			sourceOutputIndex: 0,
			sequence: 0xffffffff,
			unlockingScript: new UnlockingScript([]),
		}], [{ satoshis: 1000, lockingScript: lockingScriptFromHex(KEY_2_SCRIPT) }], 0);
		expect(() => transactionToEFHex(tx)).toThrow('missing its source output');
	});

	it('parses EF without dropping source output information', () => {
		const tx = stringToTransaction(EXPECTED_UNSIGNED_EF);
		expect(tx.inputs.every(input => input.sourceTransaction === undefined)).toBe(true);
		expect(getTransactionInfoString(tx)).toBe(`Warning: Multiple outputs with the same address.

Input address amounts:
   ${KEY_1_ADDRESS}: 35000.

Output address amounts:
   ${KEY_3_ADDRESS}: 20000.
   ${KEY_2_ADDRESS}: 14795.`);
	});

	it('builds a modern display object', () => {
		const tx = stringToTransaction(EXPECTED_UNSIGNED_EF);
		expect(transactionToDisplayObject(tx)).toEqual({
			id: '1d88e181046751df8f98dce0c94a755fd57a0bc16287301e6280d14b76ba29f3',
			version: 1,
			lockTime: 0,
			inputs: [
				{
					sourceTXID: '0'.repeat(64),
					sourceOutputIndex: 0,
					sequence: 4294967295,
					unlockingScript: '',
					sourceSatoshis: 10000,
					sourceScript: KEY_1_SCRIPT,
				},
				{
					sourceTXID: '1'.repeat(64),
					sourceOutputIndex: 1,
					sequence: 4294967295,
					unlockingScript: '',
					sourceSatoshis: 25000,
					sourceScript: KEY_1_SCRIPT,
				},
			],
			outputs: [
				{ satoshis: 5000, lockingScript: KEY_3_SCRIPT },
				{ satoshis: 15000, lockingScript: KEY_3_SCRIPT },
				{ satoshis: 14795, lockingScript: KEY_2_SCRIPT },
			],
		});
	});

	it('does not mutate the output settings', () => {
		const outputs = getOutputs();
		const original = structuredClone(outputs);
		createUnsignedTransaction({ utxos: UTXOS, outputAddressesAndAmounts: outputs });
		expect(outputs).toEqual(original);
	});

	it('deduplicates identical UTXOs before calculating the split amount', () => {
		const utxo: UTXOWithAddress = {
			address: KEY_1_ADDRESS,
			txid: '9'.repeat(64),
			outputIndex: 0,
			script: KEY_1_SCRIPT,
			satoshis: 10000,
		};

		const tx = createUnsignedTransaction({
			utxos: [utxo, { ...utxo }],
			outputAddressesAndAmounts: [
				{ address: KEY_3_ADDRESS },
				{ address: KEY_2_ADDRESS },
			],
		});

		expect(tx.inputs).toHaveLength(1);
		expect(tx.outputs).toHaveLength(2);
		expect(tx.outputs[0].satoshis).toBe(5000);
		expect(tx.outputs[1].satoshis).toBeGreaterThan(0);
	});

	it('splits only the amount left by custom amounts across outputs without amounts', () => {
		const tx = createUnsignedTransaction({
			utxos: [{ txid: '2'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 85000 }],
			outputAddressesAndAmounts: [
				{ address: KEY_3_ADDRESS, satoshis: 30000 },
				{ address: KEY_3_ADDRESS, satoshis: 15000 },
				{ address: KEY_3_ADDRESS },
				{ address: KEY_3_ADDRESS },
				{ address: KEY_2_ADDRESS, satoshis: 25000 },
				{ address: KEY_2_ADDRESS },
			],
		});

		expect(tx.outputs.map(output => output.satoshis)).toEqual([30000, 15000, 5000, 5000, 25000, 4818]);
		expect(tx.outputs.reduce((total, output) => total + (output.satoshis ?? 0), 0)).toBeLessThanOrEqual(85000);
	});

	it('rejects output amounts that exceed the input amount', () => {
		expect(() => createUnsignedTransaction({
			utxos: [{ txid: '3'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 10000 }],
			outputAddressesAndAmounts: [
				{ address: KEY_3_ADDRESS, satoshis: 10001 },
				{ address: KEY_2_ADDRESS },
			],
		})).toThrow(/exceed the total input amount/);
	});

	it('rejects a transaction when the fee leaves a negative change amount', () => {
		expect(() => createUnsignedTransaction({
			utxos: [{ txid: '4'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 10000 }],
			outputAddressesAndAmounts: [
				{ address: KEY_3_ADDRESS, satoshis: 9950 },
				{ address: KEY_2_ADDRESS },
			],
		})).toThrow(/Insufficient funds/);
	});

	it('rejects a transaction when outputs consume the entire input amount', () => {
		expect(() => createUnsignedTransaction({
			utxos: [{ txid: '5'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 10000 }],
			outputAddressesAndAmounts: [
				{ address: KEY_3_ADDRESS, satoshis: 10000 },
				{ address: KEY_2_ADDRESS },
			],
		})).toThrow(/Insufficient funds/);
	});

	it('rejects a transaction when only a change address is given and the fee leaves no outputs', () => {
		expect(() => createUnsignedTransaction({
			utxos: [{ txid: '6'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 90 }],
			outputAddressesAndAmounts: [{ address: KEY_2_ADDRESS }],
		})).toThrow(/no outputs/);
	});

	it('keeps source output data on created inputs', async () => {
		const tx = createSampleTransaction();

		expect(tx.inputs.every(input => input.sourceTransaction !== undefined)).toBe(true);
		expect(tx.getFee()).toBe(205);

		await signTransaction(tx, [privateKeyFromString(KEY_1_WIF)]);

		expect(tx.inputs.every(input => input.sourceTransaction !== undefined)).toBe(true);
		expect(tx.getFee()).toBe(205);

		const reparsed = stringToTransaction(transactionToEFHex(tx));
		expect(reparsed.inputs.map(input => input.sourceTXID)).toEqual(UTXOS.map(utxo => utxo.txid));
		expect(transactionHasUnlockingScripts(reparsed)).toBe(true);
	});

	it('serializes transactions built using SDK source transactions to EF', () => {
		const { source, tx } = createSdkTransaction();

		const parsed = stringToTransaction(transactionToEFHex(tx));

		expect(parsed.inputs[0].sourceTXID).toBe(source.id('hex'));
		expect(transactionToDisplayObject(parsed).inputs[0].sourceSatoshis).toBe(10000);
	});

	it('creates a zero fee transaction when feePerKb is zero', async () => {
		const tx = createUnsignedTransaction({
			utxos: UTXOS,
			outputAddressesAndAmounts: [
				{ address: KEY_3_ADDRESS, satoshis: 5000 },
				{ address: KEY_2_ADDRESS },
			],
			feePerKb: 0,
		});
		expect(transactionToEFHex(tx)).toBe(EXPECTED_ZERO_FEE_EF);
		const parsed = stringToTransaction(transactionToEFHex(tx));
		expect(parsed.outputs.map(output => output.satoshis)).toEqual([5000, 30000]);
		await expect(signTransaction(parsed, [privateKeyFromString(KEY_1_WIF)])).resolves.not.toThrow();
	});

	it('keeps the configured lock time in EF', () => {
		const tx = createSampleTransaction({ nLockTime: 600000 });
		const parsed = stringToTransaction(transactionToEFHex(tx));
		expect(parsed.lockTime).toBe(600000);
		expect(getTransactionInfoString(parsed)).toContain('Warning: Locked until block #600000.');
	});

	it('uses a non-final input sequence when nLockTime is set', () => {
		const tx = createSampleTransaction({ nLockTime: 600000 });
		expect(tx.inputs.some(input => (input.sequence ?? 0xffffffff) < 0xffffffff)).toBe(true);

		const parsed = stringToTransaction(transactionToEFHex(tx));
		expect(parsed.inputs.some(input => (input.sequence ?? 0xffffffff) < 0xffffffff)).toBe(true);
	});

	it('does not report a lock time when all inputs are final', () => {
		const tx = createSampleTransaction();
		tx.lockTime = 600000;

		expect(getTransactionInfoString(tx)).not.toContain('Locked until');
	});

	it('rejects unsupported input scripts at creation', () => {
		expect(() => createUnsignedTransaction({
			utxos: [{
				txid: '7'.repeat(64),
				outputIndex: 0,
				script: P2SH_SCRIPT,
				satoshis: 10000,
			}],
			outputAddressesAndAmounts: [{ address: KEY_2_ADDRESS }],
		})).toThrow(/Unsupported input script type/);
	});

	it('rejects a P2SH recipient address', () => {
		expect(() => createUnsignedTransaction({
			utxos: UTXOS,
			outputAddressesAndAmounts: [
				{ address: P2SH_ADDRESS, satoshis: 5000 },
				{ address: KEY_2_ADDRESS },
			],
		})).toThrow(/P2SH/);
	});

	it('rejects a P2SH change address', () => {
		expect(() => createUnsignedTransaction({
			utxos: UTXOS,
			outputAddressesAndAmounts: [
				{ address: KEY_2_ADDRESS },
				{ address: P2SH_ADDRESS },
			],
		})).toThrow(/P2SH/);
	});

	it('rejects missing UTXOs and outputs with descriptive errors', () => {
		expect(() => createUnsignedTransaction({
			utxos: [],
			outputAddressesAndAmounts: [{ address: KEY_2_ADDRESS }],
		})).toThrow('At least one UTXO is required.');

		expect(() => createUnsignedTransaction({
			utxos: UTXOS,
			outputAddressesAndAmounts: [],
		})).toThrow('At least one output address is required.');

		expect(() => createUnsignedTransaction({
			utxos: UTXOS,
			outputAddressesAndAmounts: [{ address: KEY_2_ADDRESS, satoshis: 1000 }],
		})).toThrow('The last output address is the change address and must not have an amount.');
	});

	it('rejects nLockTime above the uint32 range', () => {
		expect(() => createUnsignedTransaction({
			utxos: UTXOS,
			outputAddressesAndAmounts: getOutputs(),
			nLockTime: 0x1_0000_0000,
		})).toThrow(/nLockTime/);
	});

	it('rejects output indices above the EF allocation limit with a descriptive error', () => {
		expect(() => createUnsignedTransaction({
			utxos: [{ ...UTXOS[0], outputIndex: 0xffffffff }],
			outputAddressesAndAmounts: [{ address: KEY_2_ADDRESS }],
		})).toThrow(/UTXO outputIndex .* must not exceed/);
	});

	it('rejects invalid fee rates instead of creating over-funded outputs', () => {
		for (const feePerKb of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(() => createUnsignedTransaction({
				utxos: UTXOS,
				outputAddressesAndAmounts: getOutputs(),
				feePerKb,
			})).toThrow(/feePerKb/);
		}
	});

	it('rejects fractional output and UTXO amounts', () => {
		expect(() => createUnsignedTransaction({
			utxos: UTXOS,
			outputAddressesAndAmounts: [
				{ address: KEY_3_ADDRESS, satoshis: 1.5 },
				{ address: KEY_2_ADDRESS },
			],
		})).toThrow(/positive safe integer/);

		expect(() => createUnsignedTransaction({
			utxos: [{ ...UTXOS[0], satoshis: 10000.5 }],
			outputAddressesAndAmounts: [{ address: KEY_2_ADDRESS }],
		})).toThrow(/UTXO/);
	});

	it('does not silently truncate an out-of-range lockTime during EF serialization', () => {
		const tx = createSampleTransaction();
		tx.lockTime = 0x1_0000_0000;

		expect(() => transactionToEFHex(tx)).toThrow(/lockTime/);
	});
});

describe('transaction signing', () => {
	it('signs a freshly created transaction', async () => {
		const tx = createSampleTransaction();
		await signTransaction(tx, [privateKeyFromString(KEY_1_WIF)]);
		expect(tx.toHex()).toBe(EXPECTED_SIGNED_HEX);
		expect(tx.id('hex')).toBe(EXPECTED_SIGNED_ID);
	});

	it('signs a transaction built using SDK source transactions', async () => {
		const { tx } = createSdkTransaction();

		await signTransaction(tx, [privateKeyFromString(KEY_1_WIF)]);

		expect(transactionHasUnlockingScripts(tx)).toBe(true);
	});

	it('rejects a transaction whose fee exceeds the safety limit', async () => {
		const tx = createUnsignedTransaction({
			utxos: [{ txid: 'e'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 1000000 }],
			outputAddressesAndAmounts: [
				{ address: KEY_3_ADDRESS, satoshis: 1000 },
				{ address: KEY_2_ADDRESS },
			],
		});
		tx.outputs = [{ satoshis: 1000, lockingScript: lockingScriptFromHex(KEY_3_SCRIPT) }];

		const parsed = stringToTransaction(transactionToEFHex(tx));

		await expect(signTransaction(parsed, [privateKeyFromString(KEY_1_WIF)]))
			.rejects.toThrow(/fee .* too large/i);
	});

	it('signs a parsed EF transaction', async () => {
		const tx = stringToTransaction(EXPECTED_UNSIGNED_EF);
		await signTransaction(tx, [privateKeyFromString(KEY_1_WIF)]);
		expect(tx.toHex()).toBe(EXPECTED_SIGNED_HEX);
		expect(tx.id('hex')).toBe(EXPECTED_SIGNED_ID);
	});

	it('views a signed transaction from hex', () => {
		const tx = stringToTransaction(EXPECTED_SIGNED_HEX);
		expect(getTransactionInfoString(tx)).toBe(`Warning: Multiple outputs with the same address.

Input address amounts:
   ${KEY_1_ADDRESS}: Unknown amount.

Output address amounts:
   ${KEY_3_ADDRESS}: 20000.
   ${KEY_2_ADDRESS}: 14795.`);
	});

	it('signs a P2PK input parsed from EF', async () => {
		const tx = createUnsignedTransaction({
			utxos: [{ txid: '3'.repeat(64), outputIndex: 0, script: KEY_1_P2PK_SCRIPT, satoshis: 100000 }],
			outputAddressesAndAmounts: [
				{ address: KEY_3_ADDRESS, satoshis: 50000 },
				{ address: KEY_2_ADDRESS },
			],
		});
		expect(transactionToEFHex(tx)).toBe(EXPECTED_P2PK_EF);
		const parsed = stringToTransaction(transactionToEFHex(tx));
		await signTransaction(parsed, [privateKeyFromString(KEY_1_WIF)]);
		expect(parsed.toHex()).toBe(EXPECTED_P2PK_SIGNED_HEX);
	});

	it('imports BEEF transactions', async () => {
		const tx = stringToTransaction(EXPECTED_BEEF_HEX);
		expect(tx.id('hex')).toBe('b8787e26c2b3b49dece0334411c6bce6d6a93848e780c32348b3c872a34b77ee');
		expect(getTransactionInfoString(tx)).toContain(`${KEY_3_ADDRESS}: 5000.`);
		await signTransaction(tx, [privateKeyFromString(KEY_3_HEX)]);
		expect(tx.toHex()).toBe(EXPECTED_BEEF_SIGNED_HEX);
	});

	it('imports Atomic BEEF transactions', async () => {
		const tx = stringToTransaction(EXPECTED_ATOMIC_BEEF_HEX);
		expect(tx.id('hex')).toBe('b8787e26c2b3b49dece0334411c6bce6d6a93848e780c32348b3c872a34b77ee');
		expect(getTransactionInfoString(tx)).toContain(`${KEY_3_ADDRESS}: 5000.`);
		await signTransaction(tx, [privateKeyFromString(KEY_3_HEX)]);
		expect(tx.toHex()).toBe(EXPECTED_BEEF_SIGNED_HEX);
	});

	it('signs transactions with one-satoshi outputs', async () => {
		const tx = createUnsignedTransaction({
			utxos: UTXOS,
			outputAddressesAndAmounts: [
				{ address: KEY_3_ADDRESS, satoshis: 1 },
				{ address: KEY_2_ADDRESS },
			],
		});
		const parsed = stringToTransaction(transactionToEFHex(tx));
		await signTransaction(parsed, [privateKeyFromString(KEY_1_WIF)]);
		expect(parsed.outputs[0].satoshis).toBe(1);
		expect(transactionHasUnlockingScripts(parsed)).toBe(true);
	});

	it('does not reject a transaction that is affordable without a change output', async () => {
		const tx = createUnsignedTransaction({
			utxos: [{ txid: '6'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 10000 }],
			outputAddressesAndAmounts: [
				{ address: KEY_3_ADDRESS, satoshis: 9750 },
				{ address: KEY_2_ADDRESS },
				{ address: KEY_2_ADDRESS },
			],
		});
		const parsed = stringToTransaction(transactionToEFHex(tx));
		await signTransaction(parsed, [privateKeyFromString(KEY_1_WIF)]);
		expect(parsed.outputs.map(output => output.satoshis)).toEqual([9750, 125]);
	});

	it('rejects signing a transaction with no outputs', async () => {
		const source = new Transaction(1, [], [
			{ satoshis: 10000, lockingScript: lockingScriptFromHex(KEY_1_SCRIPT) },
		], 0);
		const tx = new Transaction(1, [{
			sourceTXID: source.id('hex'),
			sourceOutputIndex: 0,
			sourceTransaction: source,
			sequence: 0xffffffff,
			unlockingScript: new UnlockingScript([]),
		}], [], 0);

		await expect(signTransaction(tx, [privateKeyFromString(KEY_1_WIF)]))
			.rejects.toThrow(/at least one output/);
	});

	it('rejects an existing signature that does not match the source output', async () => {
		const tx = createUnsignedTransaction({
			utxos: [{ txid: 'a'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 10000 }],
			outputAddressesAndAmounts: [{ address: KEY_2_ADDRESS }],
		});

		tx.inputs[0].unlockingScriptTemplate = new P2PKH().unlock(
			privateKeyFromString(KEY_3_HEX),
			'all',
			false,
			10000,
			lockingScriptFromHex(KEY_1_SCRIPT),
		);
		const sourceTransaction = tx.inputs[0].sourceTransaction;
		tx.inputs[0].sourceTransaction = undefined;
		try {
			await tx.sign();
		} finally {
			tx.inputs[0].sourceTransaction = sourceTransaction;
		}
		tx.inputs[0].unlockingScriptTemplate = undefined;

		await expect(signTransaction(tx, []))
			.rejects.toThrow(/Script verification failed for input 0/);
	});

	it('rejects a corrupted non-empty unlocking script', async () => {
		const tx = createUnsignedTransaction({
			utxos: [{ txid: 'b'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 10000 }],
			outputAddressesAndAmounts: [{ address: KEY_2_ADDRESS }],
		});
		await signTransaction(tx, [privateKeyFromString(KEY_1_WIF)]);

		tx.inputs[0].unlockingScriptTemplate = undefined;
		tx.inputs[0].unlockingScript = new UnlockingScript([{ op: 1, data: [0] }]);

		await expect(signTransaction(tx, []))
			.rejects.toThrow(/Script verification failed for input 0/);
	});

	it('keeps valid existing signatures while signing the remaining inputs', async () => {
		const tx = createUnsignedTransaction({
			utxos: [
				{ txid: 'c'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 10000 },
				{ txid: 'd'.repeat(64), outputIndex: 0, script: KEY_3_SCRIPT, satoshis: 10000 },
			],
			outputAddressesAndAmounts: [
				{ address: KEY_2_ADDRESS, satoshis: 10000 },
				{ address: KEY_2_ADDRESS },
			],
		});
		await signTransaction(tx, [
			privateKeyFromString(KEY_1_WIF),
			privateKeyFromString(KEY_3_HEX),
		]);

		const partiallySigned = stringToTransaction(transactionToEFHex(tx));
		partiallySigned.inputs[1].unlockingScript = new UnlockingScript([]);
		const existingSignature = partiallySigned.inputs[0].unlockingScript!.toHex();

		await signTransaction(partiallySigned, [privateKeyFromString(KEY_3_HEX)]);

		expect(partiallySigned.inputs[0].unlockingScript!.toHex()).toBe(existingSignature);
		expect(transactionHasUnlockingScripts(partiallySigned)).toBe(true);
	});
});

describe('transaction utilities', () => {
	it('extracts UTXOs from a signed transaction', async () => {
		const tx = stringToTransaction(EXPECTED_UNSIGNED_EF);
		await signTransaction(tx, [privateKeyFromString(KEY_1_WIF)]);
		expect(getP2PKHOutputsAsUTXOs(tx)).toEqual([
			{ address: KEY_3_ADDRESS, txid: EXPECTED_SIGNED_ID, outputIndex: 0, script: KEY_3_SCRIPT, satoshis: 5000 },
			{ address: KEY_3_ADDRESS, txid: EXPECTED_SIGNED_ID, outputIndex: 1, script: KEY_3_SCRIPT, satoshis: 15000 },
			{ address: KEY_2_ADDRESS, txid: EXPECTED_SIGNED_ID, outputIndex: 2, script: KEY_2_SCRIPT, satoshis: 14795 },
		]);
	});

	it('rejects extracting UTXOs from an unsigned transaction', () => {
		const tx = createSampleTransaction();
		expect(() => getP2PKHOutputsAsUTXOs(tx)).toThrow('Transaction must be signed before extracting UTXOs.');
	});

	it('keeps testnet addresses when extracting UTXOs from a transaction', async () => {
		const testnetAddress = 'mrCDrCybB6J1vRfbwM5hemdJz73FwDBC8r';
		const tx = createUnsignedTransaction({
			utxos: [{ txid: '8'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 10000 }],
			outputAddressesAndAmounts: [{ address: testnetAddress }],
		});

		await signTransaction(tx, [privateKeyFromString(KEY_1_WIF)]);

		expect(getP2PKHOutputsAsUTXOs(tx).map(utxo => utxo.address)).toEqual([testnetAddress]);
	});

	// The address prefix is only stored on the in-memory locking script, so the
	// normal create, copy EF, and sign workflow falls back to mainnet.
	it.fails('keeps testnet addresses through EF serialization', async () => {
		const testnetAddress = 'mrCDrCybB6J1vRfbwM5hemdJz73FwDBC8r';
		const tx = createUnsignedTransaction({
			utxos: [{ txid: '8'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 10000 }],
			outputAddressesAndAmounts: [{ address: testnetAddress }],
		});

		const parsed = stringToTransaction(transactionToEFHex(tx));
		await signTransaction(parsed, [privateKeyFromString(KEY_1_WIF)]);

		expect(getP2PKHOutputsAsUTXOs(parsed).map(utxo => utxo.address)).toEqual([testnetAddress]);
	});

	it('keeps source outputs tied to outpoints when inputs are reordered', () => {
		const utxos: UTXOWithAddress[] = [
			{ address: KEY_1_ADDRESS, txid: 'a'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 10000 },
			{ address: KEY_2_ADDRESS, txid: 'b'.repeat(64), outputIndex: 0, script: KEY_2_SCRIPT, satoshis: 20000 },
		];

		const tx = createUnsignedTransaction({
			utxos,
			outputAddressesAndAmounts: [
				{ address: KEY_3_ADDRESS },
				{ address: KEY_2_ADDRESS },
			],
		});

		tx.inputs.reverse();

		const parsed = stringToTransaction(transactionToEFHex(tx));

		expect(parsed.inputs.map(input => input.sourceTXID)).toEqual(['b'.repeat(64), 'a'.repeat(64)]);
		expect(transactionToDisplayObject(parsed).inputs.map(input => input.sourceSatoshis)).toEqual([20000, 10000]);
	});

	it('normalizes and validates UTXOs', () => {
		const normalized = normalizeUTXOForCreation({
			txid: '4'.repeat(64).toUpperCase(),
			outputIndex: 0,
			script: KEY_1_SCRIPT.toUpperCase(),
			satoshis: 10000,
		});
		expect(normalized).toEqual({ txid: '4'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 10000 });

		const formatted = checkAndFormatPlainUTXO({
			address: KEY_1_ADDRESS,
			txid: '4'.repeat(64),
			outputIndex: 0,
			script: KEY_1_SCRIPT,
			satoshis: 10000,
		});
		expect(formatted).toEqual({
			address: KEY_1_ADDRESS,
			txid: '4'.repeat(64),
			outputIndex: 0,
			script: KEY_1_SCRIPT,
			satoshis: 10000,
		});

		expect(checkPlainUTXO({ ...formatted, extra: true })).toMatchObject(formatted);
		expect(() => checkPlainUTXO({ ...formatted, script: '' })).toThrow('UTXO must have a hexadecimal script');
	});

	it('returns false for transactions without unlocking scripts', () => {
		expect(transactionHasUnlockingScripts(createSampleTransaction())).toBe(false);
	});

	it('returns true when every input has an unlocking script', async () => {
		const tx = stringToTransaction(EXPECTED_UNSIGNED_EF);
		await signTransaction(tx, [privateKeyFromString(KEY_1_WIF)]);
		expect(transactionHasUnlockingScripts(tx)).toBe(true);
	});

	it('returns false when any input is missing an unlocking script', () => {
		const tx = stringToTransaction(EXPECTED_SIGNED_HEX);
		tx.inputs[0].unlockingScript = undefined;
		expect(transactionHasUnlockingScripts(tx)).toBe(false);
	});

	it('reports non-standard unlocking scripts in EF transactions', () => {
		const tx = createUnsignedTransaction({
			utxos: [{ txid: 'f'.repeat(64), outputIndex: 0, script: KEY_1_SCRIPT, satoshis: 10000 }],
			outputAddressesAndAmounts: [{ address: KEY_2_ADDRESS }],
		});
		tx.inputs[0].unlockingScript = new UnlockingScript([{ op: 0x76 }]);

		expect(getTransactionInfoString(stringToTransaction(tx.toHex()))).toContain('Warning: 1 non standard inputs.');
		expect(getTransactionInfoString(stringToTransaction(transactionToEFHex(tx)))).toContain('Warning: 1 non standard inputs.');
	});

	it('reports non-standard source scripts when an unlocking script is present', () => {
		const source = new Transaction(1, [], [
			{ satoshis: 10000, lockingScript: lockingScriptFromHex('76') },
		], 0);
		const pubkey = privateKeyFromString(KEY_1_WIF).toPublicKey().toDER() as number[];
		const tx = new Transaction(1, [{
			sourceTXID: source.id('hex'),
			sourceOutputIndex: 0,
			sourceTransaction: source,
			sequence: 0xffffffff,
			unlockingScript: new UnlockingScript([
				{ op: 1, data: [0x30] },
				{ op: pubkey.length, data: pubkey },
			]),
		}], [
			{ satoshis: 5000, lockingScript: lockingScriptFromHex(KEY_2_SCRIPT) },
		], 0);

		expect(getTransactionInfoString(tx)).toContain('Warning: 1 non standard inputs.');
		expect(getTransactionInfoString(stringToTransaction(transactionToEFHex(tx)))).toContain('Warning: 1 non standard inputs.');
	});
});
