import { describe, expect, it } from 'vitest';
import { LockingScript, OP, P2PKH, PrivateKey, Script, UnlockingScript, Utils } from '@bsv/sdk';
import {
	checkAndFormatAddressString,
	getAddressFromScript,
	isStandardScript,
	lockingScriptFromAddress,
	parseAddress,
} from './script.js';

const key = PrivateKey.fromHex('0000000000000000000000000000000000000000000000000000000000000001');
const address = '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH';
const scriptHex = '76a914751e76e8199196d454941c45d1b3a323f1433bd688ac';
const p2shAddress = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';
const testnetAddress = 'mrCDrCybB6J1vRfbwM5hemdJz73FwDBC8r';
const testnetP2SHAddress = '2MzQwSSnBHWHqSAqtTVQ6v47XtaisrJa1Vc';

function p2shLockingScript(address: string): LockingScript {
	const hash = Utils.fromBase58Check(address).data as number[];
	return new LockingScript([
		{ op: OP.OP_HASH160 },
		{ op: 20, data: hash },
		{ op: OP.OP_EQUAL },
	]);
}

describe('addresses', () => {
	it('formats mainnet and testnet addresses', () => {
		expect(checkAndFormatAddressString(address)).toBe(address);
		expect(checkAndFormatAddressString(testnetAddress)).toBe(testnetAddress);
	});

	it('rejects invalid addresses', () => {
		expect(() => parseAddress('not an address')).toThrow();
		expect(() => checkAndFormatAddressString('1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMX')).toThrow();
	});

	it('creates P2PKH locking scripts', () => {
		expect(lockingScriptFromAddress(address).toHex()).toBe(scriptHex);
		expect(lockingScriptFromAddress(testnetAddress).toHex()).toBe(scriptHex);
	});

	it('rejects P2SH addresses', () => {
		expect(() => parseAddress(p2shAddress)).toThrow(/P2SH/);
		expect(() => checkAndFormatAddressString(p2shAddress)).toThrow(/P2SH/);
		expect(() => lockingScriptFromAddress(p2shAddress)).toThrow(/P2SH/);
		expect(() => parseAddress(testnetP2SHAddress)).toThrow(/P2SH/);
		expect(() => lockingScriptFromAddress(testnetP2SHAddress)).toThrow(/P2SH/);
	});

	it('derives addresses from P2PKH and P2SH outputs', () => {
		expect(getAddressFromScript(lockingScriptFromAddress(address), false)).toBe(address);
		expect(getAddressFromScript(p2shLockingScript(p2shAddress), false)).toBe(p2shAddress);
		expect(getAddressFromScript(new LockingScript([]), false)).toBe(false);
	});

	it('round-trips testnet P2PKH addresses through locking scripts', () => {
		expect(getAddressFromScript(lockingScriptFromAddress(testnetAddress), false)).toBe(testnetAddress);
	});

	it('derives an address from a P2PKH unlocking script', () => {
		const pubkey = key.toPublicKey().toDER() as number[];
		const signature = [0x30, 0x01];
		const unlockingScript = new UnlockingScript([
			{ op: signature.length, data: signature },
			{ op: pubkey.length, data: pubkey },
		]);
		expect(getAddressFromScript(unlockingScript, true)).toBe(address);
	});
});

describe('scripts', () => {
	it('detects standard output scripts', () => {
		expect(isStandardScript(new P2PKH().lock(address), false)).toBe(true);
		expect(isStandardScript(p2shLockingScript(p2shAddress), false)).toBe(true);
		expect(isStandardScript(new LockingScript([]), false)).toBe(false);

		const dataScript = new LockingScript([
			{ op: OP.OP_RETURN },
			{ op: 3, data: [1, 2, 3] },
		]);
		expect(isStandardScript(dataScript, false)).toBe(true);

		const safeDataScript = new LockingScript([
			{ op: OP.OP_0 },
			{ op: OP.OP_RETURN },
			{ op: 3, data: [1, 2, 3] },
		]);
		expect(isStandardScript(safeDataScript, false)).toBe(true);
	});

	// The SDK stores everything after OP_RETURN in a single chunk, so the
	// push-only check must inspect the serialized script bytes.
	it('does not treat non-push data after OP_RETURN as standard', () => {
		expect(isStandardScript(Script.fromHex('6a51'), false)).toBe(true);
		expect(isStandardScript(Script.fromHex('6a03010203'), false)).toBe(true);
		expect(isStandardScript(Script.fromHex('006a03010203'), false)).toBe(true);
		expect(isStandardScript(Script.fromHex('6a76'), false)).toBe(false);
		expect(isStandardScript(Script.fromHex('006a76'), false)).toBe(false);
	});

	it('rejects P2PK scripts with invalid public keys', () => {
		const invalidCompressedPubkey = `02${'00'.repeat(32)}`;
		expect(isStandardScript(Script.fromHex(`21${invalidCompressedPubkey}ac`), false)).toBe(false);
	});

	it('accepts well-formed transaction signatures in multisig inputs', () => {
		expect(isStandardScript(Script.fromHex('0009300602010102010141'), true)).toBe(true);
	});

	it('rejects malformed transaction signatures in multisig inputs', () => {
		expect(isStandardScript(Script.fromHex('000130'), true)).toBe(false);
		expect(isStandardScript(Script.fromHex('00083006020101020101'), true)).toBe(false);
		expect(isStandardScript(Script.fromHex('0009300502010102010141'), true)).toBe(false);
		expect(isStandardScript(Script.fromHex('000a30070202000102010141'), true)).toBe(false);
		expect(isStandardScript(Script.fromHex('000a30070201010202000141'), true)).toBe(false);
		expect(isStandardScript(Script.fromHex('0009300602010102018141'), true)).toBe(false);
	});
});
