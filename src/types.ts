export type UTXO = {
	txid: string;
	outputIndex: number;
	script: string;
	satoshis: number;
};

export type UTXOWithAddress = UTXO & {
	address: string;
};

export type UTXOWithoutScript = Omit<UTXOWithAddress, 'script'>;

export type AddressAndAmount = {
	address: string;
	satoshis?: number;
};

export type SourceOutput = {
	satoshis: number;
	script: string;
};

export type TransactionDisplayInput = {
	sourceTXID: string;
	sourceOutputIndex: number;
	sequence: number;
	unlockingScript: string;
	sourceSatoshis?: number;
	sourceScript?: string;
};

export type TransactionDisplayOutput = {
	satoshis: number;
	lockingScript: string;
};

export type TransactionDisplayObject = {
	id: string;
	version: number;
	lockTime: number;
	inputs: TransactionDisplayInput[];
	outputs: TransactionDisplayOutput[];
};
