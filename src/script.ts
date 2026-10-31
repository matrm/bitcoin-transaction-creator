import { Hash, LockingScript, OP, P2PKH, Point, Script, Utils } from '@bsv/sdk';

type ParsedAddress = {
	prefix: number;
	hash: number[];
};

// Scripts themselves do not encode mainnet vs testnet. Keep the network prefix
// on scripts created from an address so they can round-trip back to that address.
const scriptAddressPrefixes = new WeakMap<Script, number>();

function hexToBytes(hex: string): number[] {
	const bytes: number[] = [];
	for (let i = 0; i < hex.length; i += 2) {
		bytes.push(parseInt(hex.slice(i, i + 2), 16));
	}
	return bytes;
}

function arraysEqual(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
	if (a.length !== b.length) {
		return false;
	}
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) {
			return false;
		}
	}
	return true;
}

function isSmallIntOpcode(opcode: number): boolean {
	return opcode === OP.OP_0 || (opcode >= OP.OP_1 && opcode <= OP.OP_16);
}

function isValidPubkey(pubkey: number[] | undefined): pubkey is number[] {
	if (!pubkey || !pubkey.length) {
		return false;
	}
	const version = pubkey[0];
	if ((version === 0x04 || version === 0x06 || version === 0x07) && pubkey.length === 65) {
		return true;
	}
	return (version === 0x02 || version === 0x03) && pubkey.length === 33;
}

function isValidPubkeyPoint(pubkey: number[] | undefined): pubkey is number[] {
	if (!isValidPubkey(pubkey)) {
		return false;
	}
	try {
		Point.fromDER(pubkey);
		return true;
	} catch {
		return false;
	}
}

// Loose check used to recognize single-signature scripts. Address extraction
// should keep working for historical transactions with non-strict signatures.
function isSignatureDER(data: number[] | undefined): data is number[] {
	return !!data && data.length > 0 && data[0] === 0x30;
}

// Multisig inputs have no public key to anchor their script, so apply the
// strict checksig encoding the SDK enforces by default. This checks DER
// encoding only, not the sighash value or the low-S rule.
function isTxDERSignature(data: number[] | undefined): data is number[] {
	if (!data || data.length < 9 || data.length > 73) {
		return false;
	}
	if (data[0] !== 0x30 || data[1] !== data.length - 3) {
		return false;
	}
	const rLength = data[3];
	if (rLength === 0 || 5 + rLength >= data.length) {
		return false;
	}
	const sLength = data[5 + rLength];
	if (rLength + sLength + 7 !== data.length) {
		return false;
	}
	const rStart = 4;
	if (data[2] !== 0x02 || (data[rStart] & 0x80) !== 0) {
		return false;
	}
	if (rLength > 1 && data[rStart] === 0 && (data[rStart + 1] & 0x80) === 0) {
		return false;
	}
	const sStart = 6 + rLength;
	if (data[sStart - 2] !== 0x02 || sLength === 0) {
		return false;
	}
	if ((data[sStart] & 0x80) !== 0) {
		return false;
	}
	return sLength === 1 || data[sStart] !== 0 || (data[sStart + 1] & 0x80) !== 0;
}

export function parseAddress(address: string): ParsedAddress {
	const decoded = Utils.fromBase58Check(address);
	const prefix = decoded.prefix as number[];
	const data = decoded.data as number[];
	if (prefix.length !== 1 || data.length !== 20) {
		throw new Error(`Invalid address "${address}"`);
	}
	const prefixNumber = prefix[0];
	// P2SH outputs are invalid in BSV post-Genesis, and this app does not sign
	// P2SH inputs, so only P2PKH addresses are supported.
	if (prefixNumber === 0x05 || prefixNumber === 0xc4) {
		throw new Error(`P2SH addresses are not supported: "${address}". Use a P2PKH address.`);
	}
	if (prefixNumber !== 0x00 && prefixNumber !== 0x6f) {
		throw new Error(`Invalid address "${address}"`);
	}
	return { prefix: prefixNumber, hash: data };
}

export function checkAndFormatAddressString(address: string): string {
	const parsed = parseAddress(address);
	return Utils.toBase58Check(parsed.hash, [parsed.prefix]);
}

export function lockingScriptFromAddress(address: string): LockingScript {
	const parsed = parseAddress(address);
	const script = new P2PKH().lock(parsed.hash);
	scriptAddressPrefixes.set(script, parsed.prefix);
	return script;
}

export function lockingScriptFromHex(hex: string): LockingScript {
	return new LockingScript(Script.fromHex(hex).chunks);
}

export function isP2PKHOutScript(script: Script): boolean {
	const hex = script.toHex();
	return hex.length === 50 && hex.startsWith('76a914') && hex.endsWith('88ac');
}

export function isP2SHOutScript(script: Script): boolean {
	const hex = script.toHex();
	return hex.length === 46 && hex.startsWith('a914') && hex.endsWith('87');
}

export function isP2PKOutScript(script: Script): boolean {
	const chunks = script.chunks;
	return chunks.length === 2
		&& isValidPubkeyPoint(chunks[0].data)
		&& chunks[1].op === OP.OP_CHECKSIG;
}

function isPushOnlyBytes(bytes: Uint8Array, start: number): boolean {
	let offset = start;
	while (offset < bytes.length) {
		const opcode = bytes[offset++];
		if (opcode > OP.OP_16) {
			return false;
		}
		let dataLength = 0;
		if (opcode > 0 && opcode < OP.OP_PUSHDATA1) {
			dataLength = opcode;
		} else if (opcode === OP.OP_PUSHDATA1) {
			if (offset >= bytes.length) {
				return false;
			}
			dataLength = bytes[offset++];
		} else if (opcode === OP.OP_PUSHDATA2) {
			if (offset + 2 > bytes.length) {
				return false;
			}
			dataLength = bytes[offset] + bytes[offset + 1] * 0x100;
			offset += 2;
		} else if (opcode === OP.OP_PUSHDATA4) {
			if (offset + 4 > bytes.length) {
				return false;
			}
			dataLength = bytes[offset]
				+ bytes[offset + 1] * 0x100
				+ bytes[offset + 2] * 0x10000
				+ bytes[offset + 3] * 0x1000000;
			offset += 4;
		}
		if (offset + dataLength > bytes.length) {
			return false;
		}
		offset += dataLength;
	}
	return true;
}

export function isDataOutScript(script: Script): boolean {
	const bytes = script.toUint8Array();
	return bytes.length > 0 && bytes[0] === OP.OP_RETURN && isPushOnlyBytes(bytes, 1);
}

export function isSafeDataOutScript(script: Script): boolean {
	const bytes = script.toUint8Array();
	return bytes.length > 1 && bytes[0] === OP.OP_0 && bytes[1] === OP.OP_RETURN && isPushOnlyBytes(bytes, 2);
}

function isMultisigOutScript(script: Script): boolean {
	const chunks = script.chunks;
	if (chunks.length <= 3 || !isSmallIntOpcode(chunks[0].op)) {
		return false;
	}
	if (!chunks.slice(1, chunks.length - 2).every(chunk => chunk.data !== undefined)) {
		return false;
	}
	return isSmallIntOpcode(chunks[chunks.length - 2].op)
		&& chunks[chunks.length - 1].op === OP.OP_CHECKMULTISIG;
}

function isP2PKHInScript(script: Script): boolean {
	const chunks = script.chunks;
	return chunks.length === 2
		&& isSignatureDER(chunks[0].data)
		&& isValidPubkey(chunks[1].data);
}

function isP2PKInScript(script: Script): boolean {
	const chunks = script.chunks;
	return chunks.length === 1 && isSignatureDER(chunks[0].data);
}

function isMultisigInScript(script: Script): boolean {
	const chunks = script.chunks;
	return chunks.length >= 2
		&& chunks[0].op === OP.OP_0
		&& chunks.slice(1).every(chunk => isTxDERSignature(chunk.data));
}

function isP2SHInScript(script: Script): boolean {
	const chunks = script.chunks;
	if (chunks.length <= 1) {
		return false;
	}
	const redeemScriptData = chunks[chunks.length - 1].data;
	if (!redeemScriptData) {
		return false;
	}
	try {
		const redeemScript = Script.fromBinary(redeemScriptData);
		return isStandardOutputScript(redeemScript);
	} catch {
		return false;
	}
}

export function isStandardOutputScript(script: Script): boolean {
	return isP2PKOutScript(script)
		|| isP2PKHOutScript(script)
		|| isMultisigOutScript(script)
		|| isP2SHOutScript(script)
		|| isDataOutScript(script)
		|| isSafeDataOutScript(script);
}

export function isStandardInputScript(script: Script): boolean {
	return isP2PKInScript(script)
		|| isP2PKHInScript(script)
		|| isMultisigInScript(script)
		|| isP2SHInScript(script);
}

export function isStandardScript(script: Script, isInput: boolean): boolean {
	return isInput ? isStandardInputScript(script) : isStandardOutputScript(script);
}

export function getP2PKHPubkeyHash(script: Script): number[] {
	const hex = script.toHex();
	if (!isP2PKHOutScript(script)) {
		throw new Error('Script is not a pay to public key hash output');
	}
	return hexToBytes(hex.slice(6, 46));
}

export function getP2SHHash(script: Script): number[] {
	const hex = script.toHex();
	if (!isP2SHOutScript(script)) {
		throw new Error('Script is not a pay to script hash output');
	}
	return hexToBytes(hex.slice(4, 44));
}

export function getP2PKPubkey(script: Script): number[] {
	if (!isP2PKOutScript(script)) {
		throw new Error('Script is not a pay to public key output');
	}
	return script.chunks[0].data!;
}

export function getAddressFromScript(script: Script, isInput: boolean): string | false {
	if (!isInput) {
		const addressPrefix = scriptAddressPrefixes.get(script);
		if (isP2PKHOutScript(script)) {
			return Utils.toBase58Check(getP2PKHPubkeyHash(script), [addressPrefix === 0x6f ? 0x6f : 0x00]);
		}
		if (isP2SHOutScript(script)) {
			return Utils.toBase58Check(getP2SHHash(script), [addressPrefix === 0xc4 ? 0xc4 : 0x05]);
		}
		return false;
	}

	if (isP2PKHInScript(script)) {
		const pubkey = script.chunks[1].data!;
		return Utils.toBase58Check(Hash.hash160(pubkey), [0x00]);
	}
	if (isP2SHInScript(script)) {
		const redeemScript = script.chunks[script.chunks.length - 1].data!;
		return Utils.toBase58Check(Hash.hash160(redeemScript), [0x05]);
	}
	return false;
}

export function pubkeyHashEquals(pubkeyHash: ArrayLike<number>, expected: ArrayLike<number>): boolean {
	return arraysEqual(pubkeyHash, expected);
}

export function pubkeyEquals(pubkey: ArrayLike<number>, expected: ArrayLike<number>): boolean {
	return arraysEqual(pubkey, expected);
}
