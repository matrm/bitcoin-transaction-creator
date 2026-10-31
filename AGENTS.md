# Context: Bitcoin Transaction Creator

A transaction creator and offline signer for Bitcoin SV.

## Key Notes

- Bitcoin SV (BSV) protocol spec can be found at https://github.com/bitcoin-sv-specs/protocol
- Another way to think of this project is an interface for the transaction builder features in the underlying BSV library (currently using '@bsv/sdk' and until commit 467d3bd we were using the 'bsv' javascript library).
- In Bitcoin SV (BSV) a p2sh script template in an output will invalidate the transaction. This does not affect already mined transactions, which can still be used as inputs for new transactions, although not by this app.

## Design Goals

- Keep the app as clean and simple as possible. Prefer the smallest implementation that covers standard, expected use, and do not carry technical debt for edge cases outside normal use.
- Do not add compatibility code for rare or non-standard transactions, including non-minimal data pushes and other non-standard script encodings. Users who need to spend such outputs can use a more general-purpose tool.
- Follow the underlying BSV library's defaults and policy decisions. Do not override its script verification flags or relax validation to accept scripts it rejects. Unsupported inputs should be rejected by allowing the underlying BSV library to propagate its own errors whenever possible.
- For unsigned transactions, we do not need to maintain backwards compatibility with older versions of this project. Users are only expected to hold onto unsigned transactions for a short amount of time. Signed transactions are different: the BSV chain has a unilateral contract that any valid transaction stays valid forever, even if it is broadcast much later.

## Conventions

- The following files and directories must only be modified by human developers; do not edit them: `package.json`, `tsconfig.json`, `.github/workflows/deploy.yml`.
- Avoid adding dependencies unless essential. The user must be asked for permission before installing any.
- Avoid hardcoding values as much as reasonably possible.
- The `assert` helper in `src/utils.ts` is only for internal invariants that indicate a catastrophic bug. Do not use it to validate user input or external data; throw descriptive errors instead.
- Never reference line numbers, non example dates, issue numbers, or workflow items in commit messages, tests, or code.
- Commit messages must follow the "Conventional Commits" style (e.g. `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:` followed by a concise description).
- Never run `git push` (or any other command that pushes commits to a remote).
- Comments shouldn't reference older versions of the codebase unless the context is backwards compatibility.
- Comments should avoid holding constants so they don't violate the DRY principle (Don't Repeat Yourself), which prevents having to update the comments as often after changing the code. Explain behavior instead, name a constant only when there is no other way, and exact numbers are fine when the context calls for them.
- Do not declare variables with `var`.
- The em dash character (U+2014) must not be used anywhere in the codebase.
- Keep the repository free of details that describe this computer. Do not commit absolute paths, usernames, hostnames, device names, or hardware-specific build targets. Use relative paths or neutral placeholders in examples, and keep local values in ignored files.
- If you need a temporary directory for testing stuff use ./temp/ so we don't pollute other parts of this computer's file system and so there's no permission issues from accessing anything outside. The code and tests must never acknowledge the existence of the ./temp/ directory.
