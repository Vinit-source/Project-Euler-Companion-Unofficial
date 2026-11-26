// Error types shared by the site client, parsers and commands. No `vscode` import.

export class EulerError extends Error {
	constructor(message: string) {
		super(message);
		this.name = new.target.name;
	}
}

/** The site says the member is not signed in (redirect to /about or /sign_in, or no sign-out form). */
export class SignedOutError extends EulerError {
	constructor(message = 'Not signed in to Project Euler') {
		super(message);
	}
}

/** A page did not have the shape the parser expects; the site has probably changed. */
export class PageChangedError extends EulerError {
	constructor(message = 'Project Euler page was not recognised') {
		super(message);
	}
}

/** The site has no such problem. */
export class NotFoundError extends EulerError {
	constructor(message = 'No such problem on Project Euler') {
		super(message);
	}
}

/** The request failed, timed out, or a download was too large or of the wrong type. */
export class NetworkError extends EulerError {
	constructor(message = 'Could not reach Project Euler') {
		super(message);
	}
}

/** A URL or redirect pointed somewhere other than https://projecteuler.net. */
export class ForbiddenHostError extends EulerError {
	constructor(message = 'Refused to contact a host other than projecteuler.net') {
		super(message);
	}
}
