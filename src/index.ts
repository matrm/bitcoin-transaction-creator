import { Transaction } from '@bsv/sdk';
import { checkAndFormatAddressString } from './script.js';
import {
	createUnsignedTransaction,
	DEFAULT_FEE_PER_KB,
	getP2PKHOutputsForAddressesFromTransactionsAsUTXOs,
	getTransactionInfoString,
	normalizeUTXOForCreation,
	privateKeysTextAreaValueToArrayOfPrivateKeys,
	signTransaction,
	stringToTransaction,
	transactionHasUnlockingScripts,
	transactionToDisplayObject,
	transactionToEFHex,
} from './transaction.js';
import type { AddressAndAmount, UTXOWithAddress } from './types.js';
import { assert, checkIfConnectedToInternet, compareObjectReturnDifferencesFromSecondObject, splitStringFromNewLineAndComma, stringifyWithTabs } from './utils.js';
import { fetchAddressesUTXOs } from './whatsonchain.js';

export type { UTXO, UTXOWithAddress } from './types.js';

type AdvancedTransactionSettings = {
	nLockTime: number;
	feePerKb: number;
};

function parseAdvancedTransactionSettings(text: string): AdvancedTransactionSettings {
	const obj = JSON.parse(text) as Partial<AdvancedTransactionSettings>;

	const missingPropertyErrorStringPrefix = 'Advanced transaction settings is missing a case sensitive property: ';
	if (obj.nLockTime === undefined) {
		throw new Error(missingPropertyErrorStringPrefix + 'nLockTime');
	}
	if (obj.feePerKb === undefined) {
		throw new Error(missingPropertyErrorStringPrefix + 'feePerKb');
	}

	if (!Number.isInteger(obj.nLockTime)) {
		throw new Error(`nLockTime (${obj.nLockTime}) must be an integer.`);
	}
	if (obj.nLockTime < 0) {
		throw new Error(`nLockTime (${obj.nLockTime}) must not be negative.`);
	}
	if (!Number.isSafeInteger(obj.nLockTime) && Number.isInteger(obj.nLockTime)) {
		throw new Error(`nLockTime (${obj.nLockTime}) must be <= ${Number.MAX_SAFE_INTEGER}.`);
	}
	if (obj.nLockTime > 0xffffffff) {
		throw new Error(`nLockTime (${obj.nLockTime}) must be <= ${0xffffffff}.`);
	}

	if (!Number.isInteger(obj.feePerKb)) {
		throw new Error(`feePerKb (${obj.feePerKb}) must be an integer.`);
	}
	if (obj.feePerKb < 0) {
		throw new Error(`feePerKb (${obj.feePerKb}) must not be negative.`);
	}
	{
		const FEE_SAFETY_LIMIT = 10000;
		if (obj.feePerKb > FEE_SAFETY_LIMIT) {
			throw new Error(`feePerKb (${obj.feePerKb}) is over the safety limit of ${FEE_SAFETY_LIMIT}.`);
		}
	}

	return obj as AdvancedTransactionSettings;
}

function outputAddressesTextAreaValueToAddressAmountObjects(text: string): AddressAndAmount[] {
	const addressBalanceDelimiter: string = ':';
	assert(addressBalanceDelimiter.length === 1);
	assert(addressBalanceDelimiter !== ',');
	assert(addressBalanceDelimiter !== ' ');
	assert(addressBalanceDelimiter !== '\n');
	const addressAmountStrings = text
		.split(',')
		.join('\n')
		.split('\n')
		.map(line => line.trim())
		.filter(line => line.length);

	const addressAmountObjects = addressAmountStrings.map(uiOutput => {
		const [address, satoshisString] = uiOutput.split(addressBalanceDelimiter).map(value => value.trim());
		const satoshis = satoshisString ? parseInt(satoshisString) : undefined;

		try {
			checkAndFormatAddressString(address);
		} catch (error) {
			throw new Error(`Address "${address}" is not valid: ${(error as Error).message}`);
		}
		if (satoshisString !== undefined && (!Number.isSafeInteger(satoshis) || satoshis!.toString() !== satoshisString) || satoshis! < 1) {
			const satoshisStringUntrimmed = uiOutput.split(addressBalanceDelimiter)[1];
			const why = (() => {
				if (!Number.isSafeInteger(satoshis) && Number.isInteger(satoshis)) {
					return `Must be an integer below ${Number.MAX_SAFE_INTEGER + 1}`;
				} else if (satoshis! < 1) {
					return 'Must be a bigger integer';
				}
				return 'Must be an integer';
			})();
			throw new Error(`Amount "${satoshisStringUntrimmed}" is invalid amount. ${why}.`);
		}

		return { address, satoshis };
	});

	if (addressAmountObjects.length && addressAmountObjects[addressAmountObjects.length - 1].satoshis !== undefined) {
		const lastString = addressAmountStrings[addressAmountStrings.length - 1];
		const fromDelimiterToEndOfLastString = lastString.substr(lastString.indexOf(addressBalanceDelimiter));
		throw new Error(
			`The change address (last output address entered) must not have a custom amount. Try removing "${fromDelimiterToEndOfLastString}" from "${lastString}".`
		);
	}

	return addressAmountObjects;
}

async function inputAddressesTextArea_to_inputUTXOsTextArea(inputAddressesTextArea: HTMLTextAreaElement, inputUTXOsTextArea: HTMLTextAreaElement): Promise<void> {
	assert(inputAddressesTextArea);
	assert(inputUTXOsTextArea);
	try {
		if (!inputAddressesTextArea.value) {
			throw new Error('Input addresses text area is empty.');
		}

		const values = [...new Set(splitStringFromNewLineAndComma(inputAddressesTextArea.value))];

		const inputAddresses: string[] = [];
		const signedTransactions: Transaction[] = [];
		const otherValues: string[] = [];
		values.forEach(value => {
			try {
				inputAddresses.push(checkAndFormatAddressString(value));
			} catch {
				try {
					const tx = stringToTransaction(value);
					if (!transactionHasUnlockingScripts(tx)) {
						throw new Error('Input transaction must be signed.');
					}
					signedTransactions.push(tx);
				} catch {
					otherValues.push(value);
				}
			}
		});
		assert(inputAddresses.length + signedTransactions.length + otherValues.length === values.length);
		if (!inputAddresses.length) {
			throw new Error('No valid input addresses.');
		}
		if (otherValues.length) {
			const errorMessage = 'Inputs not recognized as an address or signed transaction.';
			console.log(stringifyWithTabs(otherValues));
			throw new Error(errorMessage);
		}

		let utxos: UTXOWithAddress[];
		if (signedTransactions.length) {
			utxos = getP2PKHOutputsForAddressesFromTransactionsAsUTXOs(signedTransactions, new Set(inputAddresses));
			console.log(`Found ${utxos.length} UTXOs from ${inputAddresses.length} addresses in ${signedTransactions.length} signed transactions.`);
		} else {
			utxos = await fetchAddressesUTXOs(inputAddresses);
			console.log(`Downloaded ${utxos.length} UTXOs from ${inputAddresses.length} addresses.`);
		}
		assert(Array.isArray(utxos));
		if (!utxos.length) {
			throw new Error('Found no UTXOs.');
		}

		inputUTXOsTextArea.value = stringifyWithTabs(utxos);
		inputAddressesTextArea.value = '';
	} catch (error) {
		inputUTXOsTextArea.value = '';
		throw error;
	}
}

function addElementLineBreak<T extends HTMLElement>(element: T): T {
	assert(element);
	element.appendChild(document.createElement('br'));
	return element;
}

function addElementText<T extends HTMLElement>(element: T, text: string): T {
	assert(element);
	assert(text);
	element.appendChild(document.createTextNode(text));
	return element;
}

function removeElementChildren<T extends HTMLElement>(element: T): T {
	assert(element);
	while (element.firstChild) {
		element.removeChild(element.firstChild);
	}
	return element;
}

function createElementWithInnerText(elementName: string, text: string): HTMLElement {
	assert(elementName);
	assert(text);
	const element = document.createElement(elementName);
	return addElementText(element, text);
}

type ButtonSettings = {
	onclick?: () => void;
	value?: string;
	title?: string;
};

function createButton(settings: ButtonSettings): HTMLInputElement {
	assert(settings.onclick instanceof Function || settings.onclick === undefined);
	assert(typeof settings.value === 'string' || settings.value === undefined);
	assert(typeof settings.title === 'string' || settings.title === undefined);
	const button = document.createElement('input');
	button.type = 'button';
	button.classList.add('input');
	button.classList.add('inputButton');
	button.classList.add('standardMargin');
	return Object.assign(button, settings);
}

function enableButton(button: HTMLInputElement): void {
	assert(button);
	button.disabled = false;
	button.style.opacity = '1.0';
	button.classList.add('inputButton');
}

function disableButton(button: HTMLInputElement): void {
	assert(button);
	button.disabled = true;
	button.style.opacity = '0.5';
	button.classList.remove('inputButton');
}

function updateButtonVisibilityFromStringLength(button: HTMLInputElement, str: string): void {
	assert(button);
	assert(typeof str === 'string');
	if (str.length) {
		enableButton(button);
	} else {
		disableButton(button);
	}
}

function createCopyToClipboardFromTextAreaButton(textArea: HTMLTextAreaElement): HTMLInputElement {
	assert(textArea);
	const valueBeforeCopying = 'Copy';
	const valueAfterCopying = 'Copied';
	const button = createButton({ value: valueBeforeCopying });
	button.onclick = () => {
		textArea.select();
		document.execCommand('copy');
		button.value = valueAfterCopying;
		setTimeout(() => button.value = valueBeforeCopying, 3000);
	};
	updateButtonVisibilityFromStringLength(button, textArea.value);
	return button;
}

function createTextArea(settings: Partial<Pick<HTMLTextAreaElement, 'placeholder' | 'rows' | 'cols' | 'value' | 'readOnly'>>): HTMLTextAreaElement {
	return Object.assign(document.createElement('textarea'), settings);
}

function clearBody(): void {
	removeElementChildren(document.body);
}

function createContainer(): HTMLDivElement {
	const container = document.createElement('div');
	container.classList.add('container');
	return container;
}

function renderUnsignedTransactionCreation(): void {
	clearBody();

	const DOWNLOAD_UTXOS_FROM_ADDRESSES_BUTTON_NAME = 'Download UTXOs From Addresses';
	const SHOW_ADVANCED_TRANSACTION_SETTINGS_BUTTON_NAME = 'Show Advanced Transaction Settings';
	const HIDE_ADVANCED_TRANSACTION_SETTINGS_BUTTON_NAME = 'Hide Advanced Transaction Settings';
	const CREATE_UNSIGNED_TRANSACTION_BUTTON_NAME = 'Create Unsigned Transaction';
	const DEFAULT_advancedTransactionSettingsTextArea = stringifyWithTabs({
		nLockTime: new Transaction().lockTime,
		feePerKb: DEFAULT_FEE_PER_KB,
	});
	const DEFAULT_advancedTransactionSettings = Object.freeze(parseAdvancedTransactionSettings(DEFAULT_advancedTransactionSettingsTextArea));

	const container = createContainer();

	container.appendChild(createElementWithInnerText('h1', 'Create Unsigned Transaction'));

	container.appendChild(createButton({
		value: 'Back',
		onclick: renderDefault,
	}));
	container.appendChild(createButton({
		value: 'Reset',
		onclick: renderUnsignedTransactionCreation,
	}));

	const inputAddressesTextArea = createTextArea({
		placeholder: `Addresses separated by commas or new lines. Used to search for UTXOs to be used for transaction inputs.

For example:

Address1,Address2,Address3,Address4

or

Address1
Address2
Address3
Address4`,
		rows: 18,
		cols: 60,
	});

	const inputUTXOsTextArea = createTextArea({
		placeholder: `UTXOs to use for transaction inputs.
Press the "${DOWNLOAD_UTXOS_FROM_ADDRESSES_BUTTON_NAME}" or
the "${CREATE_UNSIGNED_TRANSACTION_BUTTON_NAME}" button to download
these automatically from address inputs.`,
		rows: 18,
		cols: 96,
	});

	const outputAddressesTextArea = createTextArea({
		placeholder: `Addresses separated by commas or new lines.
Used as transaction outputs. Optionally add ":amount"
after an address (except the last one) to use a
custom amount. All addresses that don't have a
custom amount will split the remaining amount,
except the last address that will pay the fee.

For example:

Address1:30000
Address2:15000
Address3
Address4
Address5:25000
Address6

If the total amount is 85000: Address3 and Address4 will get 5000. Address6 will get 5000 - fee.`,
		rows: 18,
		cols: 60,
	});

	const downloadUTXOsButton = createButton({
		value: DOWNLOAD_UTXOS_FROM_ADDRESSES_BUTTON_NAME,
		onclick: async () => {
			try {
				await inputAddressesTextArea_to_inputUTXOsTextArea(inputAddressesTextArea, inputUTXOsTextArea);
			} catch (error) {
				console.log(error);
				alert(`Unable to convert addresses to UTXOs: ${(error as Error).message}`);
			}
		},
	});

	const advancedTransactionSettingsTextArea = createTextArea({
		placeholder: DEFAULT_advancedTransactionSettingsTextArea,
		value: DEFAULT_advancedTransactionSettingsTextArea,
		rows: 8,
		cols: 60,
	});
	const usingDefault_advancedTransactionSettings = () => advancedTransactionSettingsTextArea.value === DEFAULT_advancedTransactionSettingsTextArea;

	const unsignedTransactionTextArea = createTextArea({
		placeholder: 'An unsigned transaction will be output here that can be signed using private keys.',
		rows: 18,
		cols: 60,
		readOnly: true,
	});

	const copyUnsignedTransactionTextAreaButton = createCopyToClipboardFromTextAreaButton(unsignedTransactionTextArea);

	const createUnsignedTransactionButton = createButton({
		value: CREATE_UNSIGNED_TRANSACTION_BUTTON_NAME,
		onclick: async () => {
			try {
				if (inputAddressesTextArea.value) {
					if (inputUTXOsTextArea.value) {
						if (confirm('Clear current UTXOs and download new ones from input addresses?')) {
							inputUTXOsTextArea.value = '';
						} else {
							inputAddressesTextArea.value = '';
						}
					}
					assert(inputAddressesTextArea.value || inputUTXOsTextArea.value);
					assert(!inputAddressesTextArea.value || !inputUTXOsTextArea.value);
					if (inputAddressesTextArea.value) {
						assert(!inputUTXOsTextArea.value);
						await inputAddressesTextArea_to_inputUTXOsTextArea(inputAddressesTextArea, inputUTXOsTextArea);
					}
				} else if (!inputUTXOsTextArea.value) {
					throw new Error('Input text areas are empty.');
				}
				const utxos = (JSON.parse(inputUTXOsTextArea.value) as unknown[]).map(normalizeUTXOForCreation);
				if (!utxos.length) {
					console.log('UTXOs:');
					console.log(utxos);
					throw new Error('No UTXOs.');
				}
				const outputAddressesAndAmounts = outputAddressesTextAreaValueToAddressAmountObjects(outputAddressesTextArea.value);
				if (!outputAddressesAndAmounts.length) {
					console.log('Output addresses and amounts:');
					console.log(outputAddressesAndAmounts);
					throw new Error('No valid output addresses.');
				}

				if (!advancedTransactionSettingsTextArea.value) {
					advancedTransactionSettingsTextArea.value = DEFAULT_advancedTransactionSettingsTextArea;
					alert('Advanced transaction settings have been reset to the default values.');
				}
				const advancedTransactionSettings = parseAdvancedTransactionSettings(advancedTransactionSettingsTextArea.value);
				const advancedTransactionSettingsDifference = compareObjectReturnDifferencesFromSecondObject(DEFAULT_advancedTransactionSettings, advancedTransactionSettings);
				if (Object.keys(advancedTransactionSettingsDifference).length) {
					console.log(`Advanced transaction settings that are changed from the defaults:\n${stringifyWithTabs(advancedTransactionSettingsDifference)}`);
				}

				const unsignedTransaction = createUnsignedTransaction({ utxos, outputAddressesAndAmounts, ...advancedTransactionSettingsDifference });
				unsignedTransactionTextArea.value = transactionToEFHex(unsignedTransaction);
				updateButtonVisibilityFromStringLength(copyUnsignedTransactionTextAreaButton, unsignedTransactionTextArea.value);
			} catch (error) {
				console.log(error);
				alert(`Unable to create transaction: ${(error as Error).message}`);
			}
		},
	});

	const advancedTransactionSettings_tr = document.createElement('tr');
	const advancedTransactionSettingsHidden_td = (() => {
		const td = document.createElement('td');
		td.colSpan = 2;
		return td;
	})();
	const advancedTransactionSettingsShown_td = (() => {
		const td = document.createElement('td');
		td.colSpan = 2;
		return td;
	})();

	advancedTransactionSettingsShown_td.appendChild(createButton({
		value: HIDE_ADVANCED_TRANSACTION_SETTINGS_BUTTON_NAME,
		onclick: () => {
			if (!advancedTransactionSettingsTextArea.value) {
				advancedTransactionSettingsTextArea.value = DEFAULT_advancedTransactionSettingsTextArea;
				alert('Advanced transaction settings have been reset to the default values.');
			}
			if (!usingDefault_advancedTransactionSettings()) {
				alert('Cannot hide advanced transaction settings when they are different from the default ones. Delete the entire text area to reset them.');
				return;
			}
			removeElementChildren(advancedTransactionSettings_tr);
			advancedTransactionSettings_tr.appendChild(advancedTransactionSettingsHidden_td);
		},
	}));
	addElementLineBreak(advancedTransactionSettingsShown_td);
	advancedTransactionSettingsShown_td.appendChild(advancedTransactionSettingsTextArea);

	advancedTransactionSettingsHidden_td.appendChild(createButton({
		value: SHOW_ADVANCED_TRANSACTION_SETTINGS_BUTTON_NAME,
		onclick: () => {
			removeElementChildren(advancedTransactionSettings_tr);
			advancedTransactionSettings_tr.appendChild(advancedTransactionSettingsShown_td);
		},
	}));

	advancedTransactionSettings_tr.appendChild(advancedTransactionSettingsHidden_td);

	const table = document.createElement('table');
	table.classList.add('standardMargin');
	table.classList.add('horizontalCenterMargins');

	table.appendChild((() => {
		const tr = document.createElement('tr');

		tr.appendChild((() => {
			const td = document.createElement('td');

			td.appendChild(createElementWithInnerText('h2', 'From:'));
			td.appendChild(createElementWithInnerText('p', 'Fill in one of these text areas.'));
			td.appendChild(inputAddressesTextArea);
			addElementLineBreak(td);
			td.appendChild(downloadUTXOsButton);
			addElementLineBreak(td);
			td.appendChild(inputUTXOsTextArea);

			return td;
		})());

		tr.appendChild((() => {
			const td = document.createElement('td');

			td.appendChild(createElementWithInnerText('h2', 'To:'));
			td.appendChild(outputAddressesTextArea);

			return td;
		})());

		return tr;
	})());

	table.appendChild(advancedTransactionSettings_tr);

	table.appendChild((() => {
		const tr = document.createElement('tr');

		tr.appendChild((() => {
			const td = document.createElement('td');
			td.colSpan = 2;

			td.appendChild(createUnsignedTransactionButton);
			addElementLineBreak(td);
			td.appendChild(unsignedTransactionTextArea);
			addElementLineBreak(td);
			td.appendChild(copyUnsignedTransactionTextAreaButton);

			return td;
		})());

		return tr;
	})());

	container.appendChild(table);

	document.body.appendChild(container);
}

function renderTransactionSigner(): void {
	clearBody();

	const container = createContainer();

	container.appendChild(createElementWithInnerText('h1', 'Sign Unsigned Transaction'));

	container.appendChild(createButton({
		value: 'Back',
		onclick: renderDefault,
	}));
	container.appendChild(createButton({
		value: 'Reset',
		onclick: renderTransactionSigner,
	}));

	const unsignedTransactionTextArea = createTextArea({
		placeholder: 'Unsigned transaction that will be signed using private keys.',
		rows: 18,
		cols: 60,
	});

	const privateKeysTextArea = createTextArea({
		placeholder: `Private keys separated by commas or new lines.
Used to sign the unsigned transaction.

For example:

PrivateKey1,PrivateKey2,PrivateKey3,PrivateKey4

or

PrivateKey1
PrivateKey2
PrivateKey3
PrivateKey4`,
		rows: 18,
		cols: 60,
	});

	const signedTransactionTextArea = createTextArea({
		placeholder: 'A signed transaction will be output here that can be broadcast to the bitcoin network.',
		rows: 18,
		cols: 60,
		readOnly: true,
	});

	const copySignedTransactionTextAreaButton = createCopyToClipboardFromTextAreaButton(signedTransactionTextArea);

	const signTransactionButton = createButton({
		value: 'Sign Unsigned Transaction',
		onclick: async () => {
			try {
				if (!unsignedTransactionTextArea.value) {
					throw new Error('Unsigned transaction text area is empty.');
				}
				if (!privateKeysTextArea.value) {
					throw new Error('Private keys text area is empty.');
				}
				const tx = stringToTransaction(unsignedTransactionTextArea.value);
				const privateKeys = privateKeysTextAreaValueToArrayOfPrivateKeys(privateKeysTextArea.value);
				await signTransaction(tx, privateKeys);
				const txSerialized = tx.toHex();
				console.log('Signed transaction:', txSerialized);
				signedTransactionTextArea.value = txSerialized;
				privateKeysTextArea.value = '';
				updateButtonVisibilityFromStringLength(copySignedTransactionTextAreaButton, signedTransactionTextArea.value);
			} catch (error) {
				console.log(error);
				alert(`Unable to sign transaction: ${(error as Error).message}`);
			}
		},
	});

	const table = document.createElement('table');
	table.classList.add('standardMargin');
	table.classList.add('horizontalCenterMargins');

	table.appendChild((() => {
		const tr = document.createElement('tr');

		tr.appendChild((() => {
			const td = document.createElement('td');

			td.appendChild(createElementWithInnerText('h2', 'Unsigned Transaction:'));
			td.appendChild(unsignedTransactionTextArea);

			return td;
		})());

		tr.appendChild((() => {
			const td = document.createElement('td');

			td.appendChild(createElementWithInnerText('h2', 'Private Keys:'));
			td.appendChild(privateKeysTextArea);

			return td;
		})());

		return tr;
	})());

	table.appendChild((() => {
		const tr = document.createElement('tr');

		tr.appendChild((() => {
			const td = document.createElement('td');
			td.colSpan = 2;

			td.appendChild(signTransactionButton);
			addElementLineBreak(td);
			td.appendChild(signedTransactionTextArea);
			addElementLineBreak(td);
			td.appendChild(copySignedTransactionTextAreaButton);

			return td;
		})());

		return tr;
	})());

	container.appendChild(table);

	document.body.appendChild(container);

	checkIfConnectedToInternet().then(connectedToInternet => {
		if (connectedToInternet) {
			alert('Warning: Signing a transaction while connected to the internet is not recommended.');
		}
	});
}

function renderTransactionViewer(): void {
	clearBody();

	const container = createContainer();

	container.appendChild(createElementWithInnerText('h1', 'View Transaction'));

	container.appendChild(createButton({
		value: 'Back',
		onclick: renderDefault,
	}));
	container.appendChild(createButton({
		value: 'Reset',
		onclick: renderTransactionViewer,
	}));

	const transactionTextArea = createTextArea({
		placeholder: 'Signed or unsigned transaction.',
		rows: 18,
		cols: 80,
	});

	const viewTransactionTextArea = createTextArea({
		placeholder: 'Info about the transaction will be output here.',
		rows: 18,
		cols: 80,
		readOnly: true,
	});

	const copyViewTransactionTextAreaButton = createCopyToClipboardFromTextAreaButton(viewTransactionTextArea);

	const simpleTransactionViewButton = createButton({
		value: 'Simple Transaction View',
		onclick: () => {
			try {
				if (!transactionTextArea.value) {
					throw new Error('Transaction text area is empty.');
				}
				const tx = stringToTransaction(transactionTextArea.value);
				viewTransactionTextArea.value = getTransactionInfoString(tx);
				updateButtonVisibilityFromStringLength(copyViewTransactionTextAreaButton, viewTransactionTextArea.value);
			} catch (error) {
				console.log(error);
				alert(`Unable to view transaction: ${(error as Error).message}`);
			}
		},
	});

	const advancedTransactionViewButton = createButton({
		value: 'Advanced Transaction View',
		onclick: () => {
			try {
				if (!transactionTextArea.value) {
					throw new Error('Transaction text area is empty.');
				}
				const tx = stringToTransaction(transactionTextArea.value);
				viewTransactionTextArea.value = stringifyWithTabs(transactionToDisplayObject(tx));
				updateButtonVisibilityFromStringLength(copyViewTransactionTextAreaButton, viewTransactionTextArea.value);
			} catch (error) {
				console.log(error);
				alert(`Unable to view transaction: ${(error as Error).message}`);
			}
		},
	});

	const table = document.createElement('table');
	table.classList.add('standardMargin');
	table.classList.add('horizontalCenterMargins');

	table.appendChild((() => {
		const tr = document.createElement('tr');

		tr.appendChild((() => {
			const td = document.createElement('td');

			td.appendChild(createElementWithInnerText('h2', 'Transaction:'));
			td.appendChild(transactionTextArea);

			return td;
		})());

		return tr;
	})());

	table.appendChild((() => {
		const tr = document.createElement('tr');

		tr.appendChild((() => {
			const td = document.createElement('td');

			td.appendChild(simpleTransactionViewButton);
			td.appendChild(advancedTransactionViewButton);
			addElementLineBreak(td);
			td.appendChild(viewTransactionTextArea);
			addElementLineBreak(td);
			td.appendChild(copyViewTransactionTextAreaButton);

			return td;
		})());

		return tr;
	})());

	container.appendChild(table);

	document.body.appendChild(container);
}

function renderDefault(): void {
	clearBody();

	const container = createContainer();

	container.appendChild(createElementWithInnerText('h1', 'Bitcoin Transaction Creator'));

	container.appendChild(createButton({
		value: 'Create Unsigned Transaction',
		onclick: renderUnsignedTransactionCreation,
	}));

	container.appendChild(createButton({
		value: 'Sign Unsigned Transaction',
		onclick: renderTransactionSigner,
	}));

	container.appendChild(createButton({
		value: 'View Transaction',
		onclick: renderTransactionViewer,
	}));

	document.body.appendChild(container);
}

window.onload = renderDefault;
