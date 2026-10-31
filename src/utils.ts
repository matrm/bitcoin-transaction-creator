export function assert(condition: unknown): asserts condition {
	if (!condition) {
		const errorMessage = `Assertion failed: ${String(condition)}`;
		console.error(errorMessage);
		alert('Error: Assertion failure. Do not continue.');
		throw new Error(errorMessage);
	}
}

// Splits the array into chunks without modifying it.
export function chunkArray<T>(array: T[], chunkSize: number): T[][] {
	const results: T[][] = [];
	for (let i = 0; i < array.length; i += chunkSize) {
		results.push(array.slice(i, i + chunkSize));
	}
	return results;
}

export function splitStringFromNewLineAndComma(text: string): string[] {
	return text
		.split(',')
		.join('\n')
		.split('\n')
		.map(line => line.trim())
		.filter(line => line.length);
}

export function stringifyWithTabs(value: unknown): string {
	return JSON.stringify(value, null, '\t');
}

export function compareObjectReturnDifferencesFromSecondObject<T extends Record<string, unknown>>(obj1: T, obj2: T): Partial<T> {
	const differences: Partial<T> = {};
	for (const [key2, value2] of Object.entries(obj2)) {
		if (obj1[key2] !== undefined && obj1[key2] !== value2) {
			differences[key2 as keyof T] = value2 as T[keyof T];
		}
	}
	return differences;
}

// URLs used to test for internet connectivity.
const connectivityTestURLs = [
	'https://cloudflare.com/cdn-cgi/trace',
	'https://api.github.com',
	'https://jsonplaceholder.typicode.com/todos/1',
] as const;

const DEFAULT_timeoutMs = 10000;

// This function never throws.
export async function checkIfConnectedToInternet(timeoutMs = DEFAULT_timeoutMs): Promise<boolean> {
	const abortControllers = connectivityTestURLs.map(() => new AbortController());

	const connectionChecks = connectivityTestURLs.map((url, index) => {
		const abortController = abortControllers[index];
		const timeoutId = setTimeout(() => abortController.abort(), timeoutMs);

		return fetch(url, {
			mode: 'no-cors',// Avoid CORS issues.
			cache: 'no-store',// Prevent caching.
			signal: abortController.signal,
		}).finally(() => clearTimeout(timeoutId));
	});

	try {
		await Promise.any(connectionChecks);
		return true;
	} catch {
		return false;
	} finally {
		// Settle any requests that are still pending so their timers do not linger.
		abortControllers.forEach(abortController => abortController.abort());
	}
}

export class StringCache {
	private readonly limit: number;
	private readonly valueLengthLimit: number;
	private readonly strings: Record<string, string> = {};
	private readonly keys: string[] = [];

	constructor(limit = 50, valueLengthLimit = 10000) {
		assert(limit > 0);
		assert(valueLengthLimit > 0);
		this.limit = limit;
		this.valueLengthLimit = valueLengthLimit;
	}

	add(key: string, value: string): void {
		if (value.length > this.valueLengthLimit || key in this.strings) {
			return;
		}
		this.strings[key] = value;
		this.keys.push(key);
		while (this.keys.length > this.limit) {
			delete this.strings[this.keys.shift()!];
		}
	}

	get(key: string): string | undefined {
		return this.strings[key];
	}
}
